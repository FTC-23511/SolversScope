// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Fits a first-order motor model to a real log: free speed, time constant and sliding friction, each with a
 * standard error, plus warnings when the log can't pin them down.
 *
 *   dv/dt = (freeSpeed * (u_eff - friction * direction) - v) / timeConstant,   u_eff = u * volts / nominalVolts
 *
 * Portions Copyright (c) 2026, Horizon (FTC 36596), BSD-3-Clause; see licenses/Horizon (FTC 36596).txt.
 * Same windows, thresholds and warnings. Each row of the fit integrates the
 * equation over a WINDOW_FRAMES-frame window (velocity change = gain * integral(u) + decay * integral(v)
 * + c * integral(direction)), so no noisy per-frame derivative is ever taken.
 *
 * Velocity can be in any unit (ticks/s, RPM, m/s); the free speed comes out in the same unit.
 * It never changes a constant: the results go in a report for a person to judge (see GapReport.ts) and, if
 * trustworthy, into RobotConstants.ts by hand.
 */

import { solveLeastSquares } from "./LeastSquares";

/** A gap in the log longer than this breaks a window (s). */
export const MAX_GAP_SECONDS = 0.1;
/** Frames per integration window. */
export const WINDOW_FRAMES = 10;
/** Speeds below this share of the 99th-percentile speed count as "at rest" (friction direction 0). */
export const REST_FRACTION = 0.02;
export const REST_PERCENTILE = 0.99;
/** Fewer windows that share no frame than this and the fit refuses to run. */
export const MIN_INDEPENDENT_WINDOWS = 20;
/** Above this the data barely tells the parameters apart (a warning). */
export const MAX_CONDITION_NUMBER = 100;
/** A free speed or time constant with a standard error above this share of itself gets a warning. */
export const MAX_RELATIVE_STANDARD_ERROR = 0.1;
/** Friction's standard error limit, as a fraction of full power. */
export const MAX_FRICTION_STANDARD_ERROR = 0.02;

export interface FirstOrderModel {
  /** Speed at full power and nominal voltage, in the log's velocity unit. */
  freeSpeed: number;
  /** Seconds for the velocity to close ~63% of the gap to its target. */
  timeConstantSeconds: number;
  /** Sliding (Coulomb) friction as a fraction of full power. 0 = none. */
  coulombFrictionPower: number;
}

export interface FitSamples {
  timeSeconds: number[];
  /** Commanded power, -1..1. */
  power: number[];
  velocity: number[];
  /** Battery voltage per frame, or null to fit without voltage compensation. */
  volts: number[] | null;
  nominalVolts: number;
  /** Optional per-frame friction direction (-1, 0, 1), e.g. a mix of drive wheels. Null = sign of the velocity. */
  frictionDirection?: number[] | null;
}

export interface FirstOrderFitResult {
  model: FirstOrderModel;
  freeSpeedStandardError: number;
  timeConstantStandardError: number;
  /** NaN when friction wasn't fitted. */
  frictionStandardError: number;
  conditionNumber: number;
  frictionFitted: boolean;
  windowsUsed: number;
  windowsSkipped: number;
  windowStartSeconds: number;
  windowEndSeconds: number;
  meanStepSeconds: number;
  restBand: number;
  windowResidualRms: number;
  rSquared: number;
  /** RMS of (log velocity - model run open-loop from the log's power). The number to trust most. */
  outputErrorRms: number;
  warnings: string[];
  /** True only with no warnings. */
  trustworthy: boolean;
}

export function makeSamples(samples: FitSamples): FitSamples {
  const n = samples.timeSeconds.length;
  if (
    samples.power.length !== n ||
    samples.velocity.length !== n ||
    (samples.volts !== null && samples.volts.length !== n) ||
    (samples.frictionDirection != null && samples.frictionDirection.length !== n)
  ) {
    throw new Error("time, power, velocity, volts and friction direction must all have one entry per frame");
  }
  if (!(samples.nominalVolts > 0)) throw new Error(`nominalVolts must be positive, got ${samples.nominalVolts}`);
  return samples;
}

function effectivePower(s: FitSamples, k: number): number {
  return s.volts === null ? s.power[k] : (s.power[k] * s.volts[k]) / s.nominalVolts;
}

function frictionDirectionAt(s: FitSamples, k: number, restBand: number): number {
  if (s.frictionDirection != null) return s.frictionDirection[k];
  return signOutsideRestBand(s.velocity[k], restBand);
}

export function signOutsideRestBand(velocity: number, restBand: number): number {
  return Math.abs(velocity) < restBand ? 0 : Math.sign(velocity);
}

/** Fits the model to the frames between `fromSeconds` and `toSeconds`. Throws when the log can't support a fit. */
export function fitFirstOrder(
  samples: FitSamples,
  fromSeconds: number,
  toSeconds: number,
  includeFriction: boolean
): FirstOrderFitResult {
  makeSamples(samples);
  const n = samples.timeSeconds.length;
  const restBand = computeRestBand(samples, fromSeconds, toSeconds);
  const rows: number[][] = [];
  const targets: number[] = [];
  let skipped = 0;
  let first = NaN;
  let last = NaN;
  let stepSum = 0;
  let stepCount = 0;
  for (let k = 0; k + WINDOW_FRAMES < n; k++) {
    const end = k + WINDOW_FRAMES;
    if (samples.timeSeconds[k] < fromSeconds || samples.timeSeconds[end] > toSeconds) continue;
    let sumPower = 0;
    let sumVelocity = 0;
    let sumDirection = 0;
    let usable = true;
    let moving = false;
    for (let i = k; i < end; i++) {
      const dt = samples.timeSeconds[i + 1] - samples.timeSeconds[i];
      if (!(dt > 0) || dt > MAX_GAP_SECONDS) {
        usable = false;
        break;
      }
      sumPower += dt * effectivePower(samples, i);
      sumVelocity += dt * samples.velocity[i];
      sumDirection += dt * frictionDirectionAt(samples, i, restBand);
      moving = moving || Math.abs(samples.velocity[i]) > restBand;
    }
    moving = moving || Math.abs(samples.velocity[end]) > restBand;
    if (!usable || !moving) {
      skipped++;
      continue;
    }
    rows.push(includeFriction ? [sumPower, sumVelocity, sumDirection] : [sumPower, sumVelocity]);
    targets.push(samples.velocity[end] - samples.velocity[k]);
    if (Number.isNaN(first)) first = samples.timeSeconds[k];
    last = samples.timeSeconds[end];
    stepSum += samples.timeSeconds[k + 1] - samples.timeSeconds[k];
    stepCount++;
  }
  if (rows.length < MIN_INDEPENDENT_WINDOWS * WINDOW_FRAMES) {
    throw new Error(
      `only ${rows.length} usable ${WINDOW_FRAMES}-frame windows in [${fromSeconds}, ${toSeconds}] s, about ` +
        `${Math.floor(
          rows.length / WINDOW_FRAMES
        )} that share no frame; at least ${MIN_INDEPENDENT_WINDOWS} of those are needed`
    );
  }

  const solution = solveLeastSquares(
    rows,
    targets,
    includeFriction ? ["power", "velocity", "friction direction"] : ["power", "velocity"]
  );
  const gain = solution.coefficients[0];
  const decay = solution.coefficients[1];
  if (!Number.isFinite(gain) || gain <= 0) {
    throw new Error(
      `the fit found a power term of ${gain} (must be finite and positive): the velocity does not rise with the ` +
        "commanded power in this window, so there is no free speed to report. Check the power and velocity keys, " +
        "and that the window covers the mechanism being driven"
    );
  }
  if (!(decay < 0)) {
    throw new Error(
      `the fit is not a stable first-order plant (velocity term ${decay} per s, power term ${gain}): check that ` +
        "the power and velocity keys belong to the same mechanism, and that the window covers it being driven"
    );
  }
  const friction = includeFriction ? -solution.coefficients[2] / gain : 0;
  const model: FirstOrderModel = {
    freeSpeed: -gain / decay,
    timeConstantSeconds: -1 / decay,
    coulombFrictionPower: friction
  };

  // Standard errors by first-order error propagation (delta method) through the formulas above.
  // Overlapping windows are close to independent (a window's error is mostly its two end frames).
  const cov = solution.covariance;
  const varGain = cov[0][0];
  const varDecay = cov[1][1];
  const covGainDecay = cov[0][1];
  const timeConstantError = Math.sqrt(varDecay) / (decay * decay);
  const freeSpeedError = Math.sqrt(
    Math.max(
      0,
      varGain / (decay * decay) +
        (gain * gain * varDecay) / Math.pow(decay, 4) -
        (2 * gain * covGainDecay) / Math.pow(decay, 3)
    )
  );
  let frictionError = NaN;
  if (includeFriction) {
    const c = solution.coefficients[2];
    const varC = cov[2][2];
    const covGainC = cov[0][2];
    frictionError = Math.sqrt(
      Math.max(0, varC / (gain * gain) + (c * c * varGain) / Math.pow(gain, 4) - (2 * c * covGainC) / Math.pow(gain, 3))
    );
  }

  const warnings: string[] = [];
  if (solution.conditionNumber > MAX_CONDITION_NUMBER) {
    warnings.push(
      `the data barely tells the parameters apart (condition number ${solution.conditionNumber.toFixed(0)}, limit ` +
        `${MAX_CONDITION_NUMBER}): the power was mostly a fixed combination of the velocity, as it is under ` +
        "closed-loop control at a steady setpoint. Fit a stretch where the power changed on its own - a spin-up, " +
        "a driver's stick input."
    );
  }
  if (!(freeSpeedError <= MAX_RELATIVE_STANDARD_ERROR * Math.abs(model.freeSpeed))) {
    warnings.push(
      `free speed is not pinned down: +-${g(freeSpeedError, 3)} on ${g(model.freeSpeed, 4)}, more than ` +
        `${(100 * MAX_RELATIVE_STANDARD_ERROR).toFixed(0)}%`
    );
  }
  if (!(timeConstantError <= MAX_RELATIVE_STANDARD_ERROR * model.timeConstantSeconds)) {
    warnings.push(
      `time constant is not pinned down: +-${g(timeConstantError, 3)} s on ${g(model.timeConstantSeconds, 4)} s, ` +
        `more than ${(100 * MAX_RELATIVE_STANDARD_ERROR).toFixed(0)}%`
    );
  }
  // SolversScope addition: friction can't push the mechanism along. A clearly negative value
  // means the power has an offset the model doesn't know about (a feedforward/closed loop, or a velocity that
  // isn't driven by this power), so none of the numbers can be trusted.
  if (includeFriction && friction < -Math.max(0.01, 2 * frictionError)) {
    warnings.push(
      `friction came out negative (${g(friction, 3)} of full power), which is physically impossible: the power ` +
        "probably comes from a controller with a feedforward/offset, or the velocity key isn't the mechanism this " +
        "power drives. Fit an open-loop stretch (raw setPower) instead."
    );
  }
  if (includeFriction && !(frictionError <= MAX_FRICTION_STANDARD_ERROR)) {
    warnings.push(
      `friction is not pinned down: +-${g(frictionError, 3)} on ${g(friction, 3)}, more than ` +
        `${MAX_FRICTION_STANDARD_ERROR.toFixed(2)} of full power`
    );
  }

  return {
    model,
    freeSpeedStandardError: freeSpeedError,
    timeConstantStandardError: timeConstantError,
    frictionStandardError: frictionError,
    conditionNumber: solution.conditionNumber,
    frictionFitted: includeFriction,
    windowsUsed: rows.length,
    windowsSkipped: skipped,
    windowStartSeconds: first,
    windowEndSeconds: last,
    meanStepSeconds: stepSum / stepCount,
    restBand,
    windowResidualRms: solution.rmsResidual,
    rSquared: solution.rSquared,
    outputErrorRms: outputErrorRms(model, samples, first, last, restBand),
    warnings,
    trustworthy: warnings.length === 0
  };
}

export function computeRestBand(samples: FitSamples, fromSeconds: number, toSeconds: number): number {
  const speeds: number[] = [];
  for (let k = 0; k < samples.timeSeconds.length; k++) {
    const t = samples.timeSeconds[k];
    if (t >= fromSeconds && t <= toSeconds) speeds.push(Math.abs(samples.velocity[k]));
  }
  if (speeds.length === 0) return 0;
  speeds.sort((a, b) => a - b);
  return REST_FRACTION * speeds[Math.floor(REST_PERCENTILE * (speeds.length - 1))];
}

/** RMS error of the model run open-loop from the log's power against the log's velocity (predicted frames only). */
export function outputErrorRms(
  model: FirstOrderModel,
  samples: FitSamples,
  fromSeconds: number,
  toSeconds: number,
  restBand = computeRestBand(samples, fromSeconds, toSeconds)
): number {
  const stepped = new Array<boolean>(samples.timeSeconds.length).fill(false);
  const simulated = simulateModel(model, samples, fromSeconds, toSeconds, restBand, stepped);
  let sumSquares = 0;
  let count = 0;
  for (let k = 0; k < samples.timeSeconds.length; k++) {
    if (stepped[k]) {
      const error = samples.velocity[k] - simulated[k];
      sumSquares += error * error;
      count++;
    }
  }
  return count === 0 ? NaN : Math.sqrt(sumSquares / count);
}

/**
 * Runs the model open-loop from the log's own power (plain Euler, one step per frame: the equation the fit
 * solves). Starts, and restarts after a gap, from the measured velocity. NaN outside the window.
 */
export function simulateModel(
  model: FirstOrderModel,
  samples: FitSamples,
  fromSeconds: number,
  toSeconds: number,
  restBand = computeRestBand(samples, fromSeconds, toSeconds),
  stepped: boolean[] = new Array<boolean>(samples.timeSeconds.length).fill(false)
): number[] {
  const out = new Array<number>(samples.timeSeconds.length).fill(NaN);
  const decayPerSecond = 1 / model.timeConstantSeconds;
  let running = false;
  let v = 0;
  for (let k = 0; k < samples.timeSeconds.length; k++) {
    const t = samples.timeSeconds[k];
    if (t < fromSeconds || t > toSeconds) {
      running = false;
      continue;
    }
    const dt = k === 0 ? NaN : t - samples.timeSeconds[k - 1];
    if (!running || !(dt > 0) || dt > MAX_GAP_SECONDS) {
      v = samples.velocity[k];
      running = true;
    } else {
      const target = model.freeSpeed * effectivePower(samples, k - 1);
      const direction =
        samples.frictionDirection != null ? samples.frictionDirection[k - 1] : signOutsideRestBand(v, restBand);
      const friction = model.freeSpeed * model.coulombFrictionPower * direction;
      v += dt * decayPerSecond * (target - v - friction);
      stepped[k] = true;
    }
    out[k] = v;
  }
  return out;
}

/** Like Java's %.Ng. */
function g(value: number, digits: number): string {
  return Number.isFinite(value) ? Number(value.toPrecision(digits)).toString() : String(value);
}

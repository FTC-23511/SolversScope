// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The REV hub's built-in motor velocity loop (RUN_USING_ENCODER / setVelocity) and RUN_TO_POSITION's position loop.
 *
 * Portions Copyright (c) 2026, Horizon (FTC 36596), BSD-3-Clause; see licenses/Horizon (FTC 36596).txt.
 * The hub firmware isn't published, so this is an
 * approximation: PIDF in hub units (output full scale 32767), 100 Hz loop, integral clamped to full scale,
 * default velocity PIDF 10 / 3 / 0 / 0 and position P 10. Put your own setVelocityPIDFCoefficients numbers in
 * RobotConstants.ts (`ROBOT.flywheel.hubPidf`).
 */

export const CONTROL_PERIOD_SECONDS = 0.01;
export const FULL_SCALE_OUTPUT = 32767;

export interface Pidf {
  p: number;
  i: number;
  d: number;
  f: number;
}

export const DEFAULT_VELOCITY_PIDF: Pidf = { p: 10, i: 3, d: 0, f: 0 };
export const DEFAULT_POSITION_PIDF: Pidf = { p: 10, i: 0, d: 0, f: 0 };

export class HubVelocityLoop {
  private integralOutput = 0;
  private previousError = 0;
  private hasPreviousError = false;

  constructor(
    public velocityPidf: Pidf = { ...DEFAULT_VELOCITY_PIDF },
    public positionPidf: Pidf = { ...DEFAULT_POSITION_PIDF }
  ) {}

  /** Clears the integral and derivative history (the hub does this on a run-mode change). */
  reset() {
    this.integralOutput = 0;
    this.previousError = 0;
    this.hasPreviousError = false;
  }

  /** RUN_TO_POSITION's outer loop: the velocity target (ticks/s) for a position error, capped at the speed limit. */
  positionLoopVelocityTarget(targetTicks: number, measuredTicks: number, speedLimitTicksPerSecond: number): number {
    return clamp(this.positionPidf.p * (targetTicks - measuredTicks), speedLimitTicksPerSecond);
  }

  /** Motor power (-1..1) for a velocity target, after `elapsedSeconds` since the last call. Ticks/s in, power out. */
  velocityLoopPower(targetTicksPerSecond: number, measuredTicksPerSecond: number, elapsedSeconds: number): number {
    const cycles = elapsedSeconds / CONTROL_PERIOD_SECONDS;
    const error = targetTicksPerSecond - measuredTicksPerSecond;
    this.integralOutput = clamp(this.integralOutput + this.velocityPidf.i * error * cycles, FULL_SCALE_OUTPUT);
    const derivative = this.hasPreviousError ? (this.velocityPidf.d * (error - this.previousError)) / cycles : 0;
    this.previousError = error;
    this.hasPreviousError = true;
    const output =
      this.velocityPidf.p * error + this.integralOutput + derivative + this.velocityPidf.f * targetTicksPerSecond;
    return clamp(output / FULL_SCALE_OUTPUT, 1);
  }
}

function clamp(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value));
}

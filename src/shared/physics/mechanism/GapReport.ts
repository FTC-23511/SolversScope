// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Markdown "sim vs real" report for one or more fitted mechanisms: the fitted numbers, their standard errors,
 * the sim's own numbers (from RobotConstants.ts) and the gap between them. It changes nothing; a person reads it
 * and copies trustworthy numbers into RobotConstants.ts.
 *
 * Portions Copyright (c) 2026, Horizon (FTC 36596), BSD-3-Clause; see licenses/Horizon (FTC 36596).txt.
 * Rendering only (no file I/O) so it also runs in the renderer.
 */

import { FirstOrderFitResult, FirstOrderModel, MAX_CONDITION_NUMBER, WINDOW_FRAMES } from "./FirstOrderFit";

export interface GapQuantity {
  name: string;
  velocityUnit: string;
  powerSource: string;
  velocitySource: string;
  fit: FirstOrderFitResult;
  /** The sim's own parameters for this mechanism (from RobotConstants.ts), in the same velocity unit. */
  sim: FirstOrderModel;
  /** Open-loop RMS error of the sim's model against the log (outputErrorRms with `sim`). */
  simOutputErrorRms: number;
  /** Where in RobotConstants.ts the numbers go, e.g. "ROBOT.flywheel". */
  constantsPath?: string;
}

export function renderGapReport(
  title: string,
  logName: string,
  voltageNote: string,
  quantities: GapQuantity[],
  notes: string[] = []
): string {
  let md = `# ${title}\n\n`;
  md += "| | |\n|---|---|\n";
  md += `| Log | \`${logName}\` |\n`;
  md += `| Battery voltage | ${voltageNote} |\n`;
  md +=
    "| Model | first order: `dv/dt = (freeSpeed * (u - friction * direction) - v) / timeConstant` " +
    "(the sim's motor model plus a sliding-friction term) |\n\n";

  if (quantities.some((q) => !q.fit.trustworthy)) {
    md += "## Warnings: do not trust these rows\n\n";
    for (const q of quantities) for (const warning of q.fit.warnings) md += `- **${q.name}:** ${warning}\n`;
    md += "\n";
  }

  md += "## Gap table\n\n";
  md +=
    "Real is the least-squares fit to the log, and +- is one standard error on it. Sim is the number in " +
    "`src/shared/physics/RobotConstants.ts`. Gap is real minus sim, and as a share of sim. The +- counts the " +
    "measurement noise only, not how far the model itself is from the robot (sensor lag, friction that isn't " +
    "exactly Coulomb, controller noise in the power), so read it as a lower bound on the uncertainty.\n\n";
  md += "| Quantity | Parameter | Real (fitted) | +- | Sim | Gap | Unit |\n";
  md += "|---|---|---|---|---|---|---|\n";
  for (const q of quantities) {
    md += row(
      q.name,
      "free speed at full power",
      q.fit.model.freeSpeed,
      q.fit.freeSpeedStandardError,
      q.sim.freeSpeed,
      q.velocityUnit
    );
    md += row(
      q.name,
      `time constant (Euler step of ${num(1000 * q.fit.meanStepSeconds)} ms)`,
      q.fit.model.timeConstantSeconds,
      q.fit.timeConstantStandardError,
      q.sim.timeConstantSeconds,
      "s"
    );
    if (q.fit.frictionFitted) {
      md += row(
        q.name,
        "friction",
        q.fit.model.coulombFrictionPower,
        q.fit.frictionStandardError,
        q.sim.coulombFrictionPower,
        "fraction of full power"
      );
    } else {
      md += `| ${q.name} | friction | not fitted | | ${num(
        q.sim.coulombFrictionPower
      )} | n/a | fraction of full power |\n`;
    }
  }

  md += "\n## Model error vs the log\n\n";
  md +=
    "Each model run open-loop from the log's own power, compared with the log's measured velocity: RMS of the " +
    "difference. This is the number to trust most.\n\n";
  md += "| Quantity | Fitted model | Sim's model | Unit |\n|---|---|---|---|\n";
  for (const q of quantities)
    md += `| ${q.name} | ${num(q.fit.outputErrorRms)} | ${num(q.simOutputErrorRms)} | ${q.velocityUnit} |\n`;

  md += "\n## Fit quality and window\n\n";
  md +=
    "| Quantity | Window, s | Windows used | Skipped | Window residual RMS | R squared | Condition number | Power from | Velocity from |\n";
  md += "|---|---|---|---|---|---|---|---|---|\n";
  for (const q of quantities) {
    md +=
      `| ${q.name} | ${num(q.fit.windowStartSeconds)} to ${num(q.fit.windowEndSeconds)} | ${q.fit.windowsUsed} | ` +
      `${q.fit.windowsSkipped} | ${num(q.fit.windowResidualRms)} ${q.velocityUnit} | ${num(q.fit.rSquared)} | ` +
      `${num(q.fit.conditionNumber)} | ${q.powerSource} | \`${q.velocitySource}\` |\n`;
  }

  const trusted = quantities.filter((q) => q.fit.trustworthy && q.constantsPath);
  if (trusted.length > 0) {
    md += "\n## Copy into RobotConstants.ts (only if you agree with the fit)\n\n";
    for (const q of trusted) {
      md +=
        `- \`${q.constantsPath}\`: free speed ${num(q.fit.model.freeSpeed)} ${q.velocityUnit}, time constant ` +
        `${num(q.fit.model.timeConstantSeconds)} s, friction ${num(q.fit.model.coulombFrictionPower)}. Set its ` +
        "`source` to the log name and date.\n";
    }
  }

  md += "\n## Reading it\n\n";
  md +=
    "- **Open-loop error** is the number to trust: if the sim's error is much larger than the fit's, the sim is not " +
    "describing this robot.\n";
  md +=
    `- **Window residual** and **R squared** say how well the velocity change over each ${WINDOW_FRAMES}-frame window ` +
    "was explained; a high R squared does NOT make the parameters right. The **standard errors** and the " +
    `**condition number** (above ${num(MAX_CONDITION_NUMBER)} the data barely tells the parameters apart) say ` +
    "whether the parameters are pinned down.\n";
  md +=
    "- **Closed-loop logs.** While a controller (flywheel PIDF, path follower) holds a steady setpoint the power is " +
    "a fixed mix of the velocity, and the fit can't separate the parameters, even with a clean R squared. " +
    "Spin-ups, setpoint changes and open-loop stick driving pin them down. Any fit the data couldn't pin down is " +
    "listed under Warnings.\n";
  md +=
    "- **Time constant** is the one for a sim that steps once per log frame (the step it names). The real, " +
    "continuous plant's is about half a step shorter. It also includes sensor lag.\n";
  md +=
    "- **Nothing was changed.** These numbers are printed here and nowhere else. Copy them into " +
    "`RobotConstants.ts` when you decide the fit is trustworthy.\n";
  for (const line of notes) md += `- ${line}\n`;
  return md;
}

function row(
  quantity: string,
  parameter: string,
  real: number,
  standardError: number,
  sim: number,
  unit: string
): string {
  return `| ${quantity} | ${parameter} | ${num(real)} | ${num(standardError)} | ${num(sim)} | ${gap(
    real,
    sim
  )} | ${unit} |\n`;
}

export function gap(real: number, sim: number): string {
  const difference = real - sim;
  let text = signed(difference);
  if (sim !== 0 && Number.isFinite(sim)) {
    const pct = (100 * difference) / Math.abs(sim);
    text += ` (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%)`;
  }
  return text;
}

/** Like Java's %.4g. */
export function num(value: number): string {
  if (Number.isNaN(value)) return "n/a";
  if (!Number.isFinite(value)) return String(value);
  return Number(value.toPrecision(4)).toString();
}

function signed(value: number): string {
  if (Number.isNaN(value)) return "n/a";
  return (value >= 0 ? "+" : "") + num(value);
}

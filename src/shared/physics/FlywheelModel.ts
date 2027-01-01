// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The shooter flywheel as the robot runs it: the hub's velocity PIDF (setVelocity) driving a first-order motor,
 * with the numbers from RobotConstants.ts (FLYWHEEL, BATTERY). Answers "how long does spin-up take" and "how far
 * does a shot drop the speed and how fast does it come back" from measured numbers instead of guesses.
 *
 * Built on Mechanism1DofPlant (motor) + HubVelocityLoop (hub firmware).
 */

import { BATTERY, FLYWHEEL } from "./RobotConstants";
import { HubVelocityLoop, Pidf } from "./mechanism/HubVelocityLoop";
import { Mechanism1DofPlant } from "./mechanism/MechanismPlants";

export interface FlywheelParams {
  freeSpeedRpm: number;
  timeConstantSec: number;
  ticksPerRev: number;
  hubPidf: Pidf;
  /** Battery voltage now and the voltage freeSpeedRpm was measured at. */
  volts: number;
  nominalVolts: number;
}

export function flywheelParamsFromConstants(): FlywheelParams {
  return {
    freeSpeedRpm: FLYWHEEL.freeSpeedRpm,
    timeConstantSec: FLYWHEEL.timeConstantSec,
    ticksPerRev: FLYWHEEL.ticksPerRev,
    hubPidf: { ...FLYWHEEL.hubPidf },
    volts: BATTERY.restingVolts,
    nominalVolts: BATTERY.nominalVolts
  };
}

export interface FlywheelTrace {
  timeSec: number[];
  rpm: number[];
  power: number[];
  /** First time the speed is within 5% of the target and stays there, or NaN if it never settles. */
  settleTimeSec: number;
}

/**
 * Runs the flywheel from `startRpm` with setVelocity(targetRpm) for `durationSec`, at the hub's 10 ms loop.
 * `shotTimesSec` drop the speed by FLYWHEEL.dropPctPerShot at those times (a ball going through).
 */
export function simulateFlywheel(
  targetRpm: number,
  durationSec: number,
  params: FlywheelParams = flywheelParamsFromConstants(),
  startRpm = 0,
  shotTimesSec: number[] = [],
  dropPctPerShot = FLYWHEEL.dropPctPerShot
): FlywheelTrace {
  const dt = 0.01;
  const ticksPerRpm = params.ticksPerRev / 60;
  // Lower battery = lower free speed (power scales with volts / nominal)
  const voltScale = params.volts / params.nominalVolts;
  const plant = new Mechanism1DofPlant({
    timeConstant: params.timeConstantSec,
    maxSpeed: params.freeSpeedRpm * ticksPerRpm,
    minPosition: -Infinity,
    maxPosition: Infinity,
    gravityHoldPowerFraction: 0
  });
  plant.setVelocity(startRpm * ticksPerRpm);
  const loop = new HubVelocityLoop(params.hubPidf);
  const pending = [...shotTimesSec].sort((a, b) => a - b);
  const trace: FlywheelTrace = { timeSec: [], rpm: [], power: [], settleTimeSec: NaN };
  const steps = Math.round(durationSec / dt);
  let settledSince = NaN;
  for (let k = 0; k <= steps; k++) {
    const t = k * dt;
    while (pending.length > 0 && pending[0] <= t) {
      pending.shift();
      plant.setVelocity(plant.getVelocity() * (1 - dropPctPerShot / 100));
    }
    const rpm = plant.getVelocity() / ticksPerRpm;
    const power = loop.velocityLoopPower(targetRpm * ticksPerRpm, plant.getVelocity(), dt);
    trace.timeSec.push(t);
    trace.rpm.push(rpm);
    trace.power.push(power);
    if (Math.abs(rpm - targetRpm) <= 0.05 * Math.abs(targetRpm)) {
      if (Number.isNaN(settledSince)) settledSince = t;
    } else {
      settledSince = NaN;
    }
    plant.update(dt, power * voltScale);
  }
  trace.settleTimeSec = settledSince;
  return trace;
}

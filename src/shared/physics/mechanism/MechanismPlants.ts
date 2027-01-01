// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * One-axis mechanism models: a motor-driven joint (slide, arm, flywheel, turret) and a positional servo.
 *
 * Portions Copyright (c) 2026, Horizon (FTC 36596), BSD-3-Clause; see licenses/Horizon (FTC 36596).txt.
 * Same math and
 * checks. The Java versions read power from a fake motor; here the power or servo command is passed to update().
 *
 * Units are whatever the config uses (inches, degrees, RPM...), as long as maxSpeed is position units per second.
 * Numbers come from RobotConstants.ts (`ROBOT.mechanisms`), which is where measured values go.
 */

export interface MechanismConfig {
  /** Velocity time constant (s): velocity closes ~63% of the gap to its target in one constant. > 0. */
  timeConstant: number;
  /** Speed at full power, position units per second. > 0. */
  maxSpeed: number;
  /** End stops (position units). -Infinity / Infinity for none (a flywheel or turret with no stop). */
  minPosition: number;
  maxPosition: number;
  /**
   * Share of full power that only holds the mechanism up against gravity (subtracted from the power), 0..1.
   * Nonzero pulls toward minPosition, so it needs a finite minPosition. 0 for flywheels and horizontal slides.
   */
  gravityHoldPowerFraction: number;
}

export interface PositionalServoConfig {
  /** Time constant of the move toward the commanded position (s). > 0. */
  timeConstant: number;
  /** Fastest the servo can move, position units per second (from the datasheet's sec/60 deg). > 0. */
  maxSpeed: number;
  minPosition: number;
  maxPosition: number;
  /** Mechanism position at servo command 0 and 1 (setPosition(0) / setPosition(1)). Must differ. */
  positionAtCommandZero: number;
  positionAtCommandOne: number;
  /** A command within this of where the servo is (command units, 0..1) doesn't move it. 0 = none. */
  commandDeadband: number;
  /** Commands round to this grid (command units, 0..1). 0 = continuous. */
  commandQuantum: number;
}

/** First-order motor-driven joint with end stops and a gravity-hold term. Exact exponential step (no Euler error). */
export class Mechanism1DofPlant {
  private readonly config: MechanismConfig;
  private position: number;
  private velocity = 0;

  constructor(config: MechanismConfig) {
    const { timeConstant, maxSpeed, minPosition, maxPosition, gravityHoldPowerFraction } = config;
    requireFinite(timeConstant, "timeConstant");
    requireFinite(maxSpeed, "maxSpeed");
    requireFinite(gravityHoldPowerFraction, "gravityHoldPowerFraction");
    if (Number.isNaN(minPosition)) throw new Error(`minPosition must be a number, got ${minPosition}`);
    if (Number.isNaN(maxPosition)) throw new Error(`maxPosition must be a number, got ${maxPosition}`);
    if (timeConstant <= 0) throw new Error(`timeConstant must be positive, got ${timeConstant}`);
    if (maxSpeed <= 0) throw new Error(`maxSpeed must be positive, got ${maxSpeed}`);
    if (minPosition >= maxPosition)
      throw new Error(`minPosition must be < maxPosition, got [${minPosition}, ${maxPosition}]`);
    if (gravityHoldPowerFraction < 0 || gravityHoldPowerFraction >= 1) {
      throw new Error(`gravityHoldPowerFraction must be in [0, 1), got ${gravityHoldPowerFraction}`);
    }
    if (gravityHoldPowerFraction > 0 && minPosition === -Infinity) {
      throw new Error(
        "a mechanism with no lower end-limit can't be gravity-loaded (it would sag forever): give it a real " +
          "minPosition, or use gravityHoldPowerFraction 0"
      );
    }
    this.config = { ...config };
    this.position = this.clamp(0);
  }

  /**
   * Advances by `deltaTime` seconds with the motor at `power` (-1..1, after any REVERSE direction). Call once per
   * loop after the robot code has set the power: read, decide, command, then update.
   */
  update(deltaTime: number, power: number) {
    if (!Number.isFinite(deltaTime) || deltaTime <= 0) return;
    if (!Number.isFinite(power)) power = 0;
    const { timeConstant, maxSpeed, minPosition, maxPosition, gravityHoldPowerFraction } = this.config;
    const netPower = Math.max(-1, Math.min(1, power - gravityHoldPowerFraction));
    const cmdVelocity = netPower * maxSpeed;
    const decay = Math.exp(-deltaTime / timeConstant);
    const v0 = this.velocity;
    const travel = cmdVelocity * deltaTime + (v0 - cmdVelocity) * timeConstant * (1 - decay);
    this.velocity = cmdVelocity + (v0 - cmdVelocity) * decay;
    const unclamped = this.position + travel;
    this.position = this.clamp(unclamped);
    if (
      this.position !== unclamped ||
      (this.position <= minPosition && this.velocity < 0) ||
      (this.position >= maxPosition && this.velocity > 0)
    ) {
      this.velocity = 0;
    }
  }

  getPosition(): number {
    return this.position;
  }
  getVelocity(): number {
    return this.velocity;
  }
  /** Velocity as a share of maxSpeed: what a fake encoder's measured speed fraction would read. */
  getVelocityFractionOfMaxSpeed(): number {
    return this.velocity / this.config.maxSpeed;
  }
  /** Teleports the mechanism (clamped to its stops) and stops it. */
  setPosition(position: number) {
    this.position = this.clamp(requireFinite(position, "position"));
    this.velocity = 0;
  }
  /** Sets the velocity directly (e.g. a flywheel that drops speed when a ball goes through it). */
  setVelocity(velocity: number) {
    this.velocity = requireFinite(velocity, "velocity");
  }

  private clamp(value: number): number {
    return Math.max(this.config.minPosition, Math.min(this.config.maxPosition, value));
  }
}

/** A positional servo: first-order move toward the commanded spot, capped at maxSpeed, with deadband and quantization. */
export class PositionalServoPlant {
  private readonly config: PositionalServoConfig;
  private command: number;
  private position: number;
  private velocity = 0;

  constructor(config: PositionalServoConfig, initialCommand = 0) {
    const keys: (keyof PositionalServoConfig)[] = [
      "timeConstant",
      "maxSpeed",
      "minPosition",
      "maxPosition",
      "positionAtCommandZero",
      "positionAtCommandOne",
      "commandDeadband",
      "commandQuantum"
    ];
    for (const key of keys) requireFinite(config[key], key);
    if (config.timeConstant <= 0) throw new Error(`timeConstant must be positive, got ${config.timeConstant}`);
    if (config.maxSpeed <= 0) throw new Error(`maxSpeed must be positive, got ${config.maxSpeed}`);
    if (config.minPosition >= config.maxPosition) {
      throw new Error(`minPosition must be < maxPosition, got [${config.minPosition}, ${config.maxPosition}]`);
    }
    if (config.commandDeadband < 0 || config.commandDeadband >= 1) {
      throw new Error(
        `commandDeadband is in command units of the servo's [0, 1] sweep, so it must be in [0, 1), got ${config.commandDeadband}`
      );
    }
    if (config.commandQuantum < 0 || config.commandQuantum >= 1) {
      throw new Error(
        `commandQuantum is in command units of the servo's [0, 1] sweep, so it must be in [0, 1), got ${config.commandQuantum}`
      );
    }
    if (config.positionAtCommandZero === config.positionAtCommandOne) {
      throw new Error(
        "positionAtCommandZero and positionAtCommandOne must differ (a servo that maps to one position can't move)"
      );
    }
    this.config = { ...config };
    this.command = initialCommand;
    this.position = this.commandedPosition();
  }

  /** Like Servo.setPosition: 0..1. */
  setCommand(command: number) {
    this.command = Math.max(0, Math.min(1, requireFinite(command, "command")));
  }

  update(deltaTime: number) {
    if (!Number.isFinite(deltaTime) || deltaTime <= 0) return;
    const command = this.quantizedCommand();
    const target = this.positionForCommand(command);
    if (Math.abs(command - this.commandHeldAt(this.position)) <= this.config.commandDeadband) {
      this.velocity = 0;
      return;
    }
    let step = (target - this.position) * (1 - Math.exp(-deltaTime / this.config.timeConstant));
    const maxStep = this.config.maxSpeed * deltaTime;
    step = Math.max(-maxStep, Math.min(maxStep, step));
    const previous = this.position;
    this.position = this.clamp(this.position + step);
    this.velocity = (this.position - previous) / deltaTime;
  }

  getPosition(): number {
    return this.position;
  }
  getCommandedPosition(): number {
    return this.commandedPosition();
  }
  getVelocity(): number {
    return this.velocity;
  }
  setPosition(position: number) {
    this.position = this.clamp(requireFinite(position, "position"));
    this.velocity = 0;
  }

  private commandedPosition(): number {
    return this.positionForCommand(this.quantizedCommand());
  }
  private quantizedCommand(): number {
    const q = this.config.commandQuantum;
    if (q <= 0) return this.command;
    return Math.max(0, Math.min(1, Math.round(this.command / q) * q));
  }
  private positionForCommand(command: number): number {
    const { positionAtCommandZero: p0, positionAtCommandOne: p1 } = this.config;
    return this.clamp(p0 + command * (p1 - p0));
  }
  private commandHeldAt(position: number): number {
    const { positionAtCommandZero: p0, positionAtCommandOne: p1 } = this.config;
    return (position - p0) / (p1 - p0);
  }
  private clamp(value: number): number {
    return Math.max(this.config.minPosition, Math.min(this.config.maxPosition, value));
  }
}

function requireFinite(value: number, name: string): number {
  if (!Number.isFinite(value)) throw new Error(`${name} must be finite, got ${value}`);
  return value;
}

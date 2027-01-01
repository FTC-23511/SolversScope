// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * ============================================================================================================
 *  ROBOT CONSTANTS: the one place to type in numbers measured on the real robot and real game pieces.
 * ============================================================================================================
 *
 * Shot Lab, Drive Competition, Auto Check and the loose-ball physics all read their starting numbers from here.
 * Change a number, run `npm run test:sim`, then `npm run compile` (or `npm run watch`) and restart SolversScope.
 *
 * HOW TO FILL IT IN
 *  1. Measure the thing (each number says how). Write the value with its unit as named in the key:
 *     `In` = inches, `M` = metres, `Mps` = metres per second, `Deg` = degrees, `Rpm`, `Grams`, `Volts`, `Sec`.
 *  2. Change that group's `source` from "estimate" to what you did, e.g. "measured 2026-12-05, 10 drops".
 *     Anything still marked "estimate" is a guess the sim is making for you.
 *  3. Motor numbers (free speed, time constant, friction) don't need a stopwatch: log a run, then
 *     `npm run fit -- <log.rlog> --power <key> --velocity <key> [--volts <key>] --compare flywheel`
 *     prints the fitted numbers next to the ones here and writes a .fit.md report. Copy them only if it
 *     reports no warnings.
 *
 * Tabs you already have open keep the numbers they saved; open a new Shot Lab / Drive Competition tab to pick up changes.
 * This file is plain data: it imports no physics code, so anything can import it.
 */

import type { DrivetrainType } from "./DriveSim";
import type { ShotErrorModel } from "./ShotErrorModel";
import type { SpinMode } from "./ShotLaunch";

/** Multiply inches by this to get metres: `14.5 * IN`. */
export const IN = 0.0254;

// ------------------------------------------------------------------------------------------------ Drivetrain
export const DRIVETRAIN = {
  source: "estimate",
  type: "mecanum" as DrivetrainType,
  /**
   * Top speed at full stick on a fresh battery (m/s). Measure: drive full speed across 2 tiles (48 in) and time
   * the second tile with video, or `npm run fit --compare drive` on a drive-encoder log (free speed in m/s).
   */
  maxSpeedMps: 1.8,
  /**
   * Fastest speed change before the wheels slip (m/s^2). Measure: film a full-stick launch from rest; speed
   * reached after 0.25 s divided by 0.25. The fit's free speed / time constant is the motor's limit; use the
   * smaller of the two.
   */
  maxAccelMps2: 4.0,
  /**
   * Hardest stop when you let go of the sticks or get shoved (m/s^2): BRAKE zero-power mode on the drive motors plus
   * tire grip on the tiles (about mu * g). Measure: film a full-speed stop; top speed divided by the time to stop.
   */
  brakeDecelMps2: 9.0,
  /** Top spin rate at full turn stick (deg/s). Measure: time 5 full spins in place, 1800 / seconds. */
  maxTurnRateDegPerSec: 300,
  /** Turn acceleration limit (deg/s^2). From video like maxAccel, or leave. */
  maxTurnAccelDegPerSec2: 1200,
  /** Mecanum only: strafe top speed / forward top speed. Measure: time a full-stick strafe over the same 48 in. */
  strafeEfficiency: 0.8,
  /**
   * Frame outside size (in), between the faces that touch a wall: back plate to the intake's beater bar, and side plate
   * to side plate. From the robot repo's RobotGeometry (v1.5 CAD, 2026-11-28: ROBOT_LENGTH / ROBOT_WIDTH).
   */
  lengthIn: 17.27,
  widthIn: 14.66,
  /**
   * How far the frame's middle sits ahead of the pose point (the midpoint of the drive axles), in: half the length
   * minus RobotGeometry.ROBOT_BACK_TO_CENTER (6.986 in). The back is 6.99 in behind the pose point, the front 10.28 in ahead.
   */
  frameCenterAheadIn: 17.27 / 2 - 6.986,
  /** Wheel center to wheel center: left-right (track width, estimate) and front-back (wheelbase: v1.5 CAD axles 228.9 mm apart), in. */
  trackWidthIn: 13.5,
  wheelBaseIn: 9.01
};

// ------------------------------------------------------------------------------------------------ Battery
export const BATTERY = {
  source: "estimate",
  /** Voltage of a freshly charged pack at rest, as the Driver Station shows before a match (V). */
  restingVolts: 12.6,
  /** Voltage the speeds above (and the shooter's exit speed) were measured at (V). */
  nominalVolts: 12.6,
  /** How far the voltage dips during a hard full-stick launch (V). From a log of the hub's battery voltage. */
  sagVoltsAtFullLoad: 1.5,
  /** Resting voltage lost per minute of hard driving (V/min). Log a full practice match: (start - end) / minutes. */
  drainVoltsPerMinute: 0.4,
  /** Match-to-match spread of the starting voltage, one standard deviation (V). From a few weeks of DS readings. */
  matchStdDevVolts: 0.4
};

// ------------------------------------------------------------------------------------------------ Shooter
export const SHOOTER = {
  source: "estimate",
  /** Where the ball leaves the shooter: ahead of the robot's center (m) and above the tiles (m). Tape measure. */
  exitAheadOfCenterM: 0.1,
  launchHeightM: 0.3,
  /** Launch angle above horizontal (deg). Measure with a phone angle app on the hood, or from slow-motion video. */
  hoodAngleDeg: 70,
  /** Turret angle from straight ahead (deg); 0 for a fixed shooter. */
  turretYawDeg: 0,
  /**
   * Ball speed leaving the shooter (m/s). Shot Lab solves the speed that scores, so this is only a starting
   * point. Measure: slow-motion video against a tape measure, distance moved over the first few frames.
   */
  exitSpeedMps: 6.5,
  spinMode: "backspin" as SpinMode,
  /** Ball spin (RPM). Slow-motion video of a marked ball: frames per turn. */
  spinRpm: 1500,
  /** Exit speed lost per volt below nominal (% per V). Log exit speed / flywheel RPM at a few battery levels. */
  speedPctPerVolt: 1.5
};

// ------------------------------------------------------------------------------------------------ Flywheel
export const FLYWHEEL = {
  source: "estimate",
  /**
   * Flywheel speed at full power, nominal voltage (RPM at the wheel). From `npm run fit --compare flywheel`
   * on a log with power and velocity (spin-ups from rest pin it down best), or the motor's free speed x gearing.
   */
  freeSpeedRpm: 6000,
  /** Seconds to close ~63% of the gap to a new speed. From the fit. Also how fast it recovers after a shot. */
  timeConstantSec: 0.25,
  /** Sliding friction as a share of full power. From the fit (0 if you fit without friction). */
  frictionPower: 0,
  /** Encoder ticks per wheel revolution (motor CPR x gearing). goBILDA bare motor: 28. */
  ticksPerRev: 28,
  /** Your setVelocityPIDFCoefficients numbers (hub units). The hub's own default is 10 / 3 / 0 / 0. */
  hubPidf: { p: 10, i: 3, d: 0, f: 0 },
  /** Speed lost when a ball goes through (% of target). Log flywheel RPM during a burst. */
  dropPctPerShot: 6,
  /** Time between shots in a burst (s). */
  shotIntervalSec: 0.4
};

// ------------------------------------------------------------------------------------------------ Other mechanisms
/**
 * One-axis mechanisms for `Mechanism1DofPlant` / `PositionalServoPlant` (src/shared/physics/mechanism/MechanismPlants.ts).
 * Position units are degrees here. timeConstant / maxSpeed: from `npm run fit` on that motor's log.
 */
export const MECHANISMS = {
  turret: {
    source: "estimate",
    timeConstant: 0.08,
    /** deg/s at full power. The Drive Competition's turret turns at this rate (its "Turret" settings start from it). */
    maxSpeed: 360,
    /**
     * Travel each way from straight ahead (deg). From the robot repo: Constants.MAX_TURRET_ANGLE = 3.098 rad (177.5 deg),
     * half the 355 deg the servos reach. The Drive Competition's turret stops at these.
     */
    minPosition: -177.5,
    maxPosition: 177.5,
    gravityHoldPowerFraction: 0
  },
  hoodServo: {
    source: "estimate",
    timeConstant: 0.05,
    /** deg/s: from the servo's datasheet (60 / seconds-per-60-deg) */
    maxSpeed: 240,
    minPosition: 30,
    maxPosition: 75,
    /** Hood angle (deg) at setPosition(0) and setPosition(1). Measure with a phone angle app. */
    positionAtCommandZero: 30,
    positionAtCommandOne: 75,
    commandDeadband: 0,
    commandQuantum: 0
  }
};

// ------------------------------------------------------------------------------------------------ Game pieces
/**
 * BIOBUZZ pieces. Diameters are from the manual; the rest isn't, so weigh and film real pieces.
 * Used by Shot Lab / Auto Check flight (GamePresets.BIOBUZZ) and by the HIVE tip weight (TeleopWorld).
 */
export const GAME_PIECES = {
  pollen: {
    source: "estimate (mass from the robot repo's BioBuzzField)",
    diameterIn: 2.8,
    /** Kitchen scale, average of 10 balls (g). */
    massGrams: 24.9,
    /** Air drag (smooth sphere ~0.47; perforated balls higher). Shot Lab -> "Calibrate game piece" fits it from shots. */
    dragCoefficient: 0.6,
    /** Spin curve strength (1 = textbook sphere). Tune until Shot Lab's spin shots match video. */
    magnusScale: 0.35,
    /** Bounce on the tiles in flight sims: sqrt(bounce height / drop height). Shot Lab's drop test fits it. */
    restitution: 0.45
  },
  nectar: {
    source: "estimate (1.6 x POLLEN, from the robot repo)",
    diameterIn: 3.6,
    massGrams: 39.84,
    dragCoefficient: 0.6,
    magnusScale: 0.35,
    restitution: 0.45
  }
};

// ------------------------------------------------------------------------------------------------ Loose balls on the field
/**
 * Balls rolling and bouncing on the tiles in Drive Competition (PiecePhysics.ts). These are copied from the robot repo's
 * sim field (BioBuzzField.world() / GamePiecePhysicsConfig) so Drive Competition matches the auto sim: if you measure
 * new ones, change them in the robot repo too.
 * Note: the flight sims use GAME_PIECES.*.restitution (0.45) for the same tile bounce. Once you've done a drop
 * test, put the same measured number in both.
 */
export const LOOSE_BALLS = {
  source: "estimate (robot repo BioBuzzField.world())",
  /** sqrt(bounce height / drop height) off the tiles, walls, field structures and the robot. */
  floorRestitution: 0.55,
  wallRestitution: 0.55,
  obstacleRestitution: 0.55,
  robotRestitution: 0.3,
  /** Off the HIVE's CELL trays, bar and frame (robot repo BioBuzzField TRAY_RESTITUTION, ESTIMATED). */
  trayRestitution: 0.3,
  /** Ball-ball bounce and grip. */
  ballBallRestitution: 0.68,
  ballBallFriction: 0.6,
  /** How fast a rolling ball slows on the tiles (in/s^2). Roll one at a known speed and measure where it stops: v^2 / (2 d). */
  rollingDecelInPerSec2: 28,
  /** Below this a ball counts as stopped (in/s). */
  restSpeedInPerSec: 2
};

// ------------------------------------------------------------------------------------------------ Shot error
/**
 * Random error of a real shot, one standard deviation each. Shot Lab's "typical" error preset, Auto Check's
 * Monte Carlo and the random match use these. Battery and flywheel come from the groups above.
 */
export const SHOT_ERROR_SOURCE = "estimate";
export const SHOT_ERROR: ShotErrorModel = {
  /** Shot-to-shot exit speed spread (%). Log flywheel RPM at each launch: std dev / mean. */
  exitSpeed: { stdDevPct: 2 },
  battery: {
    nominalVolts: BATTERY.restingVolts,
    stdDevVolts: BATTERY.matchStdDevVolts,
    referenceVolts: BATTERY.nominalVolts,
    speedPctPerVolt: SHOOTER.speedPctPerVolt
  },
  flywheelRecovery: {
    dropPct: FLYWHEEL.dropPctPerShot,
    recoveryTauSec: FLYWHEEL.timeConstantSec,
    shotIntervalSec: FLYWHEEL.shotIntervalSec
  },
  /** Hood / turret angle spread and a fixed offset (deg). Command the same angle 10 times and measure. */
  hoodAngle: { stdDevDeg: 0.75, biasDeg: 0 },
  turretYaw: { stdDevDeg: 0.75, biasDeg: 0 },
  spin: { rpmStdDevPct: 5, axisTiltStdDevDeg: 4 },
  /** Time from "shoot" to the ball leaving (ms), its spread, and how much the code already leads for. */
  releaseLatency: { meanMs: 40, stdDevMs: 15, compensatedMs: 40 },
  /** Pose error (m, deg). Park on tape marks and compare the logged pose. */
  localization: { xyStdDev: 0.03, headingStdDevDeg: 1 },
  /** Robot velocity estimate error (m/s). */
  velocityEstimate: { stdDev: 0.08 },
  launchHeight: { stdDev: 0.005 },
  gamePiece: { massStdDevPct: 3, radiusStdDev: 0.001, dragStdDevPct: 5, magnusStdDevPct: 10, restitutionStdDev: 0.05 },
  air: { gustStdDev: 0.15 },
  defense: { bumpProbability: 0.05, bumpSpeedStdDev: 0.4, bumpYawStdDevDeg: 5 },
  wheelSlip: { speedLossMeanPct: 1.5, speedLossStdDevPct: 1.5, spinLossMeanPct: 6, spinLossStdDevPct: 6 },
  launchVibration: { baseStdDevDeg: 0.15, extraDegPerMps: 0.6 },
  seating: { lateralStdDev: 0.004 },
  airDensity: { stdDevPct: 3 },
  surface: { restitutionStdDev: 0.04, frictionStdDev: 0.08, bounceAngleStdDevDeg: 3 }
};

/** Every group and its `source`, so a UI or report can list what is still an estimate. */
export function constantSources(): { group: string; source: string }[] {
  return [
    { group: "DRIVETRAIN", source: DRIVETRAIN.source },
    { group: "BATTERY", source: BATTERY.source },
    { group: "SHOOTER", source: SHOOTER.source },
    { group: "FLYWHEEL", source: FLYWHEEL.source },
    { group: "MECHANISMS.turret", source: MECHANISMS.turret.source },
    { group: "MECHANISMS.hoodServo", source: MECHANISMS.hoodServo.source },
    { group: "GAME_PIECES.pollen", source: GAME_PIECES.pollen.source },
    { group: "GAME_PIECES.nectar", source: GAME_PIECES.nectar.source },
    { group: "LOOSE_BALLS", source: LOOSE_BALLS.source },
    { group: "SHOT_ERROR", source: SHOT_ERROR_SOURCE },
    { group: "EMULATOR", source: EMULATOR.source }
  ];
}

/** True while a `source` still says it is a guess. */
export function isEstimate(source: string): boolean {
  return source.trim().toLowerCase().startsWith("estimate");
}

// ------------------------------------------------------------------------------------------------ Drive Sim (robot emulator)
/**
 * Things the Drive Sim (the tab that runs your real TeleOp code) can't read off a spec sheet. What your robot is built from
 * (motors, gears, weights) is set in that tab's Hardware panel; these are the small print under it.
 */
export const EMULATOR = {
  source: "estimate",
  /** Tire slip speed (m/s) at which a wheel on foam tiles reaches most of its grip. */
  slipSpeedMps: 0.04,
  /** Drag of mecanum / omni rollers turning under load, and of any wheel rolling on foam tiles (share of the weight on it). */
  rollerDrag: 0.06,
  rollingDrag: 0.02,
  /** Robot frame against a wall or the HIVE frame: bounce (0 to 1) and friction. */
  frameBounce: 0.1,
  frameFriction: 0.25,
  /** The hub's own draw (A). */
  hubAmps: 0.5,
  /** The battery voltage at which a Control Hub drops its motors, and at which they come back (V). */
  brownoutVolts: 6.5,
  recoverVolts: 7.5,
  /** Servos: error at which they push with full force (deg), and the error they ignore (deg). */
  servoFullErrorDeg: 5,
  servoDeadbandDeg: 0.25,
  /** Shot to shot, one standard deviation: exit speed (%) and direction (deg). Film a burst from one spot. */
  shotSpeedSpreadPct: 1,
  shotAngleSpreadDeg: 0.5,
  /** Ball surface speed below which the flywheel can't take a ball (m/s). */
  minLaunchSpeedMps: 1.5,
  /** Sensor noise, one standard deviation. */
  imuNoiseDeg: 0.02,
  analogNoiseVolts: 0.002,
  distanceNoiseMm: 3
};

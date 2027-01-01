// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The team's v1.5 robot as the auto sim describes it (robot repo: BioBuzzSimConfig, Constants, biobuzz.xml), turned into a
 * Drive Sim setup: motors, belts, servo travel, encoders, odometry pods and the way balls take. Hardware only; what any of it
 * does is up to the robot code. The robot repo marks most of these numbers ESTIMATED: measure and change them in the tab.
 */

import {
  Mechanism,
  RobotSetup,
  emptySetup,
  makeDevice,
  makeEncoderWire,
  makeMechanism,
  makeSensor
} from "./RobotSetup";

const HUB = 173;
const EXPANSION = 2;

const motor = (name: string, hub: number, port: number, model: string) =>
  makeDevice({ name, tag: "goBILDA5202SeriesMotor", hub, port, model });
const servo = (name: string, hub: number, port: number, model: string) =>
  makeDevice({ name, tag: "Servo", hub, port, model });

/** Same names and ports as the robot repo's biobuzz.xml. */
export function teamRobot(): RobotSetup {
  const setup = emptySetup();
  setup.hubs = [
    { name: "Control Hub", address: HUB },
    { name: "Expansion Hub 2", address: EXPANSION }
  ];
  setup.devices = [
    motor("BR", HUB, 0, "gobilda-312"),
    motor("BL", HUB, 1, "gobilda-312"),
    motor("FL", HUB, 2, "gobilda-312"),
    motor("FR", HUB, 3, "gobilda-312"),
    makeDevice({ name: "turretAbsoluteEncoder", tag: "AnalogInput", hub: HUB }),
    servo("stopperServo", HUB, 0, "gobilda-torque"),
    servo("rightHoodServo", HUB, 1, "gobilda-torque"),
    servo("leftHoodServo", HUB, 2, "gobilda-torque"),
    servo("leftTurretServo", HUB, 3, "axon-max"),
    servo("rightTurretServo", HUB, 4, "axon-max"),
    makeDevice({ name: "octoquad", tag: "OctoQuadFTC", hub: HUB, bus: 3 }),
    motor("leftIntakeMotor", EXPANSION, 0, "gobilda-1150"),
    motor("rightIntakeMotor", EXPANSION, 1, "gobilda-1150"),
    motor("launchMotor", EXPANSION, 2, "gobilda-6000"),
    motor("launchMotor2", EXPANSION, 3, "gobilda-6000"),
    servo("rightPollinatorServo", EXPANSION, 3, "axon-mini"),
    servo("pollinatorServo", EXPANSION, 5, "axon-mini")
  ];
  const drive = (device: string, ratio: number, flip: boolean, atUs = 1500, atPos = 0) => ({
    device,
    ratio,
    flip,
    atUs,
    atPos
  });
  const wheel = (name: string, device: string, x: number, y: number): Mechanism =>
    makeMechanism("wheel", name, {
      // Matches the top speed measured on the robot (PedroConstants, 2026-11-29): 65.3 in/s forward. The robot repo's CAD
      // notes say 6000 RPM motors at 12.2:1 instead, but that would be 103 in/s
      drives: [drive(device, 1, y < 0)],
      diameterIn: 4.094,
      wheels: [{ x, y }]
    });
  const turret = makeMechanism("turret", "Turret", {
    drives: [drive("leftTurretServo", 1, true, 1520), drive("rightTurretServo", 1, true, 1520)],
    inertiaKgCm2: 120,
    min: -177.5,
    max: 177.5,
    cad: { part: 0, pivot: [-2.119, 0, 10.2], axis: "z", reverse: false, restDeg: 0, on: "" }
  });
  // The hood goes 0 to 17 deg while its servos turn 54: right servo 0.61 to 0.41 (600 to 2400 us range)
  const hood = makeMechanism("hood", "Hood", {
    drives: [drive("rightHoodServo", 3.176, true, 1698), drive("leftHoodServo", 3.176, false, 1302)],
    min: -1,
    max: 18,
    cad: { part: 1, pivot: [-0.063, 0, 12.599], axis: "y", reverse: false, restDeg: 0, on: turret.id }
  });
  const flywheel = makeMechanism("flywheel", "Flywheel", {
    // 26T on the motor, 20T on the wheel. launchMotor launches turning clockwise; launchMotor2 faces it
    drives: [drive("launchMotor", 0.769, true), drive("launchMotor2", 0.769, false)],
    inertiaKgCm2: 4,
    diameterIn: 2.6
  });
  const intake = makeMechanism("roller", "Intake and transfer", {
    drives: [drive("leftIntakeMotor", 1, false), drive("rightIntakeMotor", 1, true)],
    diameterIn: 2
  });
  const stopper = makeMechanism("gate", "Stopper", {
    // 0 deg = open (0.52), about 49 deg = across the balls' way (0.7)
    drives: [drive("stopperServo", 1, false, 1536)],
    min: -80,
    max: 80,
    start: 48
  });
  const pollinator = makeMechanism("arm", "Pollinator", {
    // 0 deg = down under a FLOWER (0.084)
    drives: [drive("pollinatorServo", 1, false, 751), drive("rightPollinatorServo", 1, true, 2249)],
    inertiaKgCm2: 20,
    loadLb: 0.4,
    loadArmIn: 4,
    min: -3,
    max: 140,
    start: 130,
    cad: { part: 3, pivot: [4.437, 0, 5.103], axis: "y", reverse: true, restDeg: 0, on: "" }
  });
  setup.mechanisms = [
    wheel("Front left wheel", "FL", 4.505, 6.25),
    wheel("Front right wheel", "FR", 4.505, -6.25),
    wheel("Back left wheel", "BL", -4.505, 6.25),
    wheel("Back right wheel", "BR", -4.505, -6.25),
    turret,
    hood,
    flywheel,
    intake,
    stopper,
    pollinator
  ];
  setup.encoders = [
    // Through bore encoder on an 18T gear on the 96T turret gear
    makeEncoderWire({
      port: "BR",
      source: "mech:" + turret.id,
      model: "rev-through-bore",
      ticksPerRev: 8192,
      ratio: 96 / 18,
      flip: true
    }),
    // The flywheel's encoder counts down as it launches on its own port (robot repo, 2026-11-21)
    makeEncoderWire({ port: "leftIntakeMotor", source: "motor:launchMotor", flip: true }),
    makeEncoderWire({ port: "launchMotor" })
  ];
  setup.sensors = [
    makeSensor("absoluteEncoder", "turretAbsoluteEncoder", { mechanism: turret.id, zero: 3.084472787 / (2 * Math.PI) }),
    makeSensor("odometry", "octoquad", {
      podLeft: 3.4449,
      podAhead: -5.7264,
      xPort: 7,
      yPort: 6,
      xFlip: true,
      yFlip: true,
      // The code's heading scalar, 1.036, makes up for a gyro that reads this much short
      gyroScale: 1 / 1.0359770043013585
    })
  ];
  const balls = setup.balls;
  balls.enabled = true;
  balls.preload = 4;
  balls.intakeFrom = 6.75;
  balls.intakeTo = 9.785;
  balls.intakeWidth = 13;
  balls.intakeRoller = intake.id;
  balls.points = [
    [7.8, 1.6],
    [6.49, 1.99],
    [3.04, 3.32],
    [0.89, 5.52],
    [-0.33, 9.89]
  ];
  balls.rollers = [{ mechanism: intake.id, from: 0, to: 14, grip: 0.1 }];
  balls.gates = [{ mechanism: stopper.id, at: 11.8, openFrom: -80, openTo: 12 }];
  balls.flower = { mechanism: pollinator.id, tipAhead: 15.55, downBelow: 12, secondsPerBall: 0.19 };
  balls.shooter = {
    flywheel: flywheel.id,
    turret: turret.id,
    hood: hood.id,
    axleAhead: -1.961,
    axleHeight: 9.717,
    // The ball leaves 12 deg flatter than the hood's angle
    launchDeg: 78,
    passes: "front",
    // Both fitted to the shots measured on the robot (the robot code's SHOT_MAP and PRESET_HOOD_TABLE): 12 of 13 go in
    efficiency: 0.62,
    turretX: -2.11
  };
  return setup;
}

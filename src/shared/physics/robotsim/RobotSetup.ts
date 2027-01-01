// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The robot the Drive Sim builds: what is plugged in where, which motor turns which mechanism through which gears,
 * and where each sensor sits. Nothing here says what the robot DOES; only the team's own code does that.
 *
 * Lengths are inches from the robot's pose point (the middle of the drive wheels): x forward, y left, z up. Angles are degrees,
 * counter-clockwise positive seen from above. A mechanism's own positive direction is listed in MECHANISM_KINDS.
 */

import { DRIVETRAIN, EMULATOR } from "../RobotConstants";
import { MOTORS, MotorSpec, ODOMETRY_PODS, SERVOS, ServoSpec } from "./MotorCatalog";

export type MechanismKind = "wheel" | "flywheel" | "roller" | "turret" | "hood" | "arm" | "gate" | "slide" | "other";

export const MECHANISM_KINDS: Record<MechanismKind, { label: string; positive: string; unit: "deg" | "in" }> = {
  wheel: { label: "Drive wheel", positive: "drives the robot forward", unit: "deg" },
  flywheel: { label: "Flywheel", positive: "shoots the ball out", unit: "deg" },
  roller: { label: "Intake / feed roller", positive: "moves balls in, toward the shooter", unit: "deg" },
  turret: { label: "Turret", positive: "turns left (counter-clockwise from above)", unit: "deg" },
  hood: { label: "Hood", positive: "tips the shot forward (lower)", unit: "deg" },
  arm: { label: "Arm", positive: "raises it", unit: "deg" },
  gate: { label: "Gate / stopper", positive: "either way (you say which angles are open)", unit: "deg" },
  slide: { label: "Linear slide", positive: "extends", unit: "in" },
  other: { label: "Other", positive: "about its CAD axis", unit: "deg" }
};

/** One motor or servo turning a mechanism. */
export interface MechanismDrive {
  /** Name in the robot configuration ("" = not chosen yet). */
  device: string;
  /** Turns of the motor or servo for one turn of the mechanism (1 = straight on the shaft, 3 = geared down 3:1). */
  ratio: number;
  /** False: the shaft turning counter-clockwise (looking at the shaft) moves the mechanism in its positive direction. */
  flip: boolean;
  /** Servos: the mechanism is at `atPos` when the pulse is `atUs` microseconds. */
  atUs: number;
  atPos: number;
}

export interface Mechanism {
  id: string;
  name: string;
  kind: MechanismKind;
  drives: MechanismDrive[];
  /** What it takes to spin it, without the motors' own rotors (kg cm^2; slides use loadLb). */
  inertiaKgCm2: number;
  /** Friction in its bearings and gears (N m at the mechanism). */
  frictionNm: number;
  /** Hard stops (null = keeps turning) and where it sits when the robot is switched on. */
  min: number | null;
  max: number | null;
  start: number;
  /** Weight gravity pulls on (lb), how far its middle is from the pivot (in), and its angle above level at position 0 (deg). */
  loadLb: number;
  loadArmIn: number;
  loadAngleDeg: number;
  /** Wheels, rollers and flywheels: outside diameter. Slides: the spool's. */
  diameterIn: number;
  wheelType: "mecanum" | "omni" | "traction";
  /** Wheel contact spots this mechanism turns (a tank side has two or three). */
  wheels: { x: number; y: number }[];
  /** Tire grip on foam tiles. */
  grip: number;
  /** Swerve: the mechanism whose angle steers this wheel. */
  steeredBy: string;
  /** Which moving part of the CAD this is (component number, -1 = none), its pivot, axis, and what carries it. */
  cad: {
    part: number;
    pivot: [number, number, number];
    axis: "x" | "y" | "z";
    reverse: boolean;
    restDeg: number;
    on: string;
  };
}

export type SensorKind =
  | "absoluteEncoder"
  | "limit"
  | "beam"
  | "distance"
  | "color"
  | "imu"
  | "odometry"
  | "otos"
  | "camera";

export interface Sensor {
  id: string;
  /** Name in the robot configuration. */
  device: string;
  kind: SensorKind;
  /** Mechanism it watches (absolute encoder, limit switch). */
  mechanism: string;
  /** Encoder turns per mechanism turn. */
  ratio: number;
  flip: boolean;
  /** Absolute encoder: its reading at mechanism position 0, in turns (0 to 1). Limit switch: position it trips at, +/- `within`. */
  zero: number;
  within: number;
  /** Beam break / color: how far along the ball path it looks (in). */
  along: number;
  /** Digital sensors: reads false when it sees something (REV touch sensors and most beam breaks do). */
  activeLow: boolean;
  /** Where it is mounted, and which way it looks (deg from straight ahead; pitch + looks up). */
  x: number;
  y: number;
  z: number;
  yawDeg: number;
  pitchDeg: number;
  /** IMU inside a Control Hub: which way the logo and the USB port face. */
  logo: string;
  usb: string;
  /** Odometry computers: the forward pod's distance left of the pose point, the sideways pod's distance ahead of it. */
  podLeft: number;
  podAhead: number;
  /** The pods: an id from ODOMETRY_PODS or "custom", their wheels (mm) and counts per turn, and what that comes to. */
  podModel: string;
  wheelMm: number;
  countsPerTurn: number;
  ticksPerInch: number;
  xPort: number;
  yPort: number;
  xFlip: boolean;
  yFlip: boolean;
  /** Its gyro reads this many degrees for each real degree. */
  gyroScale: number;
  /** Absolute encoder: volts at a full turn. */
  fullVolts: number;
  /** How much its reading jitters, one standard deviation (absolute encoder V, distance mm, IMU deg). */
  noise: number;
}

/** What is wired to an encoder port, when it isn't that port's own motor. */
export interface EncoderWire {
  /** The motor whose port it is plugged into. */
  port: string;
  /** "" = nothing. "motor:<name>" = another motor's built-in encoder. "mech:<id>" = an encoder on a mechanism. */
  source: string;
  /** Encoders on a mechanism: an id from ENCODERS, "custom", or "" (not chosen yet). */
  model: string;
  ticksPerRev: number;
  /** Encoder turns per mechanism turn. */
  ratio: number;
  flip: boolean;
}

export interface BallPath {
  enabled: boolean;
  /** Balls loaded before the match. */
  preload: number;
  /** Pickup zone on the floor (in, ahead of the pose point) and the roller that pulls balls in. */
  intakeFrom: number;
  intakeTo: number;
  intakeWidth: number;
  intakeRoller: string;
  /** The way balls take through the robot, from the intake to the shooter: x forward, z up. */
  points: [number, number][];
  /** Rollers along it: from / to are inches along the path. Balls move at `grip` x the roller's surface speed. */
  rollers: { mechanism: string; from: number; to: number; grip: number }[];
  /** Things that block it: open while the mechanism is between the two positions. */
  gates: { mechanism: string; at: number; openFrom: number; openTo: number }[];
  /** An arm that reaches under a FLOWER: works while the mechanism is at or below `downBelow`. */
  flower: { mechanism: string; tipAhead: number; downBelow: number; secondsPerBall: number };
  shooter: {
    flywheel: string;
    turret: string;
    hood: string;
    /** Flywheel axle, ahead of the turret's axis (or of the pose point without a turret), and height. */
    axleAhead: number;
    axleHeight: number;
    /** Launch angle above level with the hood at 0. The hood's positive direction lowers it. */
    launchDeg: number;
    /** The ball passes in front of (below) the wheel or over it: decides its spin. */
    passes: "front" | "over";
    /** Exit speed as a share of a perfect grip (half of the wheel's surface speed). */
    efficiency: number;
    turretX: number;
  };
}

export interface DevicePort {
  name: string;
  /** Tag in the robot configuration file, e.g. goBILDA5202SeriesMotor, Servo, OctoQuadFTC. */
  tag: string;
  /** Hub address (-1: not on a hub, such as a Limelight or a webcam). */
  hub: number;
  port: number;
  /** I2C bus. */
  bus: number;
  /** Motors and servos: an id from MOTORS or SERVOS, "custom" (see `spec`) or "" (not chosen yet). Others: free text. */
  model: string;
  /** Extra attributes kept from the configuration file. */
  extra: Record<string, string>;
  /** The numbers of a "custom" motor or servo. */
  spec: MotorSpec | ServoSpec | null;
}

export interface RobotSetup {
  hubs: { name: string; address: number }[];
  devices: DevicePort[];
  body: {
    lengthIn: number;
    widthIn: number;
    /** How far the frame's middle sits ahead of the pose point. */
    aheadIn: number;
    massLb: number;
    /** Center of mass. */
    comAheadIn: number;
    comHeightIn: number;
  };
  battery: { volts: number; ohms: number; ampHours: number };
  servoVolts: number;
  mechanisms: Mechanism[];
  encoders: EncoderWire[];
  sensors: Sensor[];
  balls: BallPath;
}

// ------------------------------------------------------------------------------------------------ Device tags

/** The motor a tag means. "" = the configuration file doesn't say which gearbox, so the user has to. */
const MOTOR_TAGS: Record<string, string> = {
  goBILDA5202SeriesMotor: "",
  goBILDA5201SeriesMotor: "",
  RevRobotics20HDHexMotor: "rev-hd-20",
  RevRobotics40HDHexMotor: "rev-hd-40",
  RevRoboticsUltraplanetaryHDHexMotor: "",
  RevRoboticsCoreHexMotor: "rev-core-hex",
  NeveRest20Gearmotor: "neverest-20",
  NeveRest40Gearmotor: "neverest-40",
  NeveRest60Gearmotor: "neverest-60",
  Motor: ""
};

export type DeviceClass = "motor" | "servo" | "analog" | "digital" | "i2c" | "other";

/** Tags offered when adding a device, by class. */
export const DEVICE_TAGS: { tag: string; label: string; cls: DeviceClass }[] = [
  { tag: "goBILDA5202SeriesMotor", label: "goBILDA motor", cls: "motor" },
  { tag: "RevRobotics20HDHexMotor", label: "REV HD Hex 20:1", cls: "motor" },
  { tag: "RevRobotics40HDHexMotor", label: "REV HD Hex 40:1", cls: "motor" },
  { tag: "RevRoboticsUltraplanetaryHDHexMotor", label: "REV UltraPlanetary HD Hex", cls: "motor" },
  { tag: "RevRoboticsCoreHexMotor", label: "REV Core Hex", cls: "motor" },
  { tag: "NeveRest20Gearmotor", label: "NeveRest 20", cls: "motor" },
  { tag: "NeveRest40Gearmotor", label: "NeveRest 40", cls: "motor" },
  { tag: "NeveRest60Gearmotor", label: "NeveRest 60", cls: "motor" },
  { tag: "Motor", label: "Unspecified motor", cls: "motor" },
  { tag: "Servo", label: "Servo", cls: "servo" },
  { tag: "ServoFullRange", label: "Servo (full range)", cls: "servo" },
  { tag: "ContinuousRotationServo", label: "Continuous rotation servo", cls: "servo" },
  { tag: "AnalogInput", label: "Analog input", cls: "analog" },
  { tag: "DigitalDevice", label: "Digital device", cls: "digital" },
  { tag: "RevTouchSensor", label: "REV touch sensor", cls: "digital" },
  { tag: "ControlHubImuBHI260AP", label: "Control Hub IMU (BHI260)", cls: "i2c" },
  { tag: "LynxEmbeddedIMU", label: "Control / Expansion Hub IMU (BNO055)", cls: "i2c" },
  { tag: "goBILDAPinpoint", label: "goBILDA Pinpoint", cls: "i2c" },
  { tag: "OctoQuadFTC", label: "OctoQuad", cls: "i2c" },
  { tag: "SparkFunOTOS", label: "SparkFun OTOS", cls: "i2c" },
  { tag: "RevColorSensorV3", label: "REV Color Sensor V3", cls: "i2c" },
  { tag: "REV_VL53L0X_RANGE_SENSOR", label: "REV 2m distance sensor", cls: "i2c" }
];

export function deviceClass(tag: string): DeviceClass {
  if (tag in MOTOR_TAGS || /motor$/i.test(tag)) return "motor";
  return DEVICE_TAGS.find((d) => d.tag === tag)?.cls ?? "other";
}

/** The sensor kind that answers for a device, if it needs one set up. */
export function sensorKindFor(tag: string): SensorKind | null {
  if (tag === "AnalogInput") return "absoluteEncoder";
  if (tag === "DigitalDevice" || tag === "RevTouchSensor") return "limit";
  if (/imu/i.test(tag)) return "imu";
  if (tag === "goBILDAPinpoint" || tag === "OctoQuadFTC") return "odometry";
  if (tag === "SparkFunOTOS") return "otos";
  if (tag === "RevColorSensorV3") return "color";
  if (tag === "REV_VL53L0X_RANGE_SENSOR") return "distance";
  if (tag === "EthernetDevice") return "camera";
  return null;
}

/** What a motor really is (null: not chosen yet, so it can't turn). */
export function motorSpec(device: DevicePort): MotorSpec | null {
  return MOTORS.find((m) => m.id === device.model) ?? (device.spec as MotorSpec | null);
}

/** What a servo really is (null: not chosen yet, so it can't turn). */
export function servoSpec(device: DevicePort): ServoSpec | null {
  return SERVOS.find((s) => s.id === device.model) ?? (device.spec as ServoSpec | null);
}

export function podTicksPerInch(wheelMm: number, countsPerTurn: number): number {
  return (countsPerTurn * 25.4) / (Math.PI * wheelMm);
}

// ------------------------------------------------------------------------------------------------ Making parts

let counter = 0;
export function newId(prefix: string): string {
  return prefix + "-" + Date.now().toString(36) + (counter++).toString(36);
}

export function makeDevice(more: Partial<DevicePort>): DevicePort {
  return { name: "", tag: "", hub: -1, port: 0, bus: 0, model: "", extra: {}, spec: null, ...more };
}

export function makeEncoderWire(more: Partial<EncoderWire>): EncoderWire {
  return { port: "", source: "", model: "", ticksPerRev: 0, ratio: 1, flip: false, ...more };
}

export function makeDrive(device = "", flip = false, ratio = 1): MechanismDrive {
  return { device, ratio, flip, atUs: 1500, atPos: 0 };
}

const KIND_DEFAULTS: Record<MechanismKind, Partial<Mechanism>> = {
  wheel: { inertiaKgCm2: 3, frictionNm: 0.05, diameterIn: 4.094, wheelType: "mecanum", wheels: [{ x: 4.5, y: 6 }] },
  flywheel: { inertiaKgCm2: 2, frictionNm: 0.01, diameterIn: 2.83 },
  roller: { inertiaKgCm2: 0.5, frictionNm: 0.05, diameterIn: 2 },
  turret: { inertiaKgCm2: 150, frictionNm: 0.05, min: -170, max: 170 },
  hood: { inertiaKgCm2: 5, frictionNm: 0.02, min: 0, max: 30 },
  arm: { inertiaKgCm2: 200, frictionNm: 0.05, min: 0, max: 120, loadLb: 1, loadArmIn: 6 },
  gate: { inertiaKgCm2: 0.3, frictionNm: 0.01, min: -90, max: 90 },
  slide: { frictionNm: 0.05, min: 0, max: 24, diameterIn: 1.5, loadLb: 2, loadAngleDeg: 90 },
  other: { inertiaKgCm2: 10, frictionNm: 0.02 }
};

export function makeMechanism(kind: MechanismKind, name: string, more: Partial<Mechanism> = {}): Mechanism {
  const axis = kind === "turret" ? "z" : "y";
  return {
    id: newId(kind),
    name,
    kind,
    drives: [makeDrive()],
    inertiaKgCm2: 10,
    frictionNm: 0.02,
    min: null,
    max: null,
    start: 0,
    loadLb: 0,
    loadArmIn: 0,
    loadAngleDeg: 0,
    diameterIn: 4,
    wheelType: "mecanum",
    wheels: [],
    grip: 0.95,
    steeredBy: "",
    ...KIND_DEFAULTS[kind],
    ...more,
    cad: { part: -1, pivot: [0, 0, 0], axis, reverse: kind === "arm", restDeg: 0, on: "", ...more.cad }
  };
}

const SENSOR_NOISE: Partial<Record<SensorKind, number>> = {
  absoluteEncoder: EMULATOR.analogNoiseVolts,
  distance: EMULATOR.distanceNoiseMm,
  imu: EMULATOR.imuNoiseDeg
};

export function makeSensor(kind: SensorKind, device: string, more: Partial<Sensor> = {}): Sensor {
  const sensor: Sensor = {
    id: newId(kind),
    device,
    kind,
    mechanism: "",
    ratio: 1,
    flip: false,
    zero: 0,
    within: 3,
    along: 0,
    activeLow: true,
    x: 0,
    y: 0,
    z: 6,
    yawDeg: 0,
    pitchDeg: 0,
    logo: "UP",
    usb: "FORWARD",
    podLeft: 0,
    podAhead: 0,
    podModel: "gobilda-4bar",
    wheelMm: 32,
    countsPerTurn: 2000,
    ticksPerInch: podTicksPerInch(32, 2000),
    xPort: 0,
    yPort: 1,
    xFlip: false,
    yFlip: false,
    gyroScale: 1,
    fullVolts: 3.3,
    noise: SENSOR_NOISE[kind] ?? 0,
    ...more
  };
  if (more.ticksPerInch !== undefined && more.countsPerTurn === undefined) {
    // Saved before pods had a wheel and an encoder of their own
    const pod = ODOMETRY_PODS.find(
      (p) => Math.abs(podTicksPerInch(p.wheelMm, p.countsPerTurn) - sensor.ticksPerInch) < 0.05
    );
    sensor.podModel = pod?.id ?? "custom";
    sensor.wheelMm = pod?.wheelMm ?? 32;
    sensor.countsPerTurn = pod?.countsPerTurn ?? (sensor.ticksPerInch * Math.PI * 32) / 25.4;
  }
  return sensor;
}

/** An empty robot: a frame and a battery, nothing plugged in. */
export function emptySetup(): RobotSetup {
  return {
    hubs: [{ name: "Control Hub", address: 173 }],
    devices: [],
    body: {
      lengthIn: DRIVETRAIN.lengthIn,
      widthIn: DRIVETRAIN.widthIn,
      aheadIn: DRIVETRAIN.frameCenterAheadIn,
      massLb: 28,
      comAheadIn: 0,
      comHeightIn: 5
    },
    battery: { volts: 13, ohms: 0.08, ampHours: 3 },
    servoVolts: 5,
    mechanisms: [],
    encoders: [],
    sensors: [],
    balls: {
      enabled: false,
      preload: 0,
      intakeFrom: 7,
      intakeTo: 10,
      intakeWidth: 12,
      intakeRoller: "",
      points: [
        [7, 1.5],
        [0, 6]
      ],
      rollers: [],
      gates: [],
      flower: { mechanism: "", tipAhead: 14, downBelow: 5, secondsPerBall: 0.3 },
      shooter: {
        flywheel: "",
        turret: "",
        hood: "",
        axleAhead: 0,
        axleHeight: 10,
        launchDeg: 60,
        passes: "over",
        efficiency: 0.8,
        turretX: 0
      }
    }
  };
}

/** Fills in anything a saved setup is missing. */
export function mergeSetup(saved: any): RobotSetup {
  const base = emptySetup();
  if (typeof saved !== "object" || saved === null) return base;
  const list = (v: any) => (Array.isArray(v) ? v.filter((x) => typeof x === "object" && x !== null) : []);
  const balls = saved.balls ?? {};
  return {
    hubs: list(saved.hubs).length > 0 ? saved.hubs : base.hubs,
    devices: list(saved.devices).map((d) => {
      const device = makeDevice(d);
      // Saved when all custom motors shared one set of numbers
      if (device.model === "custom" && device.spec === null) {
        device.spec = (deviceClass(device.tag) === "motor" ? saved.customMotor : saved.customServo) ?? null;
      }
      return device;
    }),
    body: { ...base.body, ...saved.body },
    battery: { ...base.battery, ...saved.battery },
    servoVolts: Number(saved.servoVolts) || base.servoVolts,
    mechanisms: list(saved.mechanisms).map((m) => makeMechanism(m.kind in MECHANISM_KINDS ? m.kind : "other", "", m)),
    encoders: list(saved.encoders).map((e) => makeEncoderWire({ model: "custom", ...e })),
    sensors: list(saved.sensors).map((s) => makeSensor(s.kind, s.device, s)),
    balls: {
      ...base.balls,
      ...balls,
      points: Array.isArray(balls.points) && balls.points.length >= 2 ? balls.points : base.balls.points,
      rollers: list(balls.rollers),
      gates: list(balls.gates),
      flower: { ...base.balls.flower, ...balls.flower },
      shooter: { ...base.balls.shooter, ...balls.shooter }
    }
  };
}

// ------------------------------------------------------------------------------------------------ Configuration file

function unescapeXml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Reads a Robot Controller configuration (res/xml/*.xml). Keeps the motor and servo choices of devices already in `old`. */
export function readRobotConfig(xml: string, old: RobotSetup | null = null): Pick<RobotSetup, "hubs" | "devices"> {
  const hubs: RobotSetup["hubs"] = [];
  const devices: DevicePort[] = [];
  let hub = -1;
  const text = xml.replace(/<!--[\s\S]*?-->/g, "");
  for (const match of text.matchAll(/<(\/?)([A-Za-z_][\w.]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g)) {
    const [, close, tag, attributes] = match;
    if (tag === "Robot" || tag === "LynxUsbDevice") continue;
    if (tag === "LynxModule") {
      hub = -1;
    }
    if (close !== "") continue;
    const a: Record<string, string> = {};
    for (const m of attributes.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
      a[m[1]] = unescapeXml(m[2] ?? m[3]);
    if (tag === "LynxModule") {
      hub = Number(a.port);
      hubs.push({ name: a.name ?? "Hub " + hub, address: hub });
      continue;
    }
    const { name, port, bus, ...extra } = a;
    if (name === undefined || name === "NO$DEVICE$ATTACHED") continue;
    const before = old?.devices.find((d) => d.name === name && d.tag === tag);
    devices.push(
      makeDevice({
        name,
        tag,
        hub,
        port: Number(port ?? 0),
        bus: Number(bus ?? 0),
        model: before?.model ?? MOTOR_TAGS[tag] ?? "",
        extra,
        spec: before?.spec ?? null
      })
    );
  }
  // The hub with the built-in address (or the first) talks to the others: it goes first, as on the robot
  hubs.sort((x, y) => Number(y.address === 173) - Number(x.address === 173));
  return { hubs, devices };
}

/** The configuration file for this setup, in the Robot Controller app's own format. */
export function writeRobotConfig(setup: RobotSetup): string {
  const line = (d: DevicePort, indent: string) => {
    const a: Record<string, string> = { name: d.name, ...d.extra };
    if (d.hub >= 0) a.port = d.port.toString();
    if (d.hub >= 0 && deviceClass(d.tag) === "i2c") a.bus = d.bus.toString();
    if (d.hub >= 0 && sensorKindFor(d.tag) !== null && deviceClass(d.tag) === "other") a.bus = d.bus.toString();
    if (d.tag === "EthernetDevice") a.port = d.port.toString();
    return (
      indent +
      "<" +
      d.tag +
      Object.entries(a)
        .map(([k, v]) => " " + k + '="' + escapeXml(v) + '"')
        .join("") +
      " />\n"
    );
  };
  const parent = setup.hubs[0]?.address ?? 173;
  let out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Robot type="FirstInspires-FTC">\n';
  for (const d of setup.devices) if (d.hub < 0) out += line(d, "  ");
  out += '  <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="' + parent + '">\n';
  for (const h of setup.hubs) {
    out += '    <LynxModule name="' + escapeXml(h.name) + '" port="' + h.address + '">\n';
    for (const d of setup.devices) if (d.hub === h.address) out += line(d, "      ");
    out += "    </LynxModule>\n";
  }
  return out + "  </LynxUsbDevice>\n</Robot>\n";
}

// ------------------------------------------------------------------------------------------------ Checks

/** Things still missing before the robot can work, in plain words (shown in the Hardware panel). */
export function setupProblems(setup: RobotSetup): string[] {
  const out: string[] = [];
  const byName = new Map(setup.devices.map((d) => [d.name, d]));
  if (setup.devices.length === 0) out.push("No devices yet. Import your robot configuration or add devices.");
  for (const [cls, what, spec] of [
    ["motor", "motor", motorSpec],
    ["servo", "servo", servoSpec]
  ] as const) {
    const unknown = setup.devices.filter((d) => deviceClass(d.tag) === cls && spec(d) === null).map((d) => d.name);
    if (unknown.length > 0)
      out.push(
        "Say which " + what + " these are, under Ports (they won't turn until you do): " + unknown.join(", ") + "."
      );
  }
  for (const wire of setup.encoders) {
    if (wire.source.startsWith("mech:") && !(wire.ticksPerRev > 0))
      out.push(
        'Say which encoder is plugged into "' + wire.port + "\"'s port, under Encoders (it reads 0 until you do)."
      );
  }
  const used = new Map<string, string>();
  for (const m of setup.mechanisms) {
    if (m.drives.length === 0 || m.drives.every((d) => d.device === "")) {
      out.push('"' + m.name + '" has no motor or servo turning it.');
    }
    for (const d of m.drives) {
      if (d.device === "") continue;
      const device = byName.get(d.device);
      if (device === undefined)
        out.push('"' + m.name + '" uses "' + d.device + "\", which isn't in the configuration.");
      const other = used.get(d.device);
      if (other !== undefined) out.push('"' + d.device + '" turns both "' + other + '" and "' + m.name + '".');
      used.set(d.device, m.name);
      if (!(d.ratio > 0)) out.push('"' + m.name + '": the gear ratio must be more than 0.');
    }
    if (m.kind === "wheel" && m.wheels.length === 0) out.push('"' + m.name + '" has no wheel position.');
  }
  for (const d of setup.devices) {
    const cls = deviceClass(d.tag);
    if ((cls === "motor" || cls === "servo") && !used.has(d.name)) {
      out.push('"' + d.name + "\" isn't connected to a mechanism: it will spin without moving anything.");
    }
    const kind = sensorKindFor(d.tag);
    if (kind !== null && !setup.sensors.some((s) => s.device === d.name)) {
      out.push('"' + d.name + "\" isn't set up under Sensors: it will read nothing.");
    }
  }
  const taken = new Map<string, string>();
  for (const d of setup.devices) {
    if (d.hub < 0) continue;
    const cls = deviceClass(d.tag);
    const slot = [d.hub, cls, cls === "i2c" ? d.bus + "/" + d.tag : d.port].join(":");
    const other = taken.get(slot);
    if (other !== undefined) out.push('"' + other + '" and "' + d.name + '" are on the same port.');
    taken.set(slot, d.name);
  }
  if (setup.balls.enabled && setup.balls.shooter.flywheel === "")
    out.push("Ball path: no flywheel chosen, so nothing can shoot.");
  if (setup.mechanisms.filter((m) => m.kind === "wheel").length === 0)
    out.push("No drive wheels: the robot can't move.");
  return out;
}

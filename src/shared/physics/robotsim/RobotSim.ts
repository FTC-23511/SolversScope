// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The robot and the field, for the Drive Sim. It takes what the robot code's hubs put out (motor power, servo pulses) and
 * works out everything after that: current and torque from each motor's own curve at the battery's voltage of the moment,
 * gears, inertia, friction, gravity and hard stops, wheels gripping or slipping on the tiles, balls going through the robot
 * and off a real flywheel, and what every sensor then reads. It knows nothing about what the code is trying to do.
 *
 * Pure (no DOM, no Node): runs in the simulator process and in the tests. SI units inside; field frame as in TeleopWorld.
 */

import {
  Alliance,
  BIOBUZZ,
  HiveCell,
  cellMouth,
  hiveSolids,
  simToLogHeading,
  simToLogTranslation
} from "../GamePresets";
import { HubVelocityLoop } from "../mechanism/HubVelocityLoop";
import { BallState, DEFAULT_ENVIRONMENT, FTC_FIELD, PhysicsEngine, Vector3, mouthCrossing } from "../PhysicsEngine";
import { POLLEN_RADIUS, PhysicsRobot, RobotBox } from "../PiecePhysics";
import { EMULATOR, IN } from "../RobotConstants";
import { applyGamePreset, buildGamePiece, defaultShotLabConfig } from "../ShotLab";
import {
  FLOWER_FOOT_ALONG_IN,
  FLOWER_FOOT_DEEP_IN,
  FLOWER_FROM_WALL_IN,
  FLOWER_SITES,
  TeleopWorld
} from "../TeleopWorld";
import { Random } from "../vector";
import { MotorSpec, ROTOR_INERTIA, ServoSpec } from "./MotorCatalog";
import { DevicePort, Mechanism, RobotSetup, Sensor, deviceClass, motorSpec, servoSpec } from "./RobotSetup";

const DEG = Math.PI / 180;
const G = 9.80665;
/** Motors, gears and tires step this often (s). */
const STEP = 0.00025;
const POLLEN_DIAMETER_IN = (POLLEN_RADIUS * 2) / IN;

/** One hub's outputs as the emulated hub reports them (see simRuntime HubEmulator.sendOutputs). */
export interface HubOutput {
  m: number[][];
  s: number[];
  o: number;
  ov: number;
}

/** What the emulated hubs and chips read (sent to the robot code's process). */
export interface SensorFrame {
  t: "s";
  e: number[][];
  v: number[][];
  hv: number[][];
  c: number[][];
  a: number[][];
  d: number[];
  oc: number[];
  hc: number[];
  vb: number;
  dev: Record<string, number[]>;
}

type Quaternion = [number, number, number, number];

/** What the tab shows and logs, positions already in the FTC log frame. */
export interface RobotSimView {
  t: number;
  pose: [number, number, number];
  /** Robot-frame speeds: forward, left (m/s), turn (deg/s). */
  speed: [number, number, number];
  volts: number;
  amps: number;
  /** By mechanism id: position (deg or in) and speed (deg/s or in/s; RPM for anything that keeps turning). */
  mech: Record<string, [number, number]>;
  /** By device name: power (-1 to 1), current (A), shaft speed (RPM). */
  motors: Record<string, [number, number, number]>;
  /** By device name: pulse (us, -1 = off). */
  servos: Record<string, number>;
  parts: { part: number; translation: Vector3; quaternion: Quaternion }[];
  pollen: Vector3[];
  held: Vector3[];
  nectarRed: Vector3[];
  nectarBlue: Vector3[];
  hives: { translation: Vector3; quaternion: Quaternion }[];
  lastShot: Vector3[];
  tips: [number, number];
  fired: number;
  scored: number;
  lost: number;
  exitSpeed: number;
  touching: boolean;
  slipping: boolean;
  brownout: boolean;
}

interface Joint {
  m: Mechanism | null;
  /** Position (rad or m) and speed. */
  q: number;
  w: number;
  inertia: number;
  friction: number;
  min: number;
  max: number;
  /** Radians (or metres) per unit the setup uses (deg or in). */
  unit: number;
  actuators: (Motor | ServoMotor)[];
  wheels: { x: number; y: number; load: number }[];
  steer: Joint | null;
  radius: number;
  /** Torque a ball or the ground puts on it this step, and how that torque falls as it speeds up. */
  loadTorque: number;
  loadSlope: number;
}

interface Motor {
  type: "motor";
  device: DevicePort;
  spec: MotorSpec;
  hub: number;
  port: number;
  joint: Joint;
  /** Shaft radians in the hub's own positive sense, per joint radian (or metre). */
  k: number;
  ohms: number;
  kt: number;
  ke: number;
  loop: HubVelocityLoop;
  duty: number;
  open: boolean;
  amps: number;
  jog: number | null;
}

interface ServoMotor {
  type: "servo";
  device: DevicePort;
  spec: ServoSpec;
  hub: number;
  port: number;
  joint: Joint;
  k: number;
  continuous: boolean;
  atUs: number;
  at: number;
  pulse: number;
  amps: number;
  jog: number | null;
}

interface PathBall {
  /** Inches along the path. */
  s: number;
}

interface Flight {
  state: BallState;
}

const MOTOR_OFF = [0, 0, 0, 0, 0, 0, 9200, 0, 655360, 196608, 0, 0, 655360, 3277, 0, 0];

export class RobotSim {
  readonly world = new TeleopWorld();
  time = 0;
  x: number;
  y: number;
  heading: number;
  /** Velocity of the center of mass (field frame). */
  private vx = 0;
  private vy = 0;
  omega = 0;

  private joints: Joint[] = [];
  private byId = new Map<string, Joint>();
  private motors: Motor[] = [];
  private servos: ServoMotor[] = [];
  private mass: number;
  private turnInertia: number;
  private com: { x: number; y: number; z: number };
  private accel = { x: 0, y: 0 };
  private outputs: HubOutput[] = [];

  private volts: number;
  private amps = 0;
  private usedAmpHours = 0;
  private brownout = false;
  /** Raw encoder counts, [hub][port], and the last 50 ms of them for the hub's speed reading. */
  private history: number[][][] = [];
  private hubSpeed: number[][];
  private pods = new Map<string, [number, number, number]>();

  path: PathBall[] = [];
  private pathLength = 0;
  private nextFlower = 0;
  /** A ball on its way up the FLOWER arm: when it gets to the intake. */
  private onArm: { at: number; from: Vector3 }[] = [];
  private flights: Flight[] = [];
  private engine: PhysicsEngine;
  private flightAngles = { red: NaN, blue: NaN };
  private lastShot: Vector3[] = [];
  private shotTrailOpen = false;
  private fired = 0;
  private scored = 0;
  private lost = 0;
  private exitSpeed = 0;
  private touching = false;
  private slipping = false;
  private rng: Random;
  private nextMs = 0;
  private nextLoop = 0;
  private nextWorld = 0;
  private nextTrail = 0;

  constructor(
    readonly setup: RobotSetup,
    start: { x: number; y: number; headingDeg: number },
    seed = 1
  ) {
    this.x = start.x;
    this.y = start.y;
    this.heading = start.headingDeg * DEG;
    this.rng = new Random(seed);
    const body = setup.body;
    this.mass = Math.max(1, body.massLb) * 0.45359237;
    // A frame's weight sits toward its outside (motors, plates), but not all of it: close to an even slab
    this.turnInertia = (this.mass * ((body.lengthIn * IN) ** 2 + (body.widthIn * IN) ** 2)) / 12;
    this.com = { x: body.comAheadIn * IN, y: 0, z: body.comHeightIn * IN };
    this.volts = setup.battery.volts;
    this.hubSpeed = setup.hubs.map(() => [0, 0, 0, 0]);

    for (const m of setup.mechanisms) this.addJoint(m);
    for (const j of this.joints) j.steer = this.byId.get(j.m?.steeredBy ?? "") ?? null;
    // A motor nobody connected still spins its own shaft
    for (const d of setup.devices) {
      const cls = deviceClass(d.tag);
      const free = !this.motors.some((m) => m.device === d) && !this.servos.some((s) => s.device === d);
      if ((cls === "motor" || cls === "servo") && free) this.connect(this.makeJoint(null), d, 1, 1500, 0);
    }
    for (const j of this.joints) this.finishJoint(j);

    const config = defaultShotLabConfig();
    applyGamePreset(config);
    this.engine = new PhysicsEngine(buildGamePiece(config), DEFAULT_ENVIRONMENT, FTC_FIELD);
    const points = setup.balls.points;
    for (let i = 1; i < points.length; i++) {
      this.pathLength += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    }
    this.world.held = 0;
    this.loadBalls();
  }

  // -------------------------------------------------------------------------------------------- Building

  private makeJoint(m: Mechanism | null): Joint {
    const slide = m?.kind === "slide";
    const unit = slide ? IN : DEG;
    const j: Joint = {
      m,
      q: (m?.start ?? 0) * unit,
      w: 0,
      inertia: m === null ? 0 : slide ? m.loadLb * 0.45359237 : m.inertiaKgCm2 * 1e-4,
      friction: m === null ? 0 : slide ? m.frictionNm / Math.max(0.005, (m.diameterIn * IN) / 2) : m.frictionNm,
      min: m?.min === null || m === null ? -Infinity : m.min * unit,
      max: m?.max === null || m === null ? Infinity : m.max * unit,
      unit,
      actuators: [],
      wheels: m?.kind === "wheel" ? m.wheels.map((w) => ({ x: w.x * IN, y: w.y * IN, load: 0 })) : [],
      steer: null,
      radius: ((m?.diameterIn ?? 0) * IN) / 2,
      loadTorque: 0,
      loadSlope: 0
    };
    if (m !== null && !slide) j.inertia += m.loadLb * 0.45359237 * (m.loadArmIn * IN) ** 2;
    this.joints.push(j);
    return j;
  }

  private addJoint(m: Mechanism) {
    const joint = this.makeJoint(m);
    this.byId.set(m.id, joint);
    for (const drive of m.drives) {
      const device = this.setup.devices.find((d) => d.name === drive.device);
      if (device === undefined || !(drive.ratio > 0)) continue;
      this.connect(joint, device, (drive.flip ? -1 : 1) * drive.ratio, drive.atUs, drive.atPos * joint.unit);
    }
  }

  private connect(joint: Joint, device: DevicePort, ratio: number, atUs: number, at: number) {
    const hub = this.setup.hubs.findIndex((h) => h.address === device.hub);
    const perUnit = joint.m?.kind === "slide" ? ratio / Math.max(0.005, joint.radius) : ratio;
    if (deviceClass(device.tag) === "motor") {
      const spec = motorSpec(device);
      if (spec === null) return;
      const free = (spec.freeRpm * 2 * Math.PI) / 60;
      const ohms = 12 / spec.stallAmps;
      const motor: Motor = {
        type: "motor",
        device,
        spec,
        hub,
        port: device.port,
        joint,
        k: perUnit * (spec.ccw ? 1 : -1),
        ohms,
        kt: spec.stallNm / (spec.stallAmps - spec.freeAmps),
        ke: (12 - spec.freeAmps * ohms) / free,
        loop: new HubVelocityLoop(),
        duty: 0,
        open: true,
        amps: 0,
        jog: null
      };
      this.motors.push(motor);
      joint.actuators.push(motor);
    } else if (deviceClass(device.tag) === "servo") {
      const spec = servoSpec(device);
      if (spec === null) return;
      const servo: ServoMotor = {
        type: "servo",
        device,
        spec,
        hub,
        port: device.port,
        joint,
        k: perUnit,
        continuous: device.tag === "ContinuousRotationServo",
        atUs,
        at,
        pulse: -1,
        amps: 0,
        jog: null
      };
      this.servos.push(servo);
      joint.actuators.push(servo);
    }
  }

  private finishJoint(j: Joint) {
    for (const a of j.actuators) {
      if (a.type === "motor") {
        j.inertia += ROTOR_INERTIA * (a.spec.gearing * a.k) ** 2;
        j.friction += Math.abs(a.k) * a.kt * a.spec.freeAmps;
      } else {
        // A servo's own gear train: it gets to speed in a few milliseconds
        j.inertia += ((0.006 * a.spec.stallNm) / (a.spec.degPerSec * DEG)) * a.k ** 2;
        j.friction += Math.abs(a.k) * a.spec.stallNm * 0.03;
      }
    }
    j.inertia = Math.max(j.inertia, 1e-7);
  }

  // -------------------------------------------------------------------------------------------- Control

  /** What the hubs are putting out. Null: the robot code isn't running, everything is off. */
  setOutputs(outputs: HubOutput[] | null) {
    this.outputs = outputs ?? [];
  }

  /** Hardware panel's test buttons: runs one motor (power) or servo (pulse) without any robot code. Null = stop. */
  jog(device: string, value: number | null) {
    for (const a of [...this.motors, ...this.servos]) if (a.device.name === device) a.jog = value;
  }

  placeRobot(start: { x: number; y: number; headingDeg: number }) {
    this.x = start.x;
    this.y = start.y;
    this.heading = start.headingDeg * DEG;
    this.vx = this.vy = this.omega = 0;
  }

  /** Restocks the field and puts the preloads back in the robot. */
  newMatch() {
    this.world.reset();
    this.world.held = 0;
    this.flights = [];
    this.lastShot = [];
    this.onArm = [];
    this.fired = this.scored = this.lost = 0;
    this.usedAmpHours = 0;
    this.loadBalls();
  }

  private loadBalls() {
    const balls = this.setup.balls;
    this.path = [];
    if (!balls.enabled) return;
    // Preloads sit against the first closed gate, or the shooter
    let s = this.pathLength;
    for (const gate of balls.gates) {
      if (!this.gateOpen(gate)) s = Math.min(s, gate.at - POLLEN_DIAMETER_IN / 2);
    }
    for (let i = 0; i < balls.preload && s >= 0; i++, s -= POLLEN_DIAMETER_IN) this.path.push({ s });
  }

  private gateOpen(gate: RobotSetup["balls"]["gates"][number]): boolean {
    const j = this.byId.get(gate.mechanism);
    if (j === undefined) return true;
    const at = j.q / j.unit;
    return at >= Math.min(gate.openFrom, gate.openTo) && at <= Math.max(gate.openFrom, gate.openTo);
  }

  // -------------------------------------------------------------------------------------------- Stepping

  advance(seconds: number) {
    const steps = Math.round(seconds / STEP);
    for (let i = 0; i < steps; i++) {
      this.time += STEP;
      if (this.time >= this.nextLoop) {
        this.nextLoop += 0.01;
        this.hubLoop();
      }
      if (this.time >= this.nextMs) {
        this.nextMs += 0.001;
        this.shareWeight();
        this.moveBalls(0.001);
        this.fly(0.001);
      }
      this.stepElectrics();
      this.stepDrive();
      this.stepJoints();
      if (this.time >= this.nextWorld) {
        this.nextWorld += 0.005;
        this.stepWorld(0.005);
      }
    }
  }

  private output(hub: number, port: number): number[] {
    return this.outputs[hub]?.m[port] ?? MOTOR_OFF;
  }

  /** The hub firmware's 100 Hz work: speed readings, and the PIDF loop of RUN_USING_ENCODER / RUN_TO_POSITION motors. */
  private hubLoop() {
    const counts = this.counts();
    this.history.push(counts);
    if (this.history.length > 6) this.history.shift();
    const old = this.history[0];
    const span = (this.history.length - 1) * 0.01;
    this.hubSpeed = counts.map((ports, h) =>
      ports.map((c, p) => (span > 0 ? Math.round((Math.floor(c) - Math.floor(old[h][p])) / span) : 0))
    );
    for (const motor of this.motors) {
      if (motor.hub < 0) continue;
      const o = this.output(motor.hub, motor.port);
      if (o[0] === 0) {
        motor.loop.reset();
        continue;
      }
      const f = 1 / 65536;
      motor.loop.velocityPidf = { p: o[8] * f, i: o[9] * f, d: o[10] * f, f: o[11] * f };
      motor.loop.positionPidf = { p: o[12] * f, i: 0, d: 0, f: 0 };
      const measured = this.hubSpeed[motor.hub][motor.port];
      let target = o[4];
      if (o[0] === 2) {
        target = motor.loop.positionLoopVelocityTarget(o[5], Math.floor(counts[motor.hub][motor.port]), Math.abs(o[4]));
      }
      motor.duty = motor.loop.velocityLoopPower(target, measured, 0.01);
    }
  }

  private stepElectrics() {
    let amps = EMULATOR.hubAmps * Math.max(1, this.setup.hubs.length);
    const volts = this.volts;
    for (const m of this.motors) {
      const o = m.hub < 0 ? MOTOR_OFF : this.output(m.hub, m.port);
      if (m.jog !== null) {
        m.duty = m.jog;
        m.open = m.jog === 0;
      } else {
        if (o[0] === 0) m.duty = o[3] / 32767;
        m.open = o[2] === 0 || (o[0] === 0 && o[3] === 0 && o[1] === 0);
      }
      if (this.brownout) m.open = true;
      m.amps = m.open ? 0 : (m.duty * volts - m.ke * m.k * m.joint.w) / m.ohms;
      if (!m.open) amps += m.duty * m.amps;
    }
    for (const s of this.servos) amps += (s.amps * this.setup.servoVolts) / 12 / 0.85;
    this.amps += (amps - this.amps) * 0.2;
    const used = this.usedAmpHours / Math.max(0.1, this.setup.battery.ampHours);
    const rest = this.setup.battery.volts - 1.3 * used - 20 * Math.max(0, used - 0.85);
    this.volts = Math.max(0, Math.min(14.5, rest - this.amps * this.setup.battery.ohms));
    this.usedAmpHours += (Math.max(0, this.amps) * STEP) / 3600;
    if (this.volts < EMULATOR.brownoutVolts) this.brownout = true;
    else if (this.volts > EMULATOR.recoverVolts) this.brownout = false;
  }

  /** How the robot's weight sits on its wheels, leaning back as it speeds up. */
  private shareWeight() {
    const wheels = this.joints.flatMap((j) => j.wheels);
    if (wheels.length === 0) return;
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const ax = this.accel.x * c + this.accel.y * s;
    const ay = -this.accel.x * s + this.accel.y * c;
    const px = this.com.x - (this.com.z * ax) / G;
    const py = this.com.y - (this.com.z * ay) / G;
    const n = wheels.length;
    const mx = wheels.reduce((t, w) => t + w.x, 0) / n;
    const my = wheels.reduce((t, w) => t + w.y, 0) / n;
    let xx = 1e-6;
    let yy = 1e-6;
    let xy = 0;
    for (const w of wheels) {
      xx += (w.x - mx) ** 2;
      yy += (w.y - my) ** 2;
      xy += (w.x - mx) * (w.y - my);
    }
    const det = xx * yy - xy * xy;
    const weight = this.mass * G;
    const bx = (weight * ((px - mx) * yy - (py - my) * xy)) / det;
    const by = (weight * ((py - my) * xx - (px - mx) * xy)) / det;
    let sum = 0;
    for (const w of wheels) {
      w.load = Math.max(0, weight / n + bx * (w.x - mx) + by * (w.y - my));
      sum += w.load;
    }
    for (const w of wheels) w.load *= sum > 0 ? weight / sum : 0;
  }

  private stepDrive() {
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    // Center of mass velocity in the robot frame, then the frame's velocity at its pose point
    const cu = this.vx * c + this.vy * s;
    const cv = -this.vx * s + this.vy * c;
    const u = cu + this.omega * this.com.y;
    const v = cv - this.omega * this.com.x;
    const v0 = EMULATOR.slipSpeedMps;
    let fx = 0;
    let fy = 0;
    let torque = 0;
    let slipping = false;
    let any = false;
    for (const j of this.joints) {
      j.loadTorque = 0;
      j.loadSlope = 0;
      if (j.wheels.length === 0 || j.m === null) continue;
      any = true;
      const angle = j.steer?.q ?? 0;
      const ex = Math.cos(angle);
      const ey = Math.sin(angle);
      for (const w of j.wheels) {
        const wu = u - this.omega * w.y;
        const wv = v + this.omega * w.x;
        const su = wu - j.radius * j.w * ex;
        const sv = wv - j.radius * j.w * ey;
        const grip = j.m.grip * w.load;
        let px = 0;
        let py = 0;
        let along = 1;
        let slope = 0;
        if (j.m.wheelType === "traction") {
          const slip = Math.hypot(su, sv);
          const f = slip < 1e-9 ? 0 : (-grip * Math.tanh(slip / v0)) / slip;
          px = f * su;
          py = f * sv;
          slope = slip < v0 ? grip / v0 : (grip / slip) * 0.2;
          if (slip > 4 * v0) slipping = true;
        } else {
          // Rollers only grip along their axis: 45 degrees for mecanum (an X from above), the wheel's own direction for omni
          let ax = ex;
          let ay = ey;
          if (j.m.wheelType === "mecanum") {
            const side = w.x * w.y > 0 ? -1 : 1;
            ax = (ex - side * ey) * Math.SQRT1_2;
            ay = (ey + side * ex) * Math.SQRT1_2;
          }
          const slip = su * ax + sv * ay;
          const t = Math.tanh(slip / v0);
          along = ax * ex + ay * ey;
          const f = -grip * t;
          px = f * ax;
          py = f * ay;
          slope = ((grip * (1 - t * t)) / v0) * along * along;
          if (Math.abs(slip) > 4 * v0) slipping = true;
          const across = -wu * ay + wv * ax;
          const drag = -EMULATOR.rollerDrag * w.load * Math.tanh(across / v0);
          px += -drag * ay;
          py += drag * ax;
        }
        j.loadTorque -= j.radius * (px * ex + py * ey);
        j.loadSlope += slope * j.radius * j.radius;
        const roll = -EMULATOR.rollingDrag * w.load * Math.tanh((wu * ex + wv * ey) / v0);
        px += roll * ex;
        py += roll * ey;
        fx += px;
        fy += py;
        torque += (w.x - this.com.x) * py - (w.y - this.com.y) * px;
      }
    }
    if (!any) {
      // On its frame: it just sits there
      const drag = -this.mass * G * 0.5;
      const sp = Math.hypot(cu, cv);
      if (sp > 1e-6) {
        const f = drag * Math.tanh(sp / v0);
        fx += (f * cu) / sp;
        fy += (f * cv) / sp;
      }
      torque -= this.mass * G * 0.08 * Math.tanh(this.omega / 0.2);
    }
    this.slipping = slipping;
    const ax = (fx * c - fy * s) / this.mass;
    const ay = (fx * s + fy * c) / this.mass;
    this.accel.x += (ax - this.accel.x) * 0.02;
    this.accel.y += (ay - this.accel.y) * 0.02;
    this.vx += ax * STEP;
    this.vy += ay * STEP;
    this.omega += (torque / this.turnInertia) * STEP;
    this.movePose();
  }

  private movePose() {
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const rx = this.com.x * c - this.com.y * s;
    const ry = this.com.x * s + this.com.y * c;
    const px = this.vx + this.omega * ry;
    const py = this.vy - this.omega * rx;
    this.x += px * STEP;
    this.y += py * STEP;
    this.heading += this.omega * STEP;
    // Dead wheels roll with the frame
    for (const sensor of this.setup.sensors) {
      if (sensor.kind !== "odometry") continue;
      const pod = this.pods.get(sensor.id) ?? [0, 0, 0];
      const u = px * c + py * s;
      const v = -px * s + py * c;
      pod[0] += ((u - this.omega * sensor.podLeft * IN) * STEP) / IN;
      pod[1] += ((v + this.omega * sensor.podAhead * IN) * STEP) / IN;
      pod[2] += this.omega * STEP * sensor.gyroScale;
      this.pods.set(sensor.id, pod);
    }
  }

  private stepJoints() {
    const scale = this.setup.servoVolts / 6;
    for (const j of this.joints) {
      // Ground forces were worked out at this step's speed: carrying their slope keeps light wheels steady
      let push = j.loadTorque + j.loadSlope * j.w;
      let drag = j.loadSlope;
      let friction = j.friction;
      for (const a of j.actuators) {
        if (a.type === "motor") {
          if (a.open) continue;
          push += (a.k * a.kt * a.duty * this.volts) / a.ohms;
          drag += (a.k * a.k * a.kt * a.ke) / a.ohms;
          continue;
        }
        const on = a.hub >= 0 ? this.outputs[a.hub]?.s[a.port] ?? -1 : -1;
        a.pulse = a.jog ?? on;
        a.amps = 0;
        if (a.pulse < 0) {
          friction += Math.abs(a.k) * a.spec.stallNm * 0.1;
          continue;
        }
        const stall = a.spec.stallNm * scale;
        const free = a.spec.degPerSec * DEG * scale;
        const speed = a.k * j.w;
        let duty: number;
        let slope = 0;
        if (a.continuous) {
          const off = a.pulse - 1500;
          duty = Math.abs(off) < 10 ? 0 : Math.max(-1, Math.min(1, off / 500));
        } else {
          const usToRad = (a.spec.travelDeg * DEG) / 2000;
          const target = (Math.max(500, Math.min(2500, a.pulse)) - a.atUs) * usToRad;
          const error = target - a.k * (j.q - a.at);
          const full = EMULATOR.servoFullErrorDeg * DEG;
          const wanted = Math.abs(error) < EMULATOR.servoDeadbandDeg * DEG ? 0 : error;
          const raw = (wanted - 0.02 * speed) / full;
          duty = Math.max(-1, Math.min(1, raw));
          if (duty === raw) {
            duty += (0.02 * speed) / full;
            slope = (stall * 0.02) / full;
          }
        }
        push += a.k * stall * duty;
        drag += a.k * a.k * (stall / free + slope);
        a.amps = Math.min(1, Math.abs(duty - speed / free)) * a.spec.stallAmps * scale;
      }
      push += this.gravity(j);
      const before = j.w;
      let w = (j.w + (push * STEP) / j.inertia) / (1 + (drag * STEP) / j.inertia);
      const stop = (friction * STEP) / j.inertia;
      w = Math.abs(w) <= stop ? 0 : w - Math.sign(w) * stop;
      j.w = w;
      j.q += ((before + w) / 2) * STEP;
      if (j.q < j.min) {
        j.q = j.min;
        j.w = Math.max(0, -0.1 * j.w);
      } else if (j.q > j.max) {
        j.q = j.max;
        j.w = Math.min(0, -0.1 * j.w);
      }
    }
  }

  private gravity(j: Joint): number {
    const m = j.m;
    if (m === null || m.loadLb <= 0) return 0;
    const weight = m.loadLb * 0.45359237 * G;
    if (m.kind === "slide") return -weight * Math.sin(m.loadAngleDeg * DEG);
    if (m.kind === "arm") return -weight * m.loadArmIn * IN * Math.cos(j.q + m.loadAngleDeg * DEG);
    if (m.kind === "hood") return weight * m.loadArmIn * IN * Math.sin(j.q + m.loadAngleDeg * DEG);
    return 0;
  }

  // -------------------------------------------------------------------------------------------- Field

  private stepWorld(dt: number) {
    this.touching = false;
    this.collide();
    const body = this.setup.body;
    const balls = this.setup.balls;
    const open = balls.enabled && this.pathSpeed(0) > 0.1 && this.pathHasRoom();
    const back = body.aheadIn - body.lengthIn / 2;
    const front = body.aheadIn + body.lengthIn / 2;
    const mouth = balls.enabled ? Math.min(front, balls.intakeFrom) : front;
    const box = (name: string, from: number, to: number, wedge: boolean): RobotBox => ({
      name,
      cx: (from + to) / 2,
      cy: 0,
      hx: Math.max(0.05, (to - from) / 2),
      hy: body.widthIn / 2,
      z0: 0,
      z1: 4.5,
      wedge
    });
    const boxes = [box("frame", back, mouth, false)];
    // With its rollers still, the intake is one more thing in a ball's way
    if (mouth < front) boxes.push(box("intake", mouth, front, true));
    const [px, py] = this.velocityAt(0, 0);
    const robot: PhysicsRobot = {
      x: this.x,
      y: this.y,
      heading: this.heading,
      vx: px,
      vy: py,
      omega: this.omega,
      wedgesSolid: !open,
      boxes
    };
    if (open) this.pickUp();
    this.world.updateBodies(dt, [robot]);
    if (this.time >= this.nextTrail) {
      this.nextTrail = this.time + 0.02;
      const last = this.flights[this.flights.length - 1];
      if (last !== undefined && this.shotTrailOpen) this.lastShot.push(simToLogTranslation([...last.state.position]));
    }
  }

  /** Field velocity of a point on the robot, given in the robot frame (m). */
  private velocityAt(x: number, y: number): [number, number] {
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const rx = x - this.com.x;
    const ry = y - this.com.y;
    return [this.vx - this.omega * (rx * s + ry * c), this.vy + this.omega * (rx * c - ry * s)];
  }

  private corners(): [number, number][] {
    const b = this.setup.body;
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    return [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1]
    ].map(([a, d]) => {
      const lx = (b.aheadIn + (a * b.lengthIn) / 2) * IN;
      const ly = ((d * b.widthIn) / 2) * IN;
      return [this.x + lx * c - ly * s, this.y + lx * s + ly * c];
    });
  }

  /** Bumps into the walls, the HIVE frame and the FLOWERs: each touching corner gets its own push, so the robot squares up. */
  /** Moves the frame out of something solid. The dead wheels roll with it, as when a wall slides a real robot. */
  private push(dx: number, dy: number) {
    this.x += dx;
    this.y += dy;
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    for (const pod of this.pods.values()) {
      pod[0] += (dx * c + dy * s) / IN;
      pod[1] += (-dx * s + dy * c) / IN;
    }
  }

  private collide() {
    for (const [nx, ny, half] of [
      [-1, 0, FTC_FIELD.halfX],
      [1, 0, FTC_FIELD.halfX],
      [0, -1, FTC_FIELD.halfY],
      [0, 1, FTC_FIELD.halfY]
    ]) {
      const touching = this.corners()
        .map((p) => ({ p, depth: -(p[0] * nx + p[1] * ny) - half }))
        .filter((t) => t.depth > 0);
      if (touching.length === 0) continue;
      const deepest = Math.max(...touching.map((t) => t.depth));
      this.push(nx * deepest, ny * deepest);
      for (let pass = 0; pass < 2; pass++) for (const t of touching) this.bump(t.p[0], t.p[1], nx, ny);
    }
    for (const box of BIOBUZZ.obstacles) {
      const mine = this.corners();
      const theirs: [number, number][] = [
        [box.minX, box.minY],
        [box.maxX, box.minY],
        [box.maxX, box.maxY],
        [box.minX, box.maxY]
      ];
      const c = Math.cos(this.heading);
      const s = Math.sin(this.heading);
      let depth = Infinity;
      let n: [number, number] = [0, 0];
      for (const [ax, ay] of [
        [1, 0],
        [0, 1],
        [c, s],
        [-s, c]
      ]) {
        const a = mine.map((p) => p[0] * ax + p[1] * ay);
        const b = theirs.map((p) => p[0] * ax + p[1] * ay);
        const plus = Math.max(...b) - Math.min(...a);
        const minus = Math.max(...a) - Math.min(...b);
        if (plus < depth) [depth, n] = [plus, [ax, ay]];
        if (minus < depth) [depth, n] = [minus, [-ax, -ay]];
        if (depth <= 0) break;
      }
      if (depth <= 0) continue;
      const within = (p: [number, number], poly: [number, number][]) =>
        poly.every((q, i) => {
          const r = poly[(i + 1) % poly.length];
          const side = (r[0] - q[0]) * (p[1] - q[1]) - (r[1] - q[1]) * (p[0] - q[0]);
          return poly === theirs ? side >= -1e-6 : side <= 1e-6;
        });
      const points = [...mine.filter((p) => within(p, theirs)), ...theirs.filter((p) => within(p, mine))];
      this.push(n[0] * depth, n[1] * depth);
      for (const p of points) this.bump(p[0], p[1], n[0], n[1]);
      if (points.length === 0) this.bump((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2, n[0], n[1]);
    }
  }

  private bump(x: number, y: number, nx: number, ny: number) {
    this.touching = true;
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const rx = x - this.x - (this.com.x * c - this.com.y * s);
    const ry = y - this.y - (this.com.x * s + this.com.y * c);
    const push = (dx: number, dy: number, j: number) => {
      this.vx += (dx * j) / this.mass;
      this.vy += (dy * j) / this.mass;
      this.omega += ((rx * dy - ry * dx) * j) / this.turnInertia;
    };
    const give = (dx: number, dy: number) => 1 / this.mass + (rx * dy - ry * dx) ** 2 / this.turnInertia;
    const vn = (this.vx - this.omega * ry) * nx + (this.vy + this.omega * rx) * ny;
    if (vn >= 0) return;
    const bounce = vn < -0.2 ? EMULATOR.frameBounce : 0;
    const j = (-(1 + bounce) * vn) / give(nx, ny);
    push(nx, ny, j);
    const vt = -(this.vx - this.omega * ry) * ny + (this.vy + this.omega * rx) * nx;
    const limit = EMULATOR.frameFriction * j;
    push(-ny, nx, Math.max(-limit, Math.min(limit, -vt / give(-ny, nx))));
  }

  // -------------------------------------------------------------------------------------------- Balls in the robot

  /** How fast a ball `s` inches along the path is being moved (in/s, + toward the shooter). */
  private pathSpeed(s: number): number {
    let best = 0;
    for (const r of this.setup.balls.rollers) {
      const j = this.byId.get(r.mechanism);
      if (j === undefined || s < r.from - 0.01 || s > r.to + 0.01) continue;
      const v = ((j.w * j.radius) / IN) * r.grip;
      if (Math.abs(v) > Math.abs(best)) best = v;
    }
    const intake = this.byId.get(this.setup.balls.intakeRoller);
    if (best === 0 && intake !== undefined && s <= POLLEN_DIAMETER_IN / 2)
      best = ((intake.w * intake.radius) / IN) * 0.5;
    return best;
  }

  private pathHasRoom(): boolean {
    return this.path.every((b) => b.s >= POLLEN_DIAMETER_IN);
  }

  /** Where a ball on the path is, in the robot frame (m, y = 0). */
  private pathPoint(s: number): [number, number] {
    const points = this.setup.balls.points;
    let left = s;
    for (let i = 1; i < points.length; i++) {
      const dx = points[i][0] - points[i - 1][0];
      const dz = points[i][1] - points[i - 1][1];
      const length = Math.hypot(dx, dz);
      if (left <= length || i === points.length - 1) {
        const f = length > 0 ? Math.max(0, Math.min(1.2, left / length)) : 0;
        return [(points[i - 1][0] + dx * f) * IN, (points[i - 1][1] + dz * f) * IN];
      }
      left -= length;
    }
    return [0, 0];
  }

  private pickUp() {
    const balls = this.setup.balls;
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const r = POLLEN_DIAMETER_IN / 2;
    const at = this.world.free.findIndex((p) => {
      if (p.nectar !== undefined || p.z > POLLEN_RADIUS + 0.03) return false;
      const dx = (p.x - this.x) / IN;
      const dy = (p.y - this.y) / IN;
      const lx = dx * c + dy * s;
      const ly = -dx * s + dy * c;
      return lx >= balls.intakeFrom - r && lx <= balls.intakeTo + r && Math.abs(ly) <= balls.intakeWidth / 2;
    });
    if (at < 0) return;
    this.world.free.splice(at, 1);
    this.path.push({ s: 0 });
  }

  private dropAtIntake(speedInPerSec: number) {
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const ahead = (this.setup.balls.intakeTo + POLLEN_DIAMETER_IN / 2 + 0.3) * IN;
    const [vx, vy] = this.velocityAt(ahead, 0);
    const v = speedInPerSec * IN;
    const half = FTC_FIELD.halfX - POLLEN_RADIUS;
    this.world.free.push({
      x: Math.max(-half, Math.min(half, this.x + ahead * c)),
      y: Math.max(-half, Math.min(half, this.y + ahead * s)),
      z: POLLEN_RADIUS,
      vx: vx + v * c,
      vy: vy + v * s,
      vz: 0
    });
  }

  private moveBalls(dt: number) {
    const balls = this.setup.balls;
    if (!balls.enabled) return;
    this.path.sort((a, b) => b.s - a.s);
    const d = POLLEN_DIAMETER_IN;
    let limit = Infinity;
    for (let i = 0; i < this.path.length; i++) {
      const ball = this.path[i];
      const v = this.pathSpeed(Math.max(0, ball.s));
      let to = ball.s + v * dt;
      if (v > 0) {
        to = Math.min(to, limit - d);
        for (const gate of balls.gates) {
          const stop = gate.at - d / 2;
          if (ball.s <= stop + 1e-6 && to > stop && !this.gateOpen(gate)) to = stop;
        }
        if (to < ball.s) to = ball.s;
      } else if (v < 0 && i + 1 < this.path.length) {
        to = Math.max(to, Math.min(ball.s, this.path[i + 1].s + d));
      }
      ball.s = to;
      limit = to;
      if (to >= this.pathLength && i === 0 && this.launch()) {
        this.path.shift();
        i--;
        limit = Infinity;
        continue;
      }
      ball.s = Math.min(ball.s, this.pathLength);
      if (to < -0.01) {
        this.path.splice(i, 1);
        i--;
        this.dropAtIntake(-v);
      }
    }
    this.pullFromFlower();
  }

  private pullFromFlower() {
    const f = this.setup.balls.flower;
    const running = this.pathSpeed(0) > 0.1;
    while (this.onArm.length > 0 && this.time >= this.onArm[0].at) {
      if (running && !this.pathHasRoom()) break;
      this.onArm.shift();
      if (running) this.path.push({ s: 0 });
      else this.dropAtIntake(0);
    }
    const arm = this.byId.get(f.mechanism);
    if (arm === undefined || arm.q / arm.unit > f.downBelow || this.time < this.nextFlower || this.onArm.length > 0)
      return;
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const tipX = this.x + c * f.tipAhead * IN;
    const tipY = this.y + s * f.tipAhead * IN;
    FLOWER_SITES.forEach((site, i) => {
      if (this.world.flowers[i] <= 0 || this.time < this.nextFlower) return;
      const [ox, oy] = site.outward;
      const out = ((tipX - site.x) * ox + (tipY - site.y) * oy) / IN;
      const along = (-(tipX - site.x) * oy + (tipY - site.y) * ox) / IN;
      if (
        -(c * ox + s * oy) < 0.85 ||
        Math.abs(along) > FLOWER_FOOT_ALONG_IN ||
        // Pressed against the wall, the arm bends a little: its tip can't be past it
        out < -FLOWER_FROM_WALL_IN - 1.5 ||
        out > FLOWER_FOOT_DEEP_IN - 2.5
      ) {
        return;
      }
      this.world.takeFromFlower(i);
      this.nextFlower = this.time + f.secondsPerBall;
      this.onArm.push({ at: this.time + f.secondsPerBall, from: this.world.flowerBottom(i) });
    });
  }

  /** The next ball touches the flywheel. False if the wheel is too slow to take it. */
  private launch(): boolean {
    const g = this.setup.balls.shooter;
    const wheel = this.byId.get(g.flywheel);
    if (wheel === undefined) return false;
    const surface = wheel.w * wheel.radius;
    if (surface < EMULATOR.minLaunchSpeedMps) return false;
    const turret = this.byId.get(g.turret)?.q ?? 0;
    const hood = this.byId.get(g.hood)?.q ?? 0;
    const spread = EMULATOR.shotAngleSpreadDeg * DEG;
    const speed = (surface / 2) * g.efficiency * (1 + this.rng.gaussian(0, EMULATOR.shotSpeedSpreadPct / 100));
    const up = g.launchDeg * DEG - hood + this.rng.gaussian(0, spread);
    const yaw = this.heading + turret + this.rng.gaussian(0, spread);
    // The ball sits against the wheel, square to the way it leaves
    const reach = wheel.radius + POLLEN_RADIUS;
    const side = g.passes === "front" ? 1 : -1;
    const ahead = g.axleAhead * IN + side * reach * Math.sin(up);
    const height = g.axleHeight * IN - side * reach * Math.cos(up);
    const lx = g.turretX * IN + ahead * Math.cos(turret);
    const ly = ahead * Math.sin(turret);
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const [vx, vy] = this.velocityAt(lx, ly);
    const spin = (side * surface * g.efficiency) / (2 * POLLEN_RADIUS);
    this.flights.push({
      state: {
        position: [this.x + lx * c - ly * s, this.y + lx * s + ly * c, height],
        velocity: [
          vx + speed * Math.cos(up) * Math.cos(yaw),
          vy + speed * Math.cos(up) * Math.sin(yaw),
          speed * Math.sin(up)
        ],
        angularVelocity: [-Math.sin(yaw) * spin, Math.cos(yaw) * spin, 0],
        orientation: [1, 0, 0, 0],
        time: 0
      }
    });
    // What the ball takes, the wheel loses: speed plus spin of a hollow ball rolling up the hood
    const taken = (5 / 6) * this.engine.piece.mass * speed * wheel.radius;
    wheel.w = Math.max(0, wheel.w - taken / wheel.inertia / Math.max(0.3, g.efficiency));
    this.fired++;
    this.exitSpeed = speed;
    this.lastShot = [];
    this.shotTrailOpen = true;
    return true;
  }

  private fly(dt: number) {
    if (this.flights.length === 0) return;
    const angles = this.world.hiveAngles();
    if (angles.red !== this.flightAngles.red || angles.blue !== this.flightAngles.blue) {
      this.flightAngles = angles;
      this.engine.field = { ...FTC_FIELD, solids: hiveSolids(angles) };
    }
    const keep: Flight[] = [];
    for (const flight of this.flights) {
      const before = flight.state.position;
      const events: { surface: string }[] = [];
      let state = this.engine.integrateFlight(flight.state, dt, [0, 0, 0]);
      const after = state.position;
      if (this.score(before, after)) {
        if (flight === this.flights[this.flights.length - 1]) this.shotTrailOpen = false;
        continue;
      }
      state = this.engine.resolveContacts(state, dt, events as any);
      flight.state = state;
      const [x, y, z] = state.position;
      if (Math.abs(x) > FTC_FIELD.halfX + 0.15 || Math.abs(y) > FTC_FIELD.halfY + 0.15) {
        this.lost++;
        continue;
      }
      if (z <= POLLEN_RADIUS + 0.002) {
        // Down on the tiles: from here it is one of the loose balls robots push around
        const [vx, vy, vz] = state.velocity;
        this.world.free.push({ x, y, z: Math.max(z, POLLEN_RADIUS), vx, vy, vz });
        if (flight === this.flights[this.flights.length - 1]) this.shotTrailOpen = false;
        continue;
      }
      keep.push(flight);
    }
    this.flights = keep;
  }

  private score(from: Vector3, to: Vector3): boolean {
    if (to[2] < 0.8) return false;
    for (const alliance of ["red", "blue"] as Alliance[]) {
      const cell: HiveCell = this.world.upCell(alliance);
      if (Math.abs(this.world.hive(alliance).angle) < 25 * DEG) continue; // Swinging
      const mouth = cellMouth(alliance, cell);
      const hit = mouthCrossing(from, to, mouth);
      if (hit === null || Math.abs(hit.u) > mouth.halfU || Math.abs(hit.v) > mouth.halfV) continue;
      if (!this.world.addToCell(alliance, cell, "pollen", [...hit.point])) continue;
      this.scored++;
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------------------------- Sensors

  /** Raw encoder counts on every hub port. */
  private counts(): number[][] {
    const out = this.setup.hubs.map(() => [0, 0, 0, 0]);
    const own = (m: Motor) => ((m.k * m.joint.q) / (2 * Math.PI)) * m.spec.ticksPerRev;
    for (const m of this.motors) if (m.hub >= 0) out[m.hub][m.port] = own(m);
    for (const wire of this.setup.encoders) {
      const port = this.motors.find((m) => m.device.name === wire.port);
      if (port === undefined || port.hub < 0) continue;
      let value = 0;
      if (wire.source.startsWith("motor:")) {
        const other = this.motors.find((m) => m.device.name === wire.source.slice(6));
        if (other !== undefined) value = own(other);
      } else if (wire.source.startsWith("mech:")) {
        const j = this.byId.get(wire.source.slice(5));
        if (j !== undefined) value = this.turns(j, wire.ratio) * wire.ticksPerRev;
      }
      out[port.hub][port.port] = wire.flip ? -value : value;
    }
    return out;
  }

  /** Turns of something geared to a mechanism (a slide's spool). */
  private turns(j: Joint, ratio: number): number {
    const radians = j.m?.kind === "slide" ? j.q / Math.max(0.005, j.radius) : j.q;
    return (radians * ratio) / (2 * Math.PI);
  }

  sensors(): SensorFrame {
    const hubs = this.setup.hubs;
    const zero = () => hubs.map(() => [0, 0, 0, 0]);
    const frame: SensorFrame = {
      t: "s",
      e: this.counts().map((h) => h.map((v) => Math.floor(v))),
      v: this.hubSpeed,
      hv: this.hubSpeed,
      c: zero(),
      a: zero(),
      d: hubs.map(() => 255),
      oc: hubs.map(() => 0),
      hc: hubs.map(() => 0),
      vb: Math.round(this.volts * 1000),
      dev: {}
    };
    for (const m of this.motors) {
      if (m.hub < 0) continue;
      const ma = Math.round(Math.abs(m.amps) * 1000);
      frame.c[m.hub][m.port] = ma;
      frame.hc[m.hub] += Math.abs(m.duty) * ma;
      if (ma > this.output(m.hub, m.port)[6]) frame.oc[m.hub] |= 1 << m.port;
    }
    frame.hc = frame.hc.map((v) => Math.round(v + EMULATOR.hubAmps * 1000));
    for (const sensor of this.setup.sensors) this.read(sensor, frame);
    return frame;
  }

  private read(sensor: Sensor, frame: SensorFrame) {
    const device = this.setup.devices.find((d) => d.name === sensor.device);
    if (device === undefined) return;
    const hub = this.setup.hubs.findIndex((h) => h.address === device.hub);
    const noise = (sd: number) => this.rng.gaussian(0, sd);
    const digital = (seen: boolean) => {
      if (hub < 0) return;
      const high = seen !== sensor.activeLow;
      if (high) frame.d[hub] |= 1 << device.port;
      else frame.d[hub] &= ~(1 << device.port);
    };
    const joint = this.byId.get(sensor.mechanism);
    const [pvx, pvy] = this.velocityAt(0, 0);
    switch (sensor.kind) {
      case "absoluteEncoder": {
        if (joint === undefined || hub < 0) return;
        const turns = (sensor.flip ? -1 : 1) * this.turns(joint, sensor.ratio) + sensor.zero;
        const volts = (turns - Math.floor(turns)) * sensor.fullVolts + noise(sensor.noise);
        frame.a[hub][device.port] = Math.round(Math.max(0, Math.min(3.3, volts)) * 1000);
        return;
      }
      case "limit":
        digital(joint !== undefined && Math.abs(joint.q / joint.unit - sensor.zero) <= sensor.within);
        return;
      case "beam":
        digital(this.path.some((b) => Math.abs(b.s - sensor.along) < POLLEN_DIAMETER_IN / 2));
        return;
      case "color": {
        const near = this.path.reduce((best, b) => Math.min(best, Math.abs(b.s - sensor.along)), Infinity);
        const level = Math.max(0, 1 - near / (POLLEN_DIAMETER_IN / 2));
        frame.dev[device.name] =
          level > 0
            ? [
                Math.round(300 + 1700 * level),
                Math.round(700 * level),
                Math.round(180 * level),
                Math.round(900 * level)
              ]
            : [30, 60, 50, 40];
        return;
      }
      case "distance":
        frame.dev[device.name] = [Math.round(this.range(sensor) * 1000 + noise(sensor.noise))];
        return;
      case "imu":
        frame.dev[device.name] = [
          this.heading * sensor.gyroScale + noise(sensor.noise * DEG),
          noise(sensor.noise * DEG),
          noise(sensor.noise * DEG),
          this.omega * sensor.gyroScale,
          0,
          0
        ];
        return;
      case "odometry": {
        const pod = this.pods.get(sensor.id) ?? [0, 0, 0];
        const x = Math.floor((sensor.xFlip ? -1 : 1) * pod[0] * sensor.ticksPerInch);
        const y = Math.floor((sensor.yFlip ? -1 : 1) * pod[1] * sensor.ticksPerInch);
        if (device.tag !== "OctoQuadFTC") {
          frame.dev[device.name] = [x, y, pod[2]];
          return;
        }
        const values = Array(17).fill(0);
        const c = Math.cos(this.heading);
        const s = Math.sin(this.heading);
        const u = (pvx * c + pvy * s - this.omega * sensor.podLeft * IN) / IN;
        const v = (-pvx * s + pvy * c + this.omega * sensor.podAhead * IN) / IN;
        values[sensor.xPort] = x;
        values[sensor.yPort] = y;
        values[8 + sensor.xPort] = (sensor.xFlip ? -1 : 1) * u * sensor.ticksPerInch;
        values[8 + sensor.yPort] = (sensor.yFlip ? -1 : 1) * v * sensor.ticksPerInch;
        values[16] = pod[2];
        frame.dev[device.name] = values;
        return;
      }
      case "otos": {
        const c = Math.cos(this.heading);
        const s = Math.sin(this.heading);
        const x = this.x + (sensor.x * c - sensor.y * s) * IN;
        const y = this.y + (sensor.x * s + sensor.y * c) * IN;
        const [vx, vy] = this.velocityAt(sensor.x * IN, sensor.y * IN);
        frame.dev[device.name] = [x, y, this.heading + sensor.yawDeg * DEG, vx, vy, this.omega];
        return;
      }
      case "camera":
        return;
    }
  }

  /** What a distance sensor sees: the nearest wall, field element or loose ball straight ahead of it (m). */
  private range(sensor: Sensor): number {
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const x = this.x + (sensor.x * c - sensor.y * s) * IN;
    const y = this.y + (sensor.x * s + sensor.y * c) * IN;
    const angle = this.heading + sensor.yawDeg * DEG;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const z = sensor.z * IN;
    let best = 8.19;
    if (z < FTC_FIELD.wallHeight) {
      if (Math.abs(dx) > 1e-6) best = Math.min(best, (Math.sign(dx) * FTC_FIELD.halfX - x) / dx);
      if (Math.abs(dy) > 1e-6) best = Math.min(best, (Math.sign(dy) * FTC_FIELD.halfY - y) / dy);
    }
    for (const box of BIOBUZZ.obstacles) {
      if (z > (box.height ?? 22 * IN)) continue;
      const tx = [(box.minX - x) / dx, (box.maxX - x) / dx].sort((a, b) => a - b);
      const ty = [(box.minY - y) / dy, (box.maxY - y) / dy].sort((a, b) => a - b);
      const near = Math.max(tx[0], ty[0]);
      if (near > 0 && near <= Math.min(tx[1], ty[1])) best = Math.min(best, near);
    }
    for (const p of this.world.free) {
      if (Math.abs(p.z - z) > POLLEN_RADIUS) continue;
      const along = (p.x - x) * dx + (p.y - y) * dy;
      const off = Math.abs(-(p.x - x) * dy + (p.y - y) * dx);
      if (along > 0 && off < POLLEN_RADIUS) best = Math.min(best, along - Math.sqrt(POLLEN_RADIUS ** 2 - off ** 2));
    }
    return Math.max(0, best);
  }

  // -------------------------------------------------------------------------------------------- What the tab shows

  mechanismPosition(id: string): number {
    const j = this.byId.get(id);
    return j === undefined ? 0 : j.q / j.unit;
  }

  mechanismSpeed(id: string): number {
    const j = this.byId.get(id);
    return j === undefined ? 0 : j.w / j.unit;
  }

  view(): RobotSimView {
    const c = Math.cos(this.heading);
    const s = Math.sin(this.heading);
    const [vx, vy] = this.velocityAt(0, 0);
    const mech: RobotSimView["mech"] = {};
    for (const [id, j] of this.byId) {
      const spins = j.min === -Infinity && j.max === Infinity;
      mech[id] = [round(j.q / j.unit), round(spins ? (j.w * 60) / (2 * Math.PI) : j.w / j.unit)];
    }
    const motors: RobotSimView["motors"] = {};
    for (const m of this.motors) {
      motors[m.device.name] = [
        round(m.open ? 0 : m.duty),
        round(m.amps),
        round((m.k * m.joint.w * 60) / (2 * Math.PI))
      ];
    }
    const servos: RobotSimView["servos"] = {};
    for (const a of this.servos) servos[a.device.name] = a.pulse;
    const held = this.path.map((b) => {
      const [ahead, z] = this.pathPoint(b.s);
      return simToLogTranslation<Vector3>([this.x + ahead * c, this.y + ahead * s, z]);
    });
    // A ball from a FLOWER rides up the arm to where the robot takes it in
    const [inAhead, inUp] = this.pathPoint(0);
    const intake: Vector3 = [this.x + inAhead * c, this.y + inAhead * s, inUp];
    const riding = this.onArm.map(({ at, from }) => {
      const u = Math.min(1, Math.max(0, 1 - (at - this.time) / this.setup.balls.flower.secondsPerBall));
      return simToLogTranslation<Vector3>(from.map((v, k) => v + (intake[k] - v) * u * u) as Vector3);
    });
    return {
      t: this.time,
      pose: [...simToLogTranslation<[number, number]>([this.x, this.y]), simToLogHeading(this.heading)],
      speed: [vx * c + vy * s, -vx * s + vy * c, this.omega / DEG],
      volts: this.volts,
      amps: this.amps,
      mech,
      motors,
      servos,
      parts: this.parts(),
      pollen: [
        ...this.world.pollenLog(),
        ...this.flights.map((f) => simToLogTranslation<Vector3>([...f.state.position] as Vector3)),
        ...riding
      ],
      held,
      nectarRed: this.world.nectarLog("red"),
      nectarBlue: this.world.nectarLog("blue"),
      hives: [this.world.hivePose("red"), this.world.hivePose("blue")],
      lastShot: this.lastShot,
      tips: [this.world.hives[0].tips, this.world.hives[1].tips],
      fired: this.fired,
      scored: this.scored,
      lost: this.lost,
      exitSpeed: this.exitSpeed,
      touching: this.touching,
      slipping: this.slipping,
      brownout: this.brownout
    };
  }

  /** Where each moving part of the CAD is, in the robot frame. A part can ride on another (a hood on a turret). */
  private parts(): RobotSimView["parts"] {
    const pose = (m: Mechanism, depth: number): { p: Vector3; q: Quaternion } => {
      const j = this.byId.get(m.id)!;
      const cad = m.cad;
      const sign = cad.reverse ? -1 : 1;
      const slide = m.kind === "slide";
      const unit: Vector3 = [cad.axis === "x" ? 1 : 0, cad.axis === "y" ? 1 : 0, cad.axis === "z" ? 1 : 0];
      const angle = slide ? 0 : sign * j.q + cad.restDeg * DEG;
      const move = slide ? sign * j.q : 0;
      const turn: Quaternion = [
        Math.cos(angle / 2),
        unit[0] * Math.sin(angle / 2),
        unit[1] * Math.sin(angle / 2),
        unit[2] * Math.sin(angle / 2)
      ];
      const at = cad.pivot.map((v, i) => v * IN + unit[i] * move) as Vector3;
      const parent = depth < 6 ? this.byId.get(cad.on)?.m : undefined;
      if (parent === undefined || parent === null || parent === m) return { p: at, q: turn };
      const base = pose(parent, depth + 1);
      const offset = rotate(base.q, at.map((v, i) => v - parent.cad.pivot[i] * IN) as Vector3);
      return { p: base.p.map((v, i) => v + offset[i]) as Vector3, q: multiply(base.q, turn) };
    };
    return this.setup.mechanisms
      .filter((m) => m.cad.part >= 0)
      .map((m) => {
        const { p, q } = pose(m, 0);
        return { part: m.cad.part, translation: p, quaternion: q };
      });
  }
}

function round(v: number): number {
  return Math.round(v * 1e4) / 1e4;
}

function multiply(a: Quaternion, b: Quaternion): Quaternion {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]
  ];
}

function rotate(q: Quaternion, v: Vector3): Vector3 {
  const r = multiply(multiply(q, [0, ...v]), [q[0], -q[1], -q[2], -q[3]]);
  return [r[1], r[2], r[3]];
}

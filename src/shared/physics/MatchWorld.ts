// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * A full BIOBUZZ match for the Drive Competition: up to four robots (two per alliance) on one TeleopWorld field, with the
 * match clock (one 1:30 driving period: players drive the whole match, no AUTO), robot-to-robot contact, every robot's intake and shooter,
 * and the score from the Competition Manual (Table 10-2, see the robot repo's game.md).
 *
 * Who drives what: each machine "controls" some robots (its own human robot; the lobby host also the AI bots) and
 * steps their drive from local input or a BotBrain. Robots it doesn't control follow the network (their owner's
 * reported pose, dead-reckoned with their last input in between). The host is the only one that fires shots, takes
 * pieces in and keeps the score; everyone else gets that from the host's snapshots. With no network (tests, a solo
 * match against bots) the one machine is host and controls everything.
 *
 * Pure: no DOM, no log, no network, so `npm run test:sim` can run whole matches.
 */

import { BotBrain } from "./BotBrain";
import {
  DEFAULT_TURRET,
  ShootingOptions,
  ShotSolution,
  TURRET_FAST_CLEAR_DEG,
  TURRET_ON_TARGET_DEG,
  TurretCalibration,
  aimYawDeg,
  computeSolution,
  fireShot,
  stepTurret,
  turretCalibrated
} from "./DriveShooting";
import {
  DEFAULT_DRIVETRAIN,
  DriveInput,
  DriveState,
  DrivetrainConfig,
  makeDriveState,
  resolveObstacles,
  resolveWalls,
  backToPose,
  robotCorners,
  stepDrive
} from "./DriveSim";
import { Alliance, BIOBUZZ, HiveCell, cellMouth, simToLogTranslation } from "./GamePresets";
import { FTC_FIELD } from "./PhysicsEngine";
import { POLLEN_RADIUS } from "./PiecePhysics";
import { RobotContact, resolveRobotContacts } from "./RobotCollisions";
import { ShotLabConfig, applyGamePreset } from "./ShotLab";
import { HOLD_LIMIT, PieceHolder, TeleopWorld, WorldSnapshot } from "./TeleopWorld";
import { Random } from "./vector";

const IN = 0.0254;

/**
 * Drive Competition matches skip AUTO (a robot driving itself takes the sticks away from its player) and are one 1:30 driving
 * period. Set AUTO_SECONDS / TRANSITION_SECONDS above 0 to bring an AUTO back (every robot then runs its BotBrain).
 */
export const AUTO_SECONDS = 0;
export const TRANSITION_SECONDS = 0;
export const TELEOP_SECONDS = 90;
/** Results stay up this long before the next match. */
export const POST_SECONDS = 12;
/** End-of-match PARK is shown (provisionally) in the last this-many seconds, like the endgame cue. */
const ENDGAME_SECONDS = 20;

/** Table 10-2. MINOR_FOUL is not in game.md: 5 is the usual FTC minor foul, check the manual before trusting it. */
export const MATCH_POINTS = { leave: 3, park: 5, tip: 20, cellBall: 1, garden: 1, minorFoul: 5 };
/** G421: an opponent held against the field for this long is a PIN. */
const PIN_SECONDS = 3;
const MAX_ROBOTS = 4;
const SUBSTEP = 0.005;
/** Closer to the wall than this counts as touching it (same as liveScore). */
const WALL_TOUCH = 1.5 * IN;
const PRECISE_CLEAR_RATE = 2.5;
const FAST_CLEAR_RATE = 6;
const FIRE_RATE = 3;
const SOLVE_PERIOD = 0.12;
/** Bots re-solve less often (each solve flies a few test shots, a few ms). */
const BOT_SOLVE_PERIOD = 0.2;
/** A CELL can only be scored from in front of its mouth and within this range (the solver never finds farther shots). */
const MAX_SHOT_RANGE = 2.8;

export type MatchPhase = "pregame" | "auto" | "transition" | "teleop" | "post";
export type ClearMode = "none" | "precise" | "fast";

export interface MatchInput extends DriveInput {
  fieldCentric: boolean;
  intake: boolean;
  reverse: boolean;
  shoot: boolean;
  clear: ClearMode;
}

export const IDLE_INPUT: MatchInput = {
  x: 0,
  y: 0,
  turn: 0,
  fieldCentric: true,
  intake: false,
  reverse: false,
  shoot: false,
  clear: "none"
};

export interface MatchRobot extends PieceHolder {
  slot: number;
  /** Network client id (bots: "bot-<slot>"). */
  id: string;
  /** What the robot is called on screen: its alliance and spot ("Red 1", "Blue 2"). Players have no names. */
  name: string;
  alliance: Alliance;
  bot: boolean;
  state: DriveState;
  input: MatchInput;
  clearMode: ClearMode;
  lastShotTime: number;
  burstIndex: number;
  shots: number;
  hits: number;
  solution: ShotSolution;
  lastSolveTime: number;
  /** The arc of this robot's last shot (log frame), for the 3D view's shot line. */
  lastShotTrail: [number, number, number][];
  /** Assessed at the end of AUTO / the match (null until then). */
  leave: boolean | null;
  autoPark: boolean | null;
  endPark: boolean | null;
  /** Touched a wall or field element in the last step. */
  touching: boolean;
  /** This robot's own drivetrain: a player's Drive Competition settings (bots: the team's RobotConstants defaults). */
  drivetrain: DrivetrainConfig;
  /** Robot CAD the player picked, by asset name ("" = the team CAD). Drawn where that model is installed. */
  model: string;
  /** Turret angle now (deg from straight ahead): it turns toward its aim at its own speed. */
  turretYaw: number;
  /** This robot's turret calibration (a player's Drive Competition Turret settings; bots: the team's). Not calibrated = fixed shooter. */
  turret: TurretCalibration;
  /** The AI that drives it (bots always; every robot during AUTO). Only on the machine that controls it. */
  brain?: BotBrain;
}

/** A shot in the air, as plain data so it can come from the host over the network. Times from the shot (s). */
export interface FlyingShot {
  id: number;
  owner: number;
  alliance: Alliance;
  cell: HiveCell;
  fireTime: number;
  hit: boolean;
  exitSpeed: number;
  robotSpeed: number;
  /** Flat [t, x, y, z, ...] in the sim frame, t from 0 at launch. */
  path: number[];
  /** When the result is known (it reaches the CELL mouth, or lands). */
  revealTime: number;
  final: [number, number, number];
  revealed?: boolean;
}

export interface MatchEvent {
  /** Robot it belongs to (-1 = the whole field, e.g. a TIP). */
  slot: number;
  text: string;
  good: boolean;
  time: number;
}

export interface AllianceScore {
  leavePark: number;
  hive: number;
  flower: number;
  garden: number;
  foul: number;
  total: number;
  tips: number;
  cellBalls: number;
}

export interface MatchScore {
  red: AllianceScore;
  blue: AllianceScore;
  phase: MatchPhase;
  /** Seconds left in the phase (AUTO / TELEOP clock), as the match display shows. */
  clock: number;
  final: boolean;
}

export interface RobotSnapshot {
  s: number;
  id: string;
  a: 0 | 1;
  b: 0 | 1;
  st: number[];
  held: number;
  nft: number;
  in: number[];
  cm: number;
  lv: number;
  ap: number;
  ep: number;
  sh: number;
  hi: number;
  tr: number[];
  /** Drivetrain (encodeDrivetrain). */
  dt: number[];
  /** Robot CAD name. */
  cad?: string;
  /** Turret angle (deg) and calibration [range, speed]. */
  ty?: number;
  tc?: number[];
}

export interface MatchSnapshot {
  t: number;
  phase: MatchPhase;
  ms: number;
  fouls: [number, number];
  finals: number[] | null;
  robots: RobotSnapshot[];
  world: WorldSnapshot;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const CLEAR_CODES: ClearMode[] = ["none", "precise", "fast"];
const triBool = (v: boolean | null) => (v === null ? -1 : v ? 1 : 0);
const fromTri = (v: number) => (v < 0 ? null : v > 0);

/** Two match start times are the same match (snapshots round it to 1 ms). */
export function sameMatchStart(a: unknown, b: number): boolean {
  return typeof a === "number" && Math.abs(a - b) < 0.01;
}

/** Starting spots, two per alliance: touching the alliance wall, out of the LOADING ZONE and clear of the FLOWER (G304). */
export function startPose(alliance: Alliance, index: number, config: DrivetrainConfig = DEFAULT_DRIVETRAIN) {
  const half = FTC_FIELD.halfX - backToPose(config) - 0.004;
  const y = (index === 0 ? 10 : -50) * IN;
  return alliance === "red" ? { x: -half, y, headingDeg: 0 } : { x: half, y: -y, headingDeg: 180 };
}

/** Which slot of its alliance a robot is (0 or 1), from the roster order. */
function allianceIndex(robots: MatchRobot[], robot: MatchRobot): number {
  return robots.filter((r) => r.alliance === robot.alliance && r.slot < robot.slot).length;
}

function touchingWall(state: { x: number; y: number; heading: number }, config: DrivetrainConfig): boolean {
  const limit = FTC_FIELD.halfX - WALL_TOUCH;
  return robotCorners(state, config).some((p) => Math.abs(p[0]) >= limit || Math.abs(p[1]) >= limit);
}

function inLoadingZone(state: { x: number; y: number; heading: number }, config: DrivetrainConfig, alliance: Alliance) {
  const zone = BIOBUZZ.zones.find((z) => z.kind === "loading" && z.alliance === alliance);
  if (zone === undefined) return false;
  const corners = robotCorners(state, config);
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  return (
    Math.max(...xs) >= zone.minX &&
    Math.min(...xs) <= zone.maxX &&
    Math.max(...ys) >= zone.minY &&
    Math.min(...ys) <= zone.maxY
  );
}

export function shotPathPosition(shot: FlyingShot, age: number): [number, number, number] | null {
  const p = shot.path;
  const n = p.length / 4;
  if (n === 0 || age >= p[(n - 1) * 4]) return null;
  if (age <= p[0]) return [p[1], p[2], p[3]];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p[mid * 4] <= age) lo = mid;
    else hi = mid;
  }
  const ta = p[lo * 4];
  const tb = p[hi * 4];
  const f = tb > ta ? (age - ta) / (tb - ta) : 0;
  return [
    p[lo * 4 + 1] + (p[hi * 4 + 1] - p[lo * 4 + 1]) * f,
    p[lo * 4 + 2] + (p[hi * 4 + 2] - p[lo * 4 + 2]) * f,
    p[lo * 4 + 3] + (p[hi * 4 + 3] - p[lo * 4 + 3]) * f
  ];
}

export class MatchWorld {
  world = new TeleopWorld();
  robots: MatchRobot[] = [];
  shots: FlyingShot[] = [];
  events: MatchEvent[] = [];
  /** Sim time (s); the host's clock once a snapshot has arrived. */
  time = 0;
  phase: MatchPhase = "pregame";
  /** Time AUTO began. */
  matchStart = 0;
  /** Foul points awarded to [red, blue]. */
  fouls: [number, number] = [0, 0];
  /** Final CELL balls and GARDEN balls [redCell, blueCell, redGarden, blueGarden], frozen at the end of TELEOP. */
  finals: number[] | null = null;
  /** True on the machine that fires shots, takes pieces in and keeps score (the lobby host). */
  authority = true;
  /** Robots this machine drives (its human robot; the host also the bots). */
  controlled = new Set<number>();
  drivetrain: DrivetrainConfig = { ...DEFAULT_DRIVETRAIN };
  shooting: ShootingOptions = { aim: "turret", autoSpeed: true, applyError: true };
  /** Called on the host for each shot it fires (the session sends it to everyone). */
  onShot: ((shot: FlyingShot) => void) | null = null;

  private base: ShotLabConfig;
  private configs: Record<Alliance, ShotLabConfig>;
  private rng: Random;
  private nextShotId = 1;
  private pinTimers = new Map<string, number>();
  private tipsSeen: [number, number] = [0, 0];

  constructor(base: ShotLabConfig, seed = Date.now() & 0xffffffff) {
    this.base = base;
    this.rng = new Random(seed);
    this.configs = { red: this.configFor("red"), blue: this.configFor("blue") };
  }

  setShotConfig(base: ShotLabConfig) {
    this.base = base;
  }

  private configFor(alliance: Alliance): ShotLabConfig {
    const config = { ...this.base, game: { ...this.base.game, alliance, upCell: this.world.upCell(alliance) } };
    return applyGamePreset(config);
  }

  /** Shot Lab setup aimed at an alliance's up CELL right now (refreshed every step). */
  shotConfig(alliance: Alliance): ShotLabConfig {
    return this.configs[alliance];
  }

  // -------------------------------------------------------------------------------------------
  // Roster
  // -------------------------------------------------------------------------------------------

  robot(slot: number): MatchRobot | undefined {
    return this.robots.find((r) => r.slot === slot);
  }

  /** The alliance with fewer robots (red first), for the next robot to join. */
  nextAlliance(): Alliance {
    const red = this.robots.filter((r) => r.alliance === "red").length;
    const blue = this.robots.filter((r) => r.alliance === "blue").length;
    return blue < red ? "blue" : "red";
  }

  freeSlot(): number {
    for (let s = 0; s < MAX_ROBOTS; s++) if (this.robot(s) === undefined) return s;
    return -1;
  }

  addRobot(
    id: string,
    bot: boolean,
    alliance: Alliance = this.nextAlliance(),
    slot = this.freeSlot(),
    drivetrain: DrivetrainConfig = this.drivetrain
  ) {
    if (slot < 0 || this.robots.length >= MAX_ROBOTS) return null;
    const robot: MatchRobot = {
      slot,
      id,
      name: "",
      alliance,
      bot,
      state: makeDriveState(0, 0, 0),
      input: { ...IDLE_INPUT },
      held: HOLD_LIMIT,
      nextFlowerTime: -Infinity,
      clearMode: "none",
      lastShotTime: -Infinity,
      burstIndex: 0,
      shots: 0,
      hits: 0,
      solution: { valid: false, exitSpeed: 0, turretYawDeg: 0, distance: 0 },
      lastSolveTime: -Infinity,
      lastShotTrail: [],
      leave: null,
      autoPark: null,
      endPark: null,
      touching: false,
      drivetrain: { ...drivetrain },
      model: "",
      turretYaw: 0,
      turret: { ...DEFAULT_TURRET }
    };
    this.robots.push(robot);
    this.robots.sort((a, b) => a.slot - b.slot);
    this.placeAtStart(robot);
    this.relabel();
    return robot;
  }

  removeRobot(slot: number) {
    this.robots = this.robots.filter((r) => r.slot !== slot);
    this.controlled.delete(slot);
    this.relabel();
  }

  /** Names every robot by alliance and spot ("Red 1", "Red 2", "Blue 1", ...). */
  relabel() {
    for (const robot of this.robots) {
      robot.name = (robot.alliance === "red" ? "Red " : "Blue ") + (allianceIndex(this.robots, robot) + 1);
    }
  }

  /** A human takes over a bot's robot (joining a match already running). */
  replaceBot(slot: number, id: string) {
    const robot = this.robot(slot);
    if (robot === undefined) return;
    robot.id = id;
    robot.bot = false;
    robot.brain = undefined;
    robot.input = { ...IDLE_INPUT };
    // Until their settings arrive the robot keeps the team's; their first input message brings their drivetrain
  }

  placeAtStart(robot: MatchRobot) {
    const start = startPose(robot.alliance, allianceIndex(this.robots, robot), robot.drivetrain);
    robot.state = { ...makeDriveState(start.x, start.y, start.headingDeg), time: this.time };
  }

  // -------------------------------------------------------------------------------------------
  // Match flow
  // -------------------------------------------------------------------------------------------

  /** Restocks the field, puts every robot on its start with 4 POLLEN, and starts AUTO. */
  /**
   * After a match: back to the waiting lobby for the next one. The bots leave (the empty spots are open to new players
   * again and bots fill them when the wait ends), the field is restocked and the players wait at their start spots.
   */
  backToLobby() {
    for (const robot of this.robots.filter((r) => r.bot)) this.removeRobot(robot.slot);
    this.world.reset();
    this.shots = [];
    this.fouls = [0, 0];
    this.finals = null;
    this.pinTimers.clear();
    this.tipsSeen = [0, 0];
    for (const robot of this.robots) {
      this.placeAtStart(robot);
      robot.held = HOLD_LIMIT;
      robot.clearMode = "none";
      robot.shots = 0;
      robot.hits = 0;
      robot.lastShotTrail = [];
      robot.leave = null;
      robot.autoPark = null;
      robot.endPark = null;
    }
    this.phase = "pregame";
    this.events.push({ slot: -1, text: "Next match · waiting for players", good: true, time: this.time });
  }

  startMatch() {
    this.world.reset();
    this.shots = [];
    this.fouls = [0, 0];
    this.finals = null;
    this.pinTimers.clear();
    this.tipsSeen = [0, 0];
    for (const robot of this.robots) {
      this.placeAtStart(robot);
      robot.held = HOLD_LIMIT;
      robot.nextFlowerTime = -Infinity;
      robot.clearMode = "none";
      robot.shots = 0;
      robot.hits = 0;
      robot.lastShotTrail = [];
      robot.leave = null;
      robot.autoPark = null;
      robot.endPark = null;
      robot.brain?.reset();
    }
    this.phase = AUTO_SECONDS > 0 ? "auto" : "teleop";
    this.matchStart = this.time;
    this.events.push({
      slot: -1,
      text: AUTO_SECONDS > 0 ? "AUTO · robots run themselves" : "GO! · 1:30 on the clock",
      good: true,
      time: this.time
    });
  }

  /** Seconds since AUTO began. */
  elapsed(): number {
    return this.time - this.matchStart;
  }

  /** Seconds left in TELEOP (or the whole match before it), for the bots' endgame planning. */
  teleopRemaining(): number {
    if (this.phase === "teleop") return AUTO_SECONDS + TRANSITION_SECONDS + TELEOP_SECONDS - this.elapsed();
    return this.phase === "pregame" ? Infinity : this.phase === "post" ? 0 : TELEOP_SECONDS;
  }

  autoRemaining(): number {
    return this.phase === "auto" ? AUTO_SECONDS - this.elapsed() : 0;
  }

  private advancePhase() {
    const e = this.elapsed();
    if (this.phase === "auto" && e >= AUTO_SECONDS) {
      for (const robot of this.robots) {
        robot.leave = !touchingWall(robot.state, robot.drivetrain);
        robot.autoPark = inLoadingZone(robot.state, robot.drivetrain, robot.alliance);
        robot.clearMode = "none";
      }
      this.phase = "transition";
      this.events.push({ slot: -1, text: "AUTO over · TELEOP in 8 s", good: true, time: this.time });
    } else if (this.phase === "transition" && e >= AUTO_SECONDS + TRANSITION_SECONDS) {
      this.phase = "teleop";
      this.events.push({ slot: -1, text: "TELEOP · drive!", good: true, time: this.time });
    } else if (this.phase === "teleop" && e >= AUTO_SECONDS + TRANSITION_SECONDS + TELEOP_SECONDS) {
      for (const robot of this.robots) robot.endPark = inLoadingZone(robot.state, robot.drivetrain, robot.alliance);
      this.finals = [
        this.world.upCellCount("red"),
        this.world.upCellCount("blue"),
        this.gardenCount("red"),
        this.gardenCount("blue")
      ];
      this.phase = "post";
      const score = this.score();
      const winner =
        score.red.total > score.blue.total ? "RED wins" : score.blue.total > score.red.total ? "BLUE wins" : "TIE";
      this.events.push({
        slot: -1,
        text: `Match over · ${winner} ${score.red.total} – ${score.blue.total}`,
        good: true,
        time: this.time
      });
    }
  }

  /** True once the results have been shown long enough for the next match. */
  postDone(): boolean {
    return this.phase === "post" && this.elapsed() >= AUTO_SECONDS + TRANSITION_SECONDS + TELEOP_SECONDS + POST_SECONDS;
  }

  /**
   * Robots may move only while the match is on: not in the lobby before it officially starts (robots wait on their start
   * spots, like G404), not in the transition, not after the match. Intake and shooter are locked out too.
   */
  canMove(): boolean {
    return this.phase === "auto" || this.phase === "teleop";
  }

  // -------------------------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------------------------

  /**
   * Advances the match by `dt`. `localInput` drives the robots in `controlled` that are human; bots (and every controlled
   * robot during AUTO) use their BotBrain.
   */
  step(dt: number, localInput: Map<number, MatchInput> = new Map()) {
    if (dt <= 0) return;
    this.configs = { red: this.configFor("red"), blue: this.configFor("blue") };

    // Inputs for the robots this machine drives
    for (const robot of this.robots) {
      if (!this.controlled.has(robot.slot)) continue;
      const auto = this.phase === "auto";
      if (robot.bot || auto) {
        if (robot.brain === undefined) robot.brain = new BotBrain(robot.slot, (this.rng.next() * 1e9) | 0);
        robot.input = robot.brain.think(this, robot, dt);
      } else {
        robot.input = localInput.get(robot.slot) ?? { ...IDLE_INPUT };
      }
    }
    if (!this.canMove()) for (const robot of this.robots) robot.input = { ...IDLE_INPUT };

    this.stepDrives(dt);
    this.time += dt;
    // Turrets turn toward their aim (the solver's lead when there's a shot, else straight at the CELL)
    for (const robot of this.robots) {
      const want = aimYawDeg(this.configs[robot.alliance], robot.state, robot.solution);
      robot.turretYaw = stepTurret(robot.turretYaw, want, robot.turret, dt);
    }

    // Field: HIVEs, loose pieces pushed by every robot
    const bodies = this.robots.map((r) => ({
      x: r.state.x,
      y: r.state.y,
      heading: r.state.heading,
      vx: r.state.vx,
      vy: r.state.vy,
      omega: r.state.omega,
      wedgesSolid: !(r.input.intake && r.held < HOLD_LIMIT)
    }));
    this.world.updateBodies(dt, bodies);
    this.watchTips();

    if (this.authority) {
      for (const robot of this.robots) {
        this.runIntake(robot);
        this.runShooter(robot);
      }
    }
    this.flyShots();
    if (this.world.free.length > 90) this.world.free = this.world.free.slice(-90);
    if (this.authority) this.advancePhase();
    if (this.events.length > 40) this.events = this.events.slice(-40);
  }

  /** Every robot's drive in 5 ms substeps, with robot-robot contact after each, then the walls and field elements again. */
  private stepDrives(dt: number) {
    const obstacles = BIOBUZZ.obstacles;
    const steps = Math.max(1, Math.ceil(dt / SUBSTEP));
    const h = dt / steps;
    const configs = this.robots.map((robot) => robot.drivetrain);
    const touched = this.robots.map(() => false);
    const contactSeen: RobotContact[] = [];
    for (let i = 0; i < steps; i++) {
      const states = this.robots.map((robot) => {
        const input = robot.input;
        return stepDrive(robot.state, input, robot.drivetrain, input.fieldCentric, h, FTC_FIELD, obstacles);
      });
      states.forEach((s, k) => (touched[k] = touched[k] || s.wallContact));
      const contacts = resolveRobotContacts(states, configs);
      if (contacts.length > 0) {
        contactSeen.push(...contacts);
        for (const c of contacts) {
          for (const k of [c.a, c.b]) {
            const pushed = resolveWalls(resolveObstacles(states[k], configs[k], obstacles), configs[k]);
            touched[k] = touched[k] || pushed.wallContact;
            states[k] = pushed;
          }
        }
      }
      states.forEach((s, k) => (this.robots[k].state = s));
    }
    this.robots.forEach((r, k) => (r.touching = touched[k]));
    if (this.authority) this.watchPins(contactSeen, dt);
  }

  /** G421 PIN: a robot held against the field by an opponent, barely moving, for 3 s: a foul for the pinned alliance. */
  private watchPins(contacts: RobotContact[], dt: number) {
    if (this.phase !== "teleop" && this.phase !== "auto") return;
    const active = new Set<string>();
    for (const c of contacts) {
      const a = this.robots[c.a];
      const b = this.robots[c.b];
      if (a === undefined || b === undefined || a.alliance === b.alliance) continue;
      for (const [victim, pinner] of [
        [a, b],
        [b, a]
      ]) {
        if (!victim.touching || Math.hypot(victim.state.vx, victim.state.vy) > 0.12) continue;
        const key = pinner.slot + ">" + victim.slot;
        if (active.has(key)) continue;
        active.add(key);
        const held = (this.pinTimers.get(key) ?? 0) + dt;
        if (held >= PIN_SECONDS) {
          this.fouls[victim.alliance === "red" ? 0 : 1] += MATCH_POINTS.minorFoul;
          this.events.push({ slot: pinner.slot, text: "PIN foul · " + pinner.name, good: false, time: this.time });
          this.pinTimers.set(key, 0);
        } else this.pinTimers.set(key, held);
      }
    }
    for (const key of [...this.pinTimers.keys()]) if (!active.has(key)) this.pinTimers.delete(key);
  }

  private watchTips() {
    this.world.hives.forEach((hive, i) => {
      if (hive.tips > this.tipsSeen[i]) {
        this.tipsSeen[i] = hive.tips;
        if (this.phase !== "pregame")
          this.events.push({
            slot: -1,
            text: "HIVE TIP · " + hive.alliance.toUpperCase() + " +20",
            good: true,
            time: this.time
          });
      }
    });
  }

  private runIntake(robot: MatchRobot) {
    const input = robot.input;
    if (input.intake) robot.clearMode = "none";
    if (!this.canMove()) return;
    // POLLEN never leave a robot except by being shot: `reverse` (older clients may still send it) does nothing
    if (!input.intake) return;
    const result = this.world.intake(robot.state, this.time, robot);
    if (result.floor > 0 || result.flower >= 0) {
      this.events.push({
        slot: robot.slot,
        text: (result.flower >= 0 ? "FLOWER pickup" : "Picked up") + " · holding " + robot.held + " / " + HOLD_LIMIT,
        good: true,
        time: this.time
      });
    }
  }

  /** Shooting options for a robot: a calibrated turret auto-aims, otherwise it's a fixed shooter (aim the robot). */
  optionsFor(robot: MatchRobot): ShootingOptions {
    return { ...this.shooting, aim: turretCalibrated(robot.turret) ? "turret" : "fixed" };
  }

  /** Cheap test before the solver: in front of the up CELL's mouth and in range. */
  private couldScore(robot: MatchRobot): boolean {
    const mouth = cellMouth(robot.alliance, this.world.upCell(robot.alliance));
    const nl = Math.hypot(mouth.normal[0], mouth.normal[1]) || 1;
    const dx = robot.state.x - mouth.center[0];
    const dy = robot.state.y - mouth.center[1];
    const ahead = (dx * mouth.normal[0] + dy * mouth.normal[1]) / nl;
    return ahead > 0.15 && Math.hypot(dx, dy) < MAX_SHOT_RANGE;
  }

  private runShooter(robot: MatchRobot) {
    if (robot.input.clear !== "none") robot.clearMode = robot.input.clear;
    const config = this.configs[robot.alliance];
    const period = robot.bot ? BOT_SOLVE_PERIOD : SOLVE_PERIOD;
    if (this.time - robot.lastSolveTime > period) {
      robot.lastSolveTime = this.time;
      const distance = Math.hypot(config.target.x - robot.state.x, config.target.y - robot.state.y);
      // Only solve when it matters: holding POLLEN (humans always, for the aim line) and somewhere a shot is possible
      robot.solution =
        (robot.held > 0 || !robot.bot) && this.couldScore(robot)
          ? computeSolution(config, robot.state, this.optionsFor(robot))
          : { valid: false, exitSpeed: 0, turretYawDeg: robot.solution.turretYawDeg, distance };
    }
    if (!this.canMove()) return;
    const clearing = robot.clearMode !== "none";
    const rate =
      robot.clearMode === "fast" ? FAST_CLEAR_RATE : robot.clearMode === "precise" ? PRECISE_CLEAR_RATE : FIRE_RATE;
    if ((robot.input.shoot || clearing) && robot.held > 0 && this.time - robot.lastShotTime >= 1 / rate) {
      // A turret fires once it has swung onto its aim (a fast clear doesn't wait as long)
      const turret = turretCalibrated(robot.turret);
      const tolerance = robot.clearMode === "fast" ? TURRET_FAST_CLEAR_DEG : TURRET_ON_TARGET_DEG;
      const onTarget =
        !turret || Math.abs(robot.turretYaw - aimYawDeg(config, robot.state, robot.solution)) <= tolerance;
      if ((robot.clearMode !== "precise" || robot.solution.valid) && onTarget) this.fire(robot, config);
    }
    if (robot.clearMode !== "none" && robot.held === 0) robot.clearMode = "none";
  }

  private fire(robot: MatchRobot, config: ShotLabConfig) {
    robot.burstIndex = this.time - robot.lastShotTime < 1.0 ? robot.burstIndex + 1 : 0;
    const options = this.optionsFor(robot);
    const solved = computeSolution(config, robot.state, options);
    // The ball leaves where the turret really points
    const solution = turretCalibrated(robot.turret) ? { ...solved, turretYawDeg: robot.turretYaw } : solved;
    robot.solution = solution;
    const state = { ...robot.state, time: this.time };
    // The ball flies against the HIVE bars where they are now
    const flyConfig = { ...config, game: { ...config.game, hiveAngles: this.world.hiveAngles() } };
    const shot = fireShot(flyConfig, state, options, solution, this.rng, this.nextShotId++, robot.burstIndex);
    const samples = shot.trajectory.samples;
    const t0 = samples.length > 0 ? samples[0].time : 0;
    // Every other sample (1/60 s) is plenty for drawing and small to send
    const path: number[] = [];
    samples.forEach((sample, i) => {
      if (i % 2 === 0 || i === samples.length - 1)
        path.push(r3(sample.time - t0), r3(sample.position[0]), r3(sample.position[1]), r3(sample.position[2]));
    });
    const reveal = (shot.trajectory.target?.time ?? shot.trajectory.landing?.time ?? Infinity) - t0;
    const finalPos = shot.trajectory.finalState.position;
    const flying: FlyingShot = {
      id: shot.id,
      owner: robot.slot,
      alliance: robot.alliance,
      cell: this.world.upCell(robot.alliance),
      fireTime: this.time,
      hit: shot.hit,
      exitSpeed: r3(shot.exitSpeed),
      robotSpeed: r3(shot.robotSpeed),
      path,
      revealTime: isFinite(reveal) ? r3(reveal) : path[path.length - 4] ?? 0,
      final: [r3(finalPos[0]), r3(finalPos[1]), r3(finalPos[2])]
    };
    robot.held--;
    robot.shots++;
    robot.lastShotTime = this.time;
    this.addShot(flying);
    this.onShot?.(flying);
  }

  /** A shot from the host (or this machine's own). */
  addShot(shot: FlyingShot) {
    if (this.shots.some((s) => s.id === shot.id && s.owner === shot.owner)) return;
    this.shots.push({ ...shot, revealed: false });
    const robot = this.robot(shot.owner);
    if (robot !== undefined) {
      const end = shot.revealTime + 0.05;
      const trail: [number, number, number][] = [];
      for (let i = 0; i < shot.path.length; i += 4 * 4) {
        if (shot.path[i] > end) break;
        trail.push(simToLogTranslation([shot.path[i + 1], shot.path[i + 2], shot.path[i + 3]]));
      }
      robot.lastShotTrail = trail;
    }
  }

  /** Pieces in the air: a hit glides into the CELL (and weighs on the bar), a miss becomes a loose piece where it stops. */
  private flyShots() {
    for (const shot of this.shots) {
      const age = this.time - shot.fireTime;
      if (!shot.revealed && age >= shot.revealTime) {
        shot.revealed = true;
        const robot = this.robot(shot.owner);
        if (shot.hit) {
          // Into the CELL that faced up when it was fired (where the shot was aimed)
          const crossing = shotPathPosition(shot, age) ?? shotPathPosition(shot, Math.max(0, age - 0.02));
          this.world.addToCell(shot.alliance, shot.cell, "pollen", crossing ?? undefined);
          if (robot !== undefined && this.authority) robot.hits++;
        }
        this.events.push({
          slot: shot.owner,
          text:
            (shot.hit ? "Hit" : "Miss") +
            " · " +
            shot.exitSpeed.toFixed(2) +
            " m/s" +
            (shot.robotSpeed > 0.1 ? " · moving" : ""),
          good: shot.hit,
          time: this.time
        });
      }
    }
    const keep: FlyingShot[] = [];
    for (const shot of this.shots) {
      if (shot.revealed && shot.hit) continue;
      if (shot.revealed && shotPathPosition(shot, this.time - shot.fireTime) === null) {
        const [x, y] = shot.final;
        if (Math.abs(x) <= FTC_FIELD.halfX && Math.abs(y) <= FTC_FIELD.halfY) this.world.addFloorPiece(x, y);
        continue;
      }
      keep.push(shot);
    }
    this.shots = keep;
  }

  /** POLLEN in the air now (sim frame). */
  flightPositions(): [number, number, number][] {
    return this.shots
      .map((shot) => shotPathPosition(shot, this.time - shot.fireTime))
      .filter((p): p is [number, number, number] => p !== null);
  }

  // -------------------------------------------------------------------------------------------
  // Score
  // -------------------------------------------------------------------------------------------

  /** Loose POLLEN resting in an alliance's GARDEN (1 point each at the end, whoever put them there). */
  gardenCount(alliance: Alliance): number {
    const zone = BIOBUZZ.zones.find((z) => z.kind === "garden" && z.alliance === alliance);
    if (zone === undefined) return 0;
    const r = POLLEN_RADIUS;
    return this.world.free.filter(
      (p) =>
        p.z < r + 0.02 && p.x >= zone.minX - r && p.x <= zone.maxX + r && p.y >= zone.minY - r && p.y <= zone.maxY + r
    ).length;
  }

  /**
   * The score as the match display shows it now. Like the AUTO scoreboard, LEAVE / PARK are provisional (what they'd be
   * if the period ended now) until assessed; CELL and GARDEN balls count what is there now until the match ends.
   */
  score(): MatchScore {
    const e = this.elapsed();
    const inMatch = this.phase !== "pregame";
    const endgame = this.phase === "teleop" && this.teleopRemaining() <= ENDGAME_SECONDS;
    const side = (alliance: Alliance, index: 0 | 1): AllianceScore => {
      let leavePark = 0;
      if (inMatch) {
        for (const robot of this.robots.filter((r) => r.alliance === alliance)) {
          const leave = robot.leave ?? (this.phase === "auto" ? !touchingWall(robot.state, robot.drivetrain) : false);
          const autoPark =
            robot.autoPark ?? (this.phase === "auto" ? inLoadingZone(robot.state, robot.drivetrain, alliance) : false);
          const endPark = robot.endPark ?? (endgame ? inLoadingZone(robot.state, robot.drivetrain, alliance) : false);
          leavePark +=
            (leave ? MATCH_POINTS.leave : 0) + (autoPark ? MATCH_POINTS.park : 0) + (endPark ? MATCH_POINTS.park : 0);
        }
      }
      const tips = inMatch ? this.world.hive(alliance).tips : 0;
      const cellBalls = !inMatch ? 0 : this.finals !== null ? this.finals[index] : this.world.upCellCount(alliance);
      const gardenBalls = !inMatch ? 0 : this.finals !== null ? this.finals[2 + index] : this.gardenCount(alliance);
      // The 3 staged NECTAR start in the up CELL: they only count once TELEOP has started
      const cellPoints = this.phase === "auto" || this.phase === "transition" ? 0 : cellBalls * MATCH_POINTS.cellBall;
      const gardenPoints = this.phase === "auto" || this.phase === "transition" ? 0 : gardenBalls * MATCH_POINTS.garden;
      const hive = tips * MATCH_POINTS.tip + cellPoints;
      const foul = this.fouls[index];
      return {
        leavePark,
        hive,
        flower: 0,
        garden: gardenPoints,
        foul,
        total: leavePark + hive + gardenPoints + foul,
        tips,
        cellBalls
      };
    };
    let clock = 0;
    if (this.phase === "auto") clock = AUTO_SECONDS - e;
    else if (this.phase === "transition") clock = AUTO_SECONDS + TRANSITION_SECONDS - e;
    else if (this.phase === "teleop") clock = this.teleopRemaining();
    return {
      red: side("red", 0),
      blue: side("blue", 1),
      phase: this.phase,
      clock: Math.max(0, clock),
      final: this.phase === "post"
    };
  }

  // -------------------------------------------------------------------------------------------
  // Network
  // -------------------------------------------------------------------------------------------

  toSnapshot(): MatchSnapshot {
    return {
      t: r3(this.time),
      phase: this.phase,
      ms: r3(this.matchStart),
      fouls: [...this.fouls] as [number, number],
      finals: this.finals,
      robots: this.robots.map((r) => this.robotSnapshot(r)),
      world: this.world.toSnapshot()
    };
  }

  robotSnapshot(r: MatchRobot): RobotSnapshot {
    const s = r.state;
    return {
      s: r.slot,
      id: r.id,
      a: r.alliance === "red" ? 0 : 1,
      b: r.bot ? 1 : 0,
      st: [
        r3(s.x),
        r3(s.y),
        r3(s.heading),
        r3(s.vx),
        r3(s.vy),
        r3(s.omega),
        r3(isFinite(s.batteryRest) ? s.batteryRest : -1)
      ],
      held: r.held,
      nft: isFinite(r.nextFlowerTime) ? r3(r.nextFlowerTime) : -1e9,
      in: encodeInput(r.input),
      cm: CLEAR_CODES.indexOf(r.clearMode),
      lv: triBool(r.leave),
      ap: triBool(r.autoPark),
      ep: triBool(r.endPark),
      sh: r.shots,
      hi: r.hits,
      tr: [r3(r.solution.distance), r.solution.valid ? 1 : 0, r3(r.solution.turretYawDeg), r3(r.solution.exitSpeed)],
      dt: encodeDrivetrain(r.drivetrain),
      cad: r.model,
      ty: r3(r.turretYaw),
      tc: [r.turret.rangeDeg, r.turret.speedDegPerSec]
    };
  }

  /**
   * Takes the host's state. Robots this machine drives keep their own pose (the host follows ours), everything else
   * (pieces, HIVEs, other robots, held counts, score, clock) becomes the host's.
   */
  applySnapshot(snap: MatchSnapshot) {
    // In the lobby wait and when a new match has started, our own robot takes the host's pose too: the host put every
    // robot on its start spot (and robots can't move in the lobby anyway)
    const hostPose = !sameMatchStart(snap.ms, this.matchStart) || snap.phase === "pregame";
    this.time = snap.t;
    this.phase = snap.phase;
    this.matchStart = snap.ms;
    this.fouls = [...snap.fouls] as [number, number];
    this.finals = snap.finals;
    this.world.applySnapshot(snap.world);
    this.tipsSeen = [this.world.hives[0].tips, this.world.hives[1].tips];
    const slots = new Set(snap.robots.map((r) => r.s));
    this.robots = this.robots.filter((r) => slots.has(r.slot));
    for (const rs of snap.robots) {
      let robot = this.robot(rs.s);
      if (robot === undefined) {
        robot = this.addRobot(rs.id, rs.b === 1, rs.a === 0 ? "red" : "blue", rs.s) ?? undefined;
        if (robot === undefined) continue;
      }
      robot.id = rs.id;
      robot.alliance = rs.a === 0 ? "red" : "blue";
      robot.bot = rs.b === 1;
      robot.held = rs.held;
      robot.nextFlowerTime = rs.nft;
      robot.clearMode = CLEAR_CODES[rs.cm] ?? "none";
      robot.leave = fromTri(rs.lv);
      robot.autoPark = fromTri(rs.ap);
      robot.endPark = fromTri(rs.ep);
      robot.shots = rs.sh;
      robot.hits = rs.hi;
      robot.solution = { distance: rs.tr[0], valid: rs.tr[1] === 1, turretYawDeg: rs.tr[2], exitSpeed: rs.tr[3] };
      // Our own robot keeps our settings; everyone else's come from the host
      if (!this.controlled.has(rs.s) && Array.isArray(rs.dt)) robot.drivetrain = decodeDrivetrain(rs.dt);
      if (!this.controlled.has(rs.s)) {
        robot.model = cleanModelName(rs.cad);
        if (typeof rs.ty === "number" && isFinite(rs.ty)) robot.turretYaw = rs.ty;
        robot.turret = decodeTurret(rs.tc);
      }
      if (!this.controlled.has(rs.s)) {
        this.setRobotState(robot, rs.st);
        robot.input = decodeInput(rs.in);
      } else if (hostPose) {
        this.setRobotState(robot, rs.st);
        robot.state = { ...robot.state, vx: 0, vy: 0, omega: 0 };
      }
    }
    this.relabel();
  }

  /** Pose + velocity from the network (a remote robot, or a client reporting its own robot to the host). */
  setRobotState(robot: MatchRobot, st: number[]) {
    robot.state = {
      ...robot.state,
      x: st[0],
      y: st[1],
      heading: st[2],
      vx: st[3],
      vy: st[4],
      omega: st[5],
      batteryRest: st[6] > 0 ? st[6] : robot.state.batteryRest
    };
  }
}

/** A turret calibration from the network, kept to sane values ([range deg, speed deg/s]; 0 = not calibrated). */
export function decodeTurret(a: unknown): TurretCalibration {
  const v = Array.isArray(a) ? a : [];
  const num = (x: unknown, fallback: number, max: number) =>
    typeof x === "number" && isFinite(x) ? Math.max(0, Math.min(max, x)) : fallback;
  return {
    rangeDeg: num(v[0], DEFAULT_TURRET.rangeDeg, 180),
    speedDegPerSec: num(v[1], DEFAULT_TURRET.speedDegPerSec, 2000)
  };
}

/** A robot CAD name from the network: plain text, short ("" = the team CAD). Only ever compared to installed asset names. */
export function cleanModelName(name: unknown): string {
  return typeof name === "string"
    ? name
        .replace(/[\u0000-\u001f<>"'`]/g, "")
        .trim()
        .slice(0, 80)
    : "";
}

const DRIVETRAIN_TYPES: DrivetrainConfig["type"][] = ["mecanum", "swerve", "tank"];

/** A drivetrain as a short number array for the network. */
export function encodeDrivetrain(d: DrivetrainConfig): number[] {
  return [
    Math.max(0, DRIVETRAIN_TYPES.indexOf(d.type)),
    d.maxSpeed,
    d.maxAccel,
    d.maxTurnRateDeg,
    d.maxTurnAccelDeg,
    d.strafeEfficiency,
    d.length,
    d.width,
    d.trackWidth,
    d.wheelBase,
    d.batteryVolts,
    d.nominalVolts,
    d.batterySagVolts,
    d.batteryDrainVoltsPerMin,
    d.brakeDecel ?? d.maxAccel,
    d.frameOffset ?? 0
  ].map(r3);
}

/**
 * Reads a drivetrain from the network, kept inside the Drive Competition form's limits (a bad or hostile value can't make a robot
 * 10 m wide or 50 m/s fast). Anything missing comes from the team defaults.
 */
export function decodeDrivetrain(a: unknown): DrivetrainConfig {
  const v = Array.isArray(a) ? a : [];
  const d = DEFAULT_DRIVETRAIN;
  const num = (i: number, fallback: number, min: number, max: number) => {
    const x = v[i];
    return typeof x === "number" && isFinite(x) ? Math.max(min, Math.min(max, x)) : fallback;
  };
  const length = num(6, d.length, 0.15, 0.6);
  const width = num(7, d.width, 0.15, 0.6);
  return {
    type: DRIVETRAIN_TYPES[num(0, 0, 0, 2) | 0] ?? d.type,
    maxSpeed: num(1, d.maxSpeed, 0.1, 6),
    maxAccel: num(2, d.maxAccel, 0.5, 20),
    maxTurnRateDeg: num(3, d.maxTurnRateDeg, 10, 1440),
    maxTurnAccelDeg: num(4, d.maxTurnAccelDeg, 50, 20000),
    strafeEfficiency: num(5, d.strafeEfficiency, 0.3, 1),
    length,
    width,
    trackWidth: num(8, d.trackWidth, 0.05, width),
    wheelBase: num(9, d.wheelBase, 0.05, length),
    batteryVolts: num(10, d.batteryVolts, 9, 14),
    nominalVolts: num(11, d.nominalVolts, 9, 14),
    batterySagVolts: num(12, d.batterySagVolts, 0, 4),
    batteryDrainVoltsPerMin: num(13, d.batteryDrainVoltsPerMin, 0, 3),
    brakeDecel: num(14, d.brakeDecel ?? d.maxAccel, 0.5, 20),
    frameOffset: num(15, d.frameOffset ?? 0, -length / 2 + 0.05, length / 2 - 0.05)
  };
}

export function encodeInput(input: MatchInput): number[] {
  const flags =
    (input.fieldCentric ? 1 : 0) |
    (input.intake ? 2 : 0) |
    (input.reverse ? 4 : 0) |
    (input.shoot ? 8 : 0) |
    (CLEAR_CODES.indexOf(input.clear) << 4);
  return [r3(input.x), r3(input.y), r3(input.turn), flags];
}

export function decodeInput(a: number[]): MatchInput {
  const clamp = (v: unknown) => (typeof v === "number" && isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
  const flags = typeof a?.[3] === "number" ? a[3] : 0;
  return {
    x: clamp(a?.[0]),
    y: clamp(a?.[1]),
    turn: clamp(a?.[2]),
    fieldCentric: (flags & 1) !== 0,
    intake: (flags & 2) !== 0,
    reverse: (flags & 4) !== 0,
    shoot: (flags & 8) !== 0,
    clear: CLEAR_CODES[(flags >> 4) & 3] ?? "none"
  };
}

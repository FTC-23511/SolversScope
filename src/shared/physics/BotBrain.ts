// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The AI driver for Drive Competition match bots. Built to play like people, not like a script:
 *
 * - A personality per bot, re-rolled every match (pace, reaction time, how many POLLEN it holds before shooting, favourite
 *   shooting range, whether it shoots on the move, risk around opponents, defense, strafing vs turn-and-drive, the side
 *   of the field it drifts to, how early it parks). Two bots never play the same, and mirror-image starts don't give
 *   mirror-image matches.
 * - Utility-based choices: every half second or so it values each option in points per second (a floor ball, a cluster,
 *   a FLOWER stack, an opponent's GARDEN ball, a missed shot it can catch where it will land, a shooting spot, marking a
 *   loaded opponent, parking) and picks by softmax (usually the best, sometimes the second best, like a person), with
 *   commitment: it only drops its plan for something clearly better. On a change of mind it hesitates for its reaction
 *   time.
 * - Teamwork: teammates see each other's claims and skip them; crowds cost time; each drifts to its own side.
 * - Shooting: picks among the solver's valid spots near its favourite range (softmax over the five best), settles for
 *   its line-up time, fires on the move if its style allows and the turret has a solution, holds fire while its HIVE
 *   tips, moves on from a spot that stops working.
 * - Defense: a defender gets between a loaded opponent and its CELL mouth, and backs off before a PIN (G421).
 * - Driving: A* on a field grid (frame bars and FLOWER feet solid, robots costly), smoothed with Chaikin corner
 *   cutting and followed by pure pursuit, so it drives curves; it slows into bends and to stop; Ornstein-Uhlenbeck
 *   wobble on the stick; it sidesteps robots in the way. Stuck (not moving or turning while trying) -> it backs off,
 *   turns, re-plans and gives up on that target for a while.
 *
 * Pure (no DOM): `npm run test:sim` plays whole bot matches.
 */

import { computeSolution } from "./DriveShooting";
import { effectiveMaxSpeed, makeDriveState } from "./DriveSim";
import { Alliance, BIOBUZZ, HiveCell, cellMouth } from "./GamePresets";
import type { MatchInput, MatchRobot, MatchWorld } from "./MatchWorld";
import { FTC_FIELD } from "./PhysicsEngine";
import { POLLEN_RADIUS } from "./PiecePhysics";
import { FLOWER_SITES, HOLD_LIMIT } from "./TeleopWorld";

const IN = 0.0254;
const HALF = FTC_FIELD.halfX;
const CELL = 0.08;
const N = Math.ceil((2 * HALF) / CELL);
/** Obstacles grow by this much in the grid (robot half-width plus a little), walls by a bit less (the robot may touch). */
const INFLATE = 0.27;
const WALL_INFLATE = 0.215;
/** Intake mouth centre ahead of the robot centre (TeleopWorld INTAKE_MOUTH_FORWARD_IN). */
const MOUTH_FORWARD = 6.8 * IN;
/** Robot centre in front of a FLOWER when its wedge tip is in the bottom opening (WEDGE_TIP_FORWARD_IN + 0.5 in). */
const FLOWER_STANDOFF = 13.7 * IN;
const CRUISE = 1.25;
const DECEL = 2.4;

type Target =
  | { kind: "ball"; x: number; y: number; since: number; face: number }
  | { kind: "miss"; shot: number; x: number; y: number; since: number }
  | { kind: "flower"; index: number; since: number }
  | { kind: "spot"; x: number; y: number; since: number }
  | { kind: "park"; x: number; y: number; since: number }
  | { kind: "defend"; slot: number; since: number };

/** Points a ball in a CELL is worth at the end (Table 10-2), the unit the bots value things in. */
const MATCH_CELL_POINTS = 2;

const IDLE: MatchInput = {
  x: 0,
  y: 0,
  turn: 0,
  fieldCentric: true,
  intake: false,
  reverse: false,
  shoot: false,
  clear: "none"
};

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

// ---------------------------------------------------------------------------------------------
// Navigation grid (shared by every bot)
// ---------------------------------------------------------------------------------------------

let staticBlocked: Uint8Array | null = null;

function cellCenter(i: number): number {
  return -HALF + (i + 0.5) * CELL;
}

function toCell(v: number): number {
  return Math.max(0, Math.min(N - 1, Math.floor((v + HALF) / CELL)));
}

function blockedGrid(): Uint8Array {
  if (staticBlocked !== null) return staticBlocked;
  const grid = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = cellCenter(i);
      const y = cellCenter(j);
      let blocked = Math.abs(x) > HALF - WALL_INFLATE || Math.abs(y) > HALF - WALL_INFLATE;
      for (const o of BIOBUZZ.obstacles) {
        if (x > o.minX - INFLATE && x < o.maxX + INFLATE && y > o.minY - INFLATE && y < o.maxY + INFLATE)
          blocked = true;
      }
      grid[j * N + i] = blocked ? 1 : 0;
    }
  }
  staticBlocked = grid;
  return grid;
}

function isBlocked(x: number, y: number): boolean {
  return blockedGrid()[toCell(y) * N + toCell(x)] === 1;
}

/** Straight line clear of the inflated obstacles. */
function lineOfSight(ax: number, ay: number, bx: number, by: number): boolean {
  const d = Math.hypot(bx - ax, by - ay);
  const steps = Math.max(1, Math.ceil(d / (CELL * 0.5)));
  for (let k = 1; k < steps; k++) {
    const t = k / steps;
    if (isBlocked(ax + (bx - ax) * t, ay + (by - ay) * t)) return false;
  }
  return true;
}

/** Nearest free cell centre to a point (the robot may be pushed into an inflated area). */
function nearestFree(x: number, y: number): [number, number] {
  if (!isBlocked(x, y)) return [x, y];
  const ci = toCell(x);
  const cj = toCell(y);
  const grid = blockedGrid();
  for (let r = 1; r < N; r++) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (let j = cj - r; j <= cj + r; j++) {
      for (let i = ci - r; i <= ci + r; i++) {
        if (i < 0 || j < 0 || i >= N || j >= N) continue;
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || grid[j * N + i] === 1) continue;
        const d = Math.hypot(cellCenter(i) - x, cellCenter(j) - y);
        if (d < bestD) {
          bestD = d;
          best = [cellCenter(i), cellCenter(j)];
        }
      }
    }
    if (best !== null) return best;
  }
  return [x, y];
}

/** A* from a to b; other robots are expensive (not walls, so a path always exists). Returns string-pulled waypoints. */
export function planPath(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  avoid: { x: number; y: number }[] = []
): [number, number][] {
  const grid = blockedGrid();
  const [sx, sy] = nearestFree(ax, ay);
  const [gx, gy] = nearestFree(bx, by);
  const start = toCell(sy) * N + toCell(sx);
  const goal = toCell(gy) * N + toCell(gx);
  const extra = new Float32Array(N * N);
  for (const r of avoid) {
    const ri = toCell(r.x);
    const rj = toCell(r.y);
    const reach = Math.ceil(0.5 / CELL);
    for (let j = rj - reach; j <= rj + reach; j++) {
      for (let i = ri - reach; i <= ri + reach; i++) {
        if (i < 0 || j < 0 || i >= N || j >= N) continue;
        const d = Math.hypot(cellCenter(i) - r.x, cellCenter(j) - r.y);
        if (d < 0.5) extra[j * N + i] += (0.5 - d) * 40;
      }
    }
  }
  const g = new Float32Array(N * N).fill(Infinity);
  const came = new Int32Array(N * N).fill(-1);
  const closed = new Uint8Array(N * N);
  const heap: [number, number][] = [];
  const push = (f: number, k: number) => {
    heap.push([f, k]);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p][0] <= heap[c][0]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let c = 0;
      for (;;) {
        const l = 2 * c + 1;
        const r = l + 1;
        let m = c;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]];
        c = m;
      }
    }
    return top;
  };
  const gi = goal % N;
  const gj = Math.floor(goal / N);
  const h = (k: number) => {
    const dx = Math.abs((k % N) - gi);
    const dy = Math.abs(Math.floor(k / N) - gj);
    return (Math.max(dx, dy) + 0.4142 * Math.min(dx, dy)) * CELL;
  };
  g[start] = 0;
  push(h(start), start);
  while (heap.length > 0) {
    const [, k] = pop();
    if (closed[k]) continue;
    closed[k] = 1;
    if (k === goal) break;
    const ki = k % N;
    const kj = Math.floor(k / N);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (di === 0 && dj === 0) continue;
        const i = ki + di;
        const j = kj + dj;
        if (i < 0 || j < 0 || i >= N || j >= N) continue;
        const n = j * N + i;
        if (grid[n] === 1 || closed[n]) continue;
        // No cutting corners past a blocked cell
        if (di !== 0 && dj !== 0 && (grid[kj * N + i] === 1 || grid[j * N + ki] === 1)) continue;
        const cost = g[k] + (di !== 0 && dj !== 0 ? 1.4142 : 1) * CELL * (1 + extra[n]);
        if (cost < g[n]) {
          g[n] = cost;
          came[n] = k;
          push(cost + h(n), n);
        }
      }
    }
  }
  if (came[goal] === -1 && goal !== start) return [[bx, by]];
  const cells: [number, number][] = [];
  for (let k = goal; k !== -1 && k !== start; k = came[k])
    cells.push([cellCenter(k % N), cellCenter(Math.floor(k / N))]);
  cells.reverse();
  // String-pull: keep a waypoint only when the next one can't be seen past it
  const out: [number, number][] = [];
  let from: [number, number] = [sx, sy];
  for (let k = 0; k < cells.length; k++) {
    const next = k + 1 < cells.length ? cells[k + 1] : null;
    if (next === null || !lineOfSight(from[0], from[1], next[0], next[1])) {
      out.push(cells[k]);
      from = cells[k];
    }
  }
  // End exactly on the goal (it may be inside an inflated area, e.g. against a FLOWER: the last leg is driven directly)
  if (out.length > 0) out[out.length - 1] = [bx, by];
  else out.push([bx, by]);
  return out;
}

/** Robot frame half-size for reach checks (18 in square). */
const ROBOT_HALF = 9 * IN;

/** The robot's footprint at this pose fits on the field without touching a frame bar or FLOWER foot. */
function footprintClear(x: number, y: number, heading: number): boolean {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  const corners: [number, number][] = [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1]
  ].map(([a, b]) => [x + (a * c - b * s) * ROBOT_HALF, y + (a * s + b * c) * ROBOT_HALF]);
  if (corners.some((p) => Math.abs(p[0]) > HALF - 0.003 || Math.abs(p[1]) > HALF - 0.003)) return false;
  for (const o of BIOBUZZ.obstacles) {
    // Separating axes: the box's two and the robot's two
    const axes: [number, number][] = [
      [1, 0],
      [0, 1],
      [c, s],
      [-s, c]
    ];
    const box: [number, number][] = [
      [o.minX, o.minY],
      [o.maxX, o.minY],
      [o.maxX, o.maxY],
      [o.minX, o.maxY]
    ];
    let separated = false;
    for (const [ax, ay] of axes) {
      const pa = corners.map((p) => p[0] * ax + p[1] * ay);
      const pb = box.map((p) => p[0] * ax + p[1] * ay);
      if (Math.max(...pa) <= Math.min(...pb) + 0.002 || Math.max(...pb) <= Math.min(...pa) + 0.002) {
        separated = true;
        break;
      }
    }
    if (!separated) return false;
  }
  return true;
}

/**
 * A heading the robot can take a floor ball with: its centre one mouth-length behind the ball must fit on the field.
 * Tries straight from where the robot is first, then square to a nearby wall, then all round. null = out of reach
 * (tucked against a FLOWER foot or under a frame bar).
 */
function approachHeading(bx: number, by: number, fromX: number, fromY: number): number | null {
  const reach = MOUTH_FORWARD + 0.015;
  const direct = Math.atan2(by - fromY, bx - fromX);
  const tries: number[] = [direct];
  if (HALF - Math.abs(bx) < 0.3) tries.unshift(bx > 0 ? 0 : Math.PI);
  if (HALF - Math.abs(by) < 0.3) tries.unshift(by > 0 ? Math.PI / 2 : -Math.PI / 2);
  // Then fanning out either side of straight on, 22.5 deg at a time
  for (let k = 1; k <= 8; k++) tries.push(direct + (k * Math.PI) / 8, direct - (k * Math.PI) / 8);
  for (const h of tries) {
    if (footprintClear(bx - Math.cos(h) * reach, by - Math.sin(h) * reach, h)) return h;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Shooting spots: where the solver has a shot at each alliance's up CELL (found once, shared)
// ---------------------------------------------------------------------------------------------

type Spot = { x: number; y: number; valid: boolean | null; good: number };
const spotCache = new Map<string, Spot[]>();
/** Solver runs allowed per frame across all bots (each costs a few ms). */
let solveBudget = 0;
let solveBudgetFrame = -1;

/** Forget the shooting spots (call when the shooter settings change). */
export function clearShotSpots() {
  spotCache.clear();
}

function spotsFor(alliance: Alliance, cell: HiveCell): Spot[] {
  const key = alliance + ":" + cell;
  let spots = spotCache.get(key);
  if (spots !== undefined) return spots;
  spots = [];
  const mouth = cellMouth(alliance, cell);
  const nx0 = mouth.normal[0];
  const ny0 = mouth.normal[1];
  const nl = Math.hypot(nx0, ny0) || 1;
  const nx = nx0 / nl;
  const ny = ny0 / nl;
  for (let d = 0.45; d <= 2.3; d += 0.15) {
    for (let l = -1.35; l <= 1.35 + 1e-9; l += 0.15) {
      const x = mouth.center[0] + nx * d - ny * l;
      const y = mouth.center[1] + ny * d + nx * l;
      if (Math.abs(x) > HALF - 0.25 || Math.abs(y) > HALF - 0.25 || isBlocked(x, y)) continue;
      spots.push({ x, y, valid: null, good: 0 });
    }
  }
  // Closest to the mouth first: those are tried first and usually the surest shots
  spots.sort(
    (a, b) =>
      Math.hypot(a.x - mouth.center[0], a.y - mouth.center[1]) -
      Math.hypot(b.x - mouth.center[0], b.y - mouth.center[1])
  );
  spotCache.set(key, spots);
  return spots;
}

/** Solves a few unknown spots (frame budget shared by every bot), then scores each valid spot by how many valid neighbours it has. */
function refineSpots(match: MatchWorld, alliance: Alliance, spots: Spot[], frame: number) {
  if (solveBudgetFrame !== frame) {
    solveBudgetFrame = frame;
    solveBudget = 3;
  }
  let changed = false;
  for (const spot of spots) {
    if (solveBudget <= 0) break;
    if (spot.valid !== null) continue;
    solveBudget--;
    const config = match.shotConfig(alliance);
    const heading = Math.atan2(config.target.y - spot.y, config.target.x - spot.x);
    const state = makeDriveState(spot.x, spot.y, (heading * 180) / Math.PI);
    spot.valid = computeSolution(config, state, match.shooting).valid;
    changed = true;
  }
  if (changed) {
    for (const spot of spots) {
      if (!spot.valid) continue;
      spot.good = spots.filter((o) => o.valid && Math.hypot(o.x - spot.x, o.y - spot.y) < 0.24).length;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The brain
// ---------------------------------------------------------------------------------------------

/**
 * How one bot plays, rolled fresh every match so no two bots (and no bot from match to match) drive alike. The ranges
 * are what you see in real drive teams: some are fast and twitchy, some slow and careful; some shoot from far, some
 * drive right up to the CELL; some hold all four before shooting, some shoot each pair; a few play defense.
 */
interface Personality {
  /** Fraction of cruise speed it drives at. */
  pace: number;
  /** Seconds it takes to react to a new decision (it slows and turns while it "thinks"). */
  reaction: number;
  /** Softmax sharpness for choices: high = nearly always the best option, low = more varied. */
  decisiveness: number;
  /** How much better a new plan must look before it drops the current one. */
  stickiness: number;
  /** POLLEN it likes to hold before going to shoot (2..4). */
  greed: number;
  /** Liking for FLOWER stacks over floor balls. */
  flowerBias: number;
  /** Favourite shooting distance from the CELL mouth (m). */
  range: number;
  /** Fastest it will shoot while moving (m/s): low = always stops to shoot. */
  shootOnMove: number;
  /** Seconds it lines up once the shot is there before firing. */
  settle: number;
  /** 0..1: how much it likes to defend an opponent about to shoot. */
  defense: number;
  /** 0..1: how close it is willing to work to opponents. */
  risk: number;
  /** 0..1: chance per move that it strafes facing the HIVE instead of turning to drive forward. */
  strafe: number;
  /** Steering wobble (fraction of speed): nobody holds a perfect line. */
  wobble: number;
  /** Which side of the field it drifts to (-1..1, across the field from its wall), so teammates spread out. */
  side: number;
  /** Extra seconds it leaves to park at the end. */
  parkMargin: number;
  /** How early it cuts corners (pure pursuit look-ahead, m). */
  lookahead: number;
}

type Option = { target: Target; utility: number };

export class BotBrain {
  /** Where this bot is headed (teammates skip what it claimed). */
  claim: { x: number; y: number } | null = null;
  mode: "collect" | "score" | "park" | "defend" | "unstick" = "collect";

  private target: Target | null = null;
  private targetUtility = 0;
  private path: [number, number][] = [];
  private replanAt = 0;
  private decideAt = 0;
  private hesitateUntil = 0;
  private blacklist = new Map<string, number>();
  private history: { x: number; y: number; h: number; t: number }[] = [];
  private stuckCount = 0;
  private unstick: { until: number; vx: number; vy: number; turn: number } | null = null;
  private spotBadSince = -1;
  private fireReadyAt = 0;
  private contactSince = -1;
  private frame = 0;
  private seed: number;
  private p!: Personality;
  /** Ornstein-Uhlenbeck steering noise (drifts smoothly, like a hand on a stick). */
  private noise = { x: 0, y: 0, turn: 0 };
  /** This move strafes facing the HIVE (decided per target, from the personality). */
  private strafing = false;

  constructor(
    readonly slot: number,
    seed: number
  ) {
    this.seed = seed >>> 0 || 1;
    this.roll();
  }

  private random(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private gauss(): number {
    const u = Math.max(1e-9, this.random());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.random());
  }

  private between(a: number, b: number): number {
    return a + (b - a) * this.random();
  }

  /** A new personality (every match). */
  private roll() {
    const greedRoll = this.random();
    this.p = {
      pace: this.between(0.76, 1.0),
      reaction: this.between(0.15, 0.45),
      decisiveness: this.between(2.5, 7),
      stickiness: this.between(1.12, 1.5),
      greed: greedRoll < 0.3 ? 2 : greedRoll < 0.65 ? 3 : 4,
      flowerBias: this.between(0.7, 1.5),
      range: this.between(0.65, 1.9),
      shootOnMove: this.between(0.2, 0.9),
      settle: this.between(0.05, 0.45),
      defense: Math.pow(this.random(), 1.6),
      risk: this.between(0.3, 1),
      strafe: this.random(),
      wobble: this.between(0.03, 0.13),
      side: this.between(-1, 1),
      parkMargin: this.between(1, 6),
      lookahead: this.between(0.3, 0.6)
    };
  }

  reset() {
    this.target = null;
    this.path = [];
    this.claim = null;
    this.mode = "collect";
    this.blacklist.clear();
    this.history = [];
    this.unstick = null;
    this.stuckCount = 0;
    this.decideAt = 0;
    this.roll();
  }

  think(match: MatchWorld, robot: MatchRobot, dt: number): MatchInput {
    this.frame++;
    const t = match.time;
    const s = robot.state;
    if (match.phase === "transition" || match.phase === "post" || match.phase === "pregame") return { ...IDLE };

    // Steering noise drifts smoothly (time constant ~0.6 s)
    const tau = 0.6;
    const k = Math.min(1, dt / tau);
    const sd = Math.sqrt(Math.max(dt, 1e-4) / tau);
    this.noise.x += -this.noise.x * k + this.p.wobble * sd * this.gauss();
    this.noise.y += -this.noise.y * k + this.p.wobble * sd * this.gauss();
    this.noise.turn += -this.noise.turn * k + this.p.wobble * 1.5 * sd * this.gauss();

    // ---- Stuck? (wanted to move or turn, barely did) -> back off and turn, then try again
    this.history.push({ x: s.x, y: s.y, h: s.heading, t });
    while (this.history.length > 0 && t - this.history[0].t > 1.3) this.history.shift();
    if (this.unstick !== null) {
      if (t < this.unstick.until) return { ...IDLE, x: this.unstick.vx, y: this.unstick.vy, turn: this.unstick.turn };
      this.unstick = null;
      this.path = [];
    }

    if (t >= this.decideAt || this.target === null || this.targetGone(match, robot)) this.decide(match, robot);
    let out: MatchInput;
    const target = this.target as Target | null;
    if (target === null) out = this.wander(match, robot);
    else if (target.kind === "park") out = this.park(match, robot, target);
    else if (target.kind === "spot") out = this.score(match, robot, target);
    else if (target.kind === "defend") out = this.defend(match, robot, target);
    else if (target.kind === "flower") out = this.flower(match, robot, target);
    else out = this.ball(match, robot, target);

    // Just changed its mind: ease off while it "thinks" (it still turns toward the new goal)
    if (t < this.hesitateUntil) out = { ...out, x: out.x * 0.35, y: out.y * 0.35, shoot: false };

    const wanted = Math.hypot(out.x, out.y);
    const first = this.history[0];
    const moved = first === undefined ? Infinity : Math.hypot(s.x - first.x, s.y - first.y);
    const turned = first === undefined ? Infinity : Math.abs(wrap(s.heading - first.h));
    if (
      first !== undefined &&
      t - first.t > 1.1 &&
      ((wanted > 0.3 && moved < 0.07) || (Math.abs(out.turn) > 0.6 && turned < 0.12 && moved < 0.07))
    ) {
      this.startUnstick(match, robot);
      const u = this.unstick as unknown as { vx: number; vy: number; turn: number };
      return { ...IDLE, x: u.vx, y: u.vy, turn: u.turn };
    }
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // Deciding: utility of every option, softmax pick, stick with a plan unless a clearly better one shows up
  // -------------------------------------------------------------------------------------------

  private others(match: MatchWorld, robot: MatchRobot) {
    return match.robots.filter((r) => r.slot !== robot.slot);
  }

  private blacklisted(key: string, t: number): boolean {
    const until = this.blacklist.get(key);
    return until !== undefined && until > t;
  }

  private ballKey(x: number, y: number): string {
    return "b" + Math.round(x * 6) + "," + Math.round(y * 6);
  }

  private spotKey(x: number, y: number): string {
    return "s" + Math.round(x * 10) + "," + Math.round(y * 10);
  }

  /** In AUTO each alliance keeps to its own half (G402). */
  private allowed(match: MatchWorld, robot: MatchRobot, x: number): boolean {
    if (match.phase !== "auto") return true;
    return robot.alliance === "red" ? x < -0.05 : x > 0.05;
  }

  /** Seconds left to play (AUTO or the match). */
  private remaining(match: MatchWorld): number {
    return match.phase === "auto" ? match.autoRemaining() : match.teleopRemaining();
  }

  /** Travel time estimate (s) from the robot to a point, at this bot's pace. */
  private travel(robot: MatchRobot, x: number, y: number): number {
    const d = Math.hypot(x - robot.state.x, y - robot.state.y);
    return (d * 1.25) / (CRUISE * this.p.pace) + 0.3;
  }

  /** The bot's preferred side of the field: across the field from its own wall, -1..1 -> metres. */
  private sideBias(robot: MatchRobot, y: number): number {
    const favourite = this.p.side * 1.1 * (robot.alliance === "red" ? 1 : -1);
    return Math.exp(-((y - favourite) * (y - favourite)) / 2.2);
  }

  private targetGone(match: MatchWorld, robot: MatchRobot): boolean {
    const target = this.target;
    if (target === null) return true;
    if (target.kind === "flower") return match.world.flowers[target.index] <= 0 || robot.held >= HOLD_LIMIT;
    if (target.kind === "ball") {
      if (robot.held >= HOLD_LIMIT) return true;
      const near = match.world.free.find(
        (p) => p.nectar === undefined && p.z <= POLLEN_RADIUS + 0.03 && Math.hypot(p.x - target.x, p.y - target.y) < 0.2
      );
      if (near === undefined) return true;
      target.x = near.x + near.vx * 0.3;
      target.y = near.y + near.vy * 0.3;
      return false;
    }
    if (target.kind === "miss") {
      const shot = match.shots.find((sh) => sh.id === target.shot);
      // Landed: it's a floor ball now (or someone took it)
      return shot === undefined;
    }
    if (target.kind === "spot") return robot.held === 0;
    if (target.kind === "defend") {
      const opp = match.robot(target.slot);
      return opp === undefined || opp.held === 0 || match.time - target.since > 6;
    }
    return false;
  }

  /** Scores every option and picks one. */
  private decide(match: MatchWorld, robot: MatchRobot) {
    const t = match.time;
    this.decideAt = t + this.between(0.35, 0.75);
    const options = this.options(match, robot);
    if (options.length === 0) {
      this.setTarget(null, 0, t);
      return;
    }
    // Forced choices (park at the end, a full robot shoots) come first
    const forced = options.find((o) => o.utility === Infinity);
    if (forced !== undefined) {
      if (this.target?.kind !== forced.target.kind) this.setTarget(forced.target, Infinity, t);
      return;
    }
    // What the current plan is worth now
    const current = this.target === null ? null : options.find((o) => this.sameTarget(o.target, this.target!));
    // Softmax over the options (relative utilities), sharpness from the personality
    const best = Math.max(...options.map((o) => o.utility));
    const weights = options.map((o) => Math.exp(this.p.decisiveness * (o.utility / best - 1)));
    const total = weights.reduce((a, b) => a + b, 0);
    let pick = this.random() * total;
    let chosen = options[0];
    for (let i = 0; i < options.length; i++) {
      pick -= weights[i];
      if (pick <= 0) {
        chosen = options[i];
        break;
      }
    }
    if (current !== undefined && current !== null) {
      // Commitment: only drop the plan for something clearly better
      if (chosen.utility < current.utility * this.p.stickiness || this.sameTarget(chosen.target, current.target)) {
        this.targetUtility = current.utility;
        return;
      }
    }
    this.setTarget(chosen.target, chosen.utility, t);
  }

  private sameTarget(a: Target, b: Target): boolean {
    if (a.kind !== b.kind) return false;
    if (a.kind === "flower" && b.kind === "flower") return a.index === b.index;
    if (a.kind === "defend" && b.kind === "defend") return a.slot === b.slot;
    if (a.kind === "miss" && b.kind === "miss") return a.shot === b.shot;
    if ("x" in a && "x" in b) return Math.hypot(a.x - b.x, a.y - b.y) < 0.25;
    return false;
  }

  private setTarget(target: Target | null, utility: number, t: number) {
    const changed = target === null || this.target === null || !this.sameTarget(target, this.target);
    this.target = target;
    this.targetUtility = utility;
    if (changed) {
      this.path = [];
      this.stuckCount = 0;
      this.spotBadSince = -1;
      this.fireReadyAt = 0;
      this.strafing = this.random() < this.p.strafe;
      if (target !== null) this.hesitateUntil = t + this.p.reaction;
    }
    this.mode =
      target === null
        ? "collect"
        : target.kind === "spot"
        ? "score"
        : target.kind === "park"
        ? "park"
        : target.kind === "defend"
        ? "defend"
        : "collect";
  }

  /** Every option this bot could take now, with its utility (points per second it expects, roughly). */
  private options(match: MatchWorld, robot: MatchRobot): Option[] {
    const t = match.time;
    const s = robot.state;
    const out: Option[] = [];
    const others = this.others(match, robot);
    const opponents = others.filter((o) => o.alliance !== robot.alliance);
    const claims = others
      .filter((r) => r.alliance === robot.alliance && r.brain?.claim)
      .map((r) => r.brain!.claim!) as { x: number; y: number }[];
    const claimed = (x: number, y: number) => claims.some((c) => Math.hypot(c.x - x, c.y - y) < 0.35);
    const crowd = (x: number, y: number) => {
      let penalty = 0;
      for (const o of others) {
        const d = Math.hypot(o.state.x - x, o.state.y - y);
        if (d < 0.5) penalty += o.alliance === robot.alliance ? 5 : 2.5 * (1.3 - this.p.risk);
      }
      return penalty;
    };

    // PARK at the end (forced once it's time)
    const [px, py] = this.parkSpot(match, robot);
    const toPark = this.travel(robot, px, py) + 1;
    const left = this.remaining(match);
    if (left < toPark + this.p.parkMargin) {
      out.push({ target: { kind: "park", x: px, y: py, since: t }, utility: Infinity });
      return out;
    }

    const room = HOLD_LIMIT - robot.held;
    // SCORE
    if (robot.held > 0) {
      const spot = this.pickSpot(match, robot);
      if (spot !== null) {
        const time = this.travel(robot, spot.x, spot.y) + robot.held * 0.35 + this.p.settle;
        let utility = (robot.held * MATCH_CELL_POINTS * 0.8) / time;
        if (room === 0) utility = Infinity;
        else if (robot.held >= this.p.greed) utility *= 2.2;
        else utility *= 0.45;
        // Running out of time: cash in
        if (left < time + 12) utility *= 3;
        out.push({ target: { kind: "spot", x: spot.x, y: spot.y, since: t }, utility });
      }
    }
    if (room > 0) {
      const ownGarden = BIOBUZZ.zones.find((z) => z.kind === "garden" && z.alliance === robot.alliance)!;
      const theirGarden = BIOBUZZ.zones.find((z) => z.kind === "garden" && z.alliance !== robot.alliance)!;
      const inZone = (z: { minX: number; maxX: number; minY: number; maxY: number }, x: number, y: number) =>
        x >= z.minX - 0.05 && x <= z.maxX + 0.05 && y >= z.minY - 0.05 && y <= z.maxY + 0.05;
      // Floor POLLEN
      for (const p of match.world.free) {
        if (p.nectar !== undefined || p.z > POLLEN_RADIUS + 0.03) continue;
        const bx = p.x + p.vx * 0.4;
        const by = p.y + p.vy * 0.4;
        if (!this.allowed(match, robot, bx) || this.blacklisted(this.ballKey(p.x, p.y), t) || claimed(bx, by)) continue;
        if (
          BIOBUZZ.obstacles.some(
            (o) => bx > o.minX - 0.06 && bx < o.maxX + 0.06 && by > o.minY - 0.06 && by < o.maxY + 0.06
          )
        )
          continue;
        const face = approachHeading(bx, by, s.x, s.y);
        if (face === null) continue;
        let balls = 1;
        for (const q of match.world.free) {
          if (q !== p && q.nectar === undefined && Math.hypot(q.x - p.x, q.y - p.y) < 0.3) balls += 0.5;
        }
        balls = Math.min(balls, room);
        if (inZone(ownGarden, p.x, p.y)) balls *= 0.3;
        else if (inZone(theirGarden, p.x, p.y)) balls *= 1.4;
        const time = this.travel(robot, bx, by) + 0.5 + crowd(bx, by);
        const utility = ((balls * MATCH_CELL_POINTS) / time) * (0.75 + 0.5 * this.sideBias(robot, by));
        out.push({ target: { kind: "ball", x: bx, y: by, since: t, face }, utility });
      }
      // FLOWER stacks
      FLOWER_SITES.forEach((site, index) => {
        const stock = match.world.flowers[index];
        if (stock <= 0 || !this.allowed(match, robot, site.x) || this.blacklisted("f" + index, t)) return;
        const x = site.x + site.outward[0] * FLOWER_STANDOFF;
        const y = site.y + site.outward[1] * FLOWER_STANDOFF;
        if (claimed(x, y)) return;
        const balls = Math.min(stock, room);
        const time = this.travel(robot, x, y) + 1.0 + 0.45 * balls + crowd(x, y);
        const utility =
          ((balls * MATCH_CELL_POINTS * this.p.flowerBias) / time) * (0.75 + 0.5 * this.sideBias(robot, y));
        out.push({ target: { kind: "flower", index, since: t }, utility });
      });
      // Missed shots still in the air: drive to where they'll come down (humans watch the ball)
      for (const shot of match.shots) {
        if (shot.hit || shot.revealed) continue;
        const end = shot.path[shot.path.length - 4] ?? 0;
        const eta = end - (t - shot.fireTime);
        const [fx, fy] = shot.final;
        if (eta <= 0 || Math.abs(fx) > HALF - 0.1 || Math.abs(fy) > HALF - 0.1 || claimed(fx, fy)) continue;
        if (approachHeading(fx, fy, s.x, s.y) === null) continue;
        const time = Math.max(this.travel(robot, fx, fy), eta) + 0.5 + crowd(fx, fy);
        out.push({
          target: { kind: "miss", shot: shot.id, x: fx, y: fy, since: t },
          utility: (MATCH_CELL_POINTS * 0.9) / time
        });
      }
    }
    // DEFEND: an opponent loaded up near its CELL, if this bot likes defense and has little to do itself
    if (this.p.defense > 0.35 && robot.held <= 1 && match.phase === "teleop") {
      for (const opp of opponents) {
        if (opp.held < 2) continue;
        const mouth = cellMouth(opp.alliance, match.world.upCell(opp.alliance));
        const d = Math.hypot(opp.state.x - mouth.center[0], opp.state.y - mouth.center[1]);
        if (d > 2.2) continue;
        const time = this.travel(robot, opp.state.x, opp.state.y) + 2;
        const utility = (this.p.defense * opp.held * MATCH_CELL_POINTS * 0.6) / time;
        out.push({ target: { kind: "defend", slot: opp.slot, since: t }, utility });
      }
    }
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // Doing it
  // -------------------------------------------------------------------------------------------

  private flower(match: MatchWorld, robot: MatchRobot, target: Extract<Target, { kind: "flower" }>): MatchInput {
    const t = match.time;
    const s = robot.state;
    const site = FLOWER_SITES[target.index];
    const face = Math.atan2(-site.outward[1], -site.outward[0]);
    const gx = site.x + site.outward[0] * FLOWER_STANDOFF;
    const gy = site.y + site.outward[1] * FLOWER_STANDOFF;
    this.claim = { x: gx, y: gy };
    if (t - target.since > 9) {
      this.blacklist.set("f" + target.index, t + 8);
      this.setTarget(null, 0, t);
      return { ...IDLE };
    }
    const dist = Math.hypot(gx - s.x, gy - s.y);
    const approach: [number, number] = [gx + site.outward[0] * 0.3, gy + site.outward[1] * 0.3];
    if (dist > 0.45) return { ...this.driveTo(match, robot, approach[0], approach[1], face, 1), intake: dist < 0.9 };
    const headingErr = Math.abs(wrap(face - s.heading));
    const out = this.driveTo(match, robot, gx, gy, face, headingErr > 0.35 ? 0.15 : 0.45, true);
    return { ...out, intake: true };
  }

  private ball(match: MatchWorld, robot: MatchRobot, target: Extract<Target, { kind: "ball" | "miss" }>): MatchInput {
    const t = match.time;
    const s = robot.state;
    const bx = target.x;
    const by = target.y;
    this.claim = { x: bx, y: by };
    if (t - target.since > 7) {
      if (target.kind === "ball") this.blacklist.set(this.ballKey(bx, by), t + 10);
      this.setTarget(null, 0, t);
      return { ...IDLE };
    }
    const far = Math.hypot(bx - s.x, by - s.y) > 0.6;
    const prev = target.kind === "ball" ? target.face : Math.atan2(by - s.y, bx - s.x);
    const face = far ? approachHeading(bx, by, s.x, s.y) ?? prev : prev;
    if (target.kind === "ball") target.face = face;
    const ux = Math.cos(face);
    const uy = Math.sin(face);
    const dist = Math.hypot(bx - s.x, by - s.y);
    if (dist > 0.6) {
      // Wait a little short of a falling miss rather than under it
      const stand = target.kind === "miss" ? 0.6 : 0.42;
      return {
        ...this.driveTo(match, robot, bx - ux * stand, by - uy * stand, Math.atan2(by - s.y, bx - s.x), 1),
        intake: dist < 1.0
      };
    }
    const mx = s.x + Math.cos(s.heading) * MOUTH_FORWARD;
    const my = s.y + Math.sin(s.heading) * MOUTH_FORWARD;
    const headingErr = Math.abs(wrap(face - s.heading));
    const speed = headingErr > 0.5 ? 0.2 : 0.75;
    const out = this.driveTo(match, robot, s.x + (bx - mx), s.y + (by - my), face, speed, true);
    return { ...out, intake: true };
  }

  /** A shooting spot: valid for the solver, near this bot's favourite range, not crowded; softmax among the good ones. */
  private pickSpot(match: MatchWorld, robot: MatchRobot): Spot | null {
    const t = match.time;
    const cell = match.world.upCell(robot.alliance);
    const spots = spotsFor(robot.alliance, cell);
    refineSpots(match, robot.alliance, spots, this.frame);
    const mouth = cellMouth(robot.alliance, cell);
    const others = this.others(match, robot);
    // Keep the current spot if it still works
    const current = this.target;
    if (current?.kind === "spot") {
      const same = spots.find((sp) => sp.valid === true && Math.hypot(sp.x - current.x, sp.y - current.y) < 0.05);
      if (same !== undefined && !others.some((o) => Math.hypot(o.state.x - same.x, o.state.y - same.y) < 0.4))
        return same;
    }
    const scored: { spot: Spot; cost: number }[] = [];
    for (const spot of spots) {
      if (
        spot.valid !== true ||
        !this.allowed(match, robot, spot.x) ||
        this.blacklisted(this.spotKey(spot.x, spot.y), t)
      )
        continue;
      const range = Math.hypot(spot.x - mouth.center[0], spot.y - mouth.center[1]);
      let cost = this.travel(robot, spot.x, spot.y) + Math.abs(range - this.p.range) * 1.4 - 0.08 * spot.good;
      for (const o of others) {
        const d = Math.hypot(o.state.x - spot.x, o.state.y - spot.y);
        if (d < 0.55) cost += 3;
        const claim = o.alliance === robot.alliance ? o.brain?.claim : null;
        if (claim && Math.hypot(claim.x - spot.x, claim.y - spot.y) < 0.5) cost += 2;
      }
      scored.push({ spot, cost });
    }
    if (scored.length === 0) {
      // Not solved yet: a likely spot straight out from the mouth at its favourite range
      const nl = Math.hypot(mouth.normal[0], mouth.normal[1]) || 1;
      const r = Math.min(1.6, Math.max(0.8, this.p.range));
      return {
        x: mouth.center[0] + (mouth.normal[0] / nl) * r,
        y: mouth.center[1] + (mouth.normal[1] / nl) * r,
        valid: null,
        good: 0
      };
    }
    scored.sort((a, b) => a.cost - b.cost);
    const top = scored.slice(0, 5);
    const weights = top.map((e) => Math.exp(-(e.cost - top[0].cost) * this.p.decisiveness * 0.6));
    let pick = this.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < top.length; i++) {
      pick -= weights[i];
      if (pick <= 0) return top[i].spot;
    }
    return top[0].spot;
  }

  private score(match: MatchWorld, robot: MatchRobot, target: Extract<Target, { kind: "spot" }>): MatchInput {
    const t = match.time;
    const s = robot.state;
    const config = match.shotConfig(robot.alliance);
    const faceTarget = Math.atan2(config.target.y - s.y, config.target.x - s.x);
    this.claim = { x: target.x, y: target.y };
    const dist = Math.hypot(target.x - s.x, target.y - s.y);
    // Strafers keep the HIVE in front the whole way; others turn to face it only near the spot
    const face = this.strafing || dist < 0.6 ? faceTarget : null;
    const out = this.driveTo(match, robot, target.x, target.y, face, 1);
    const speed = Math.hypot(s.vx, s.vy);
    const tipping = match.world.isTipping(robot.alliance);
    let shoot = false;
    if (robot.solution.valid && speed < this.p.shootOnMove && !tipping) {
      if (this.fireReadyAt === 0) this.fireReadyAt = t + this.p.settle;
      shoot = t >= this.fireReadyAt;
    } else this.fireReadyAt = 0;
    if (dist < 0.15 && !robot.solution.valid && !tipping) {
      if (this.spotBadSince < 0) this.spotBadSince = t;
      if (t - this.spotBadSince > 1.2) {
        this.blacklist.set(this.spotKey(target.x, target.y), t + 15);
        this.setTarget(null, 0, t);
        this.decideAt = t;
      }
    } else this.spotBadSince = -1;
    if (shoot && dist < 0.3) return { ...out, x: out.x * 0.3, y: out.y * 0.3, shoot: true };
    return { ...out, shoot };
  }

  /**
   * Defense: get between the opponent and its CELL mouth, a little in front of it, to block its shots (the solver needs a
   * clear spot in front of the mouth). Backs off before a PIN (G421, 3 s) and gives up after 6 s.
   */
  private defend(match: MatchWorld, robot: MatchRobot, target: Extract<Target, { kind: "defend" }>): MatchInput {
    const t = match.time;
    const opp = match.robot(target.slot);
    if (opp === undefined) {
      this.setTarget(null, 0, t);
      return { ...IDLE };
    }
    const mouth = cellMouth(opp.alliance, match.world.upCell(opp.alliance));
    const dx = mouth.center[0] - opp.state.x;
    const dy = mouth.center[1] - opp.state.y;
    const d = Math.hypot(dx, dy) || 1;
    const gx = opp.state.x + (dx / d) * 0.5;
    const gy = opp.state.y + (dy / d) * 0.5;
    this.claim = null;
    const touching = Math.hypot(opp.state.x - robot.state.x, opp.state.y - robot.state.y) < 0.52;
    if (touching) {
      if (this.contactSince < 0) this.contactSince = t;
      if (t - this.contactSince > 1.6) {
        // About to be a PIN: break off for a moment
        this.contactSince = -1;
        this.setTarget(null, 0, t);
        this.decideAt = t + 1.2;
        const ax = robot.state.x - opp.state.x;
        const ay = robot.state.y - opp.state.y;
        const l = Math.hypot(ax, ay) || 1;
        this.unstick = { until: t + 0.8, vx: (ax / l) * 0.8, vy: (ay / l) * 0.8, turn: 0 };
        return { ...IDLE };
      }
    } else this.contactSince = -1;
    return this.driveTo(
      match,
      robot,
      gx,
      gy,
      Math.atan2(opp.state.y - robot.state.y, opp.state.x - robot.state.x),
      1,
      false,
      true
    );
  }

  /** Partly in our LOADING ZONE, off the wall, teammates side by side. */
  private parkSpot(match: MatchWorld, robot: MatchRobot): [number, number] {
    const zone = BIOBUZZ.zones.find((z) => z.kind === "loading" && z.alliance === robot.alliance)!;
    const cy = (zone.minY + zone.maxY) / 2;
    const x = robot.alliance === "red" ? -HALF + 15.5 * IN : HALF - 15.5 * IN;
    const mates = match.robots.filter((r) => r.alliance === robot.alliance).sort((a, b) => a.slot - b.slot);
    const index = mates.findIndex((r) => r.slot === robot.slot);
    const spots: [number, number][] = [
      [x, cy - 10 * IN],
      [x, cy + 10 * IN]
    ];
    const other = mates.find((r) => r.slot !== robot.slot);
    if (other !== undefined && !other.bot) {
      const d0 = Math.hypot(other.state.x - spots[0][0], other.state.y - spots[0][1]);
      const d1 = Math.hypot(other.state.x - spots[1][0], other.state.y - spots[1][1]);
      return d0 < d1 ? spots[1] : spots[0];
    }
    return spots[Math.max(0, index) % 2];
  }

  private park(match: MatchWorld, robot: MatchRobot, target: Extract<Target, { kind: "park" }>): MatchInput {
    this.claim = { x: target.x, y: target.y };
    const s = robot.state;
    const out = this.driveTo(match, robot, target.x, target.y, robot.alliance === "red" ? 0 : Math.PI, 0.95);
    const shoot =
      robot.held > 0 &&
      robot.solution.valid &&
      Math.hypot(s.vx, s.vy) < this.p.shootOnMove + 0.2 &&
      !match.world.isTipping(robot.alliance);
    return { ...out, shoot };
  }

  /** Nothing worth doing: drift toward its favourite part of its side and watch. */
  private wander(match: MatchWorld, robot: MatchRobot): MatchInput {
    this.claim = null;
    const hx = (robot.alliance === "red" ? -1 : 1) * 0.7;
    const hy = this.p.side * 1.0 * (robot.alliance === "red" ? 1 : -1);
    return this.driveTo(match, robot, hx, hy, null, 0.5);
  }

  // -------------------------------------------------------------------------------------------
  // Driving: A* + corner-cut path, pure pursuit, speed profile, human wobble, dodging
  // -------------------------------------------------------------------------------------------

  /**
   * Field-centric stick input toward (gx, gy). The A* path is smoothed (Chaikin corner cutting) and followed by pure
   * pursuit, so the robot drives curves rather than sharp polylines; speed drops into tight bends and to stop on the goal;
   * smooth random wobble on the stick; a sidestep around robots in the way. `face` = heading to hold (null = face the way
   * it's going, which robot-centric drivers turn to before speeding up). `direct` skips the planner (final approaches).
   */
  private driveTo(
    match: MatchWorld,
    robot: MatchRobot,
    gx: number,
    gy: number,
    face: number | null,
    speedScale: number,
    direct = false,
    aggressive = false
  ): MatchInput {
    const t = match.time;
    const s = robot.state;
    const others = this.others(match, robot);
    const goalDist = Math.hypot(gx - s.x, gy - s.y);
    let wx = gx;
    let wy = gy;
    let remaining = goalDist;
    if (!direct && goalDist > 0.15 && !lineOfSight(s.x, s.y, gx, gy)) {
      const last = this.path[this.path.length - 1];
      const stale = last === undefined || Math.hypot(last[0] - gx, last[1] - gy) > 0.15;
      if (stale || t >= this.replanAt) {
        const raw = planPath(
          s.x,
          s.y,
          gx,
          gy,
          others.map((o) => ({ x: o.state.x, y: o.state.y }))
        );
        this.path = smoothPath([[s.x, s.y], ...raw]);
        this.replanAt = t + this.between(0.45, 0.8);
      }
      // Pure pursuit: the point one look-ahead along the path past the closest point
      const look = this.p.lookahead + 0.25 * Math.hypot(s.vx, s.vy);
      let closest = 0;
      let best = Infinity;
      for (let i = 0; i < this.path.length; i++) {
        const d = Math.hypot(this.path[i][0] - s.x, this.path[i][1] - s.y);
        if (d < best) {
          best = d;
          closest = i;
        }
      }
      this.path = this.path.slice(closest);
      let acc = 0;
      [wx, wy] = this.path[this.path.length - 1];
      for (let i = 1; i < this.path.length; i++) {
        const seg = Math.hypot(this.path[i][0] - this.path[i - 1][0], this.path[i][1] - this.path[i - 1][1]);
        if (acc + seg >= look) {
          const f = (look - acc) / (seg || 1);
          wx = this.path[i - 1][0] + (this.path[i][0] - this.path[i - 1][0]) * f;
          wy = this.path[i - 1][1] + (this.path[i][1] - this.path[i - 1][1]) * f;
          break;
        }
        acc += seg;
      }
      remaining = 0;
      for (let i = 1; i < this.path.length; i++)
        remaining += Math.hypot(this.path[i][0] - this.path[i - 1][0], this.path[i][1] - this.path[i - 1][1]);
      remaining += best;
    } else this.path = [];

    const vmax = Math.max(0.1, effectiveMaxSpeed(robot.drivetrain, s.batteryVolts));
    let dx = wx - s.x;
    let dy = wy - s.y;
    const leg = Math.hypot(dx, dy);
    let speed = Math.min(CRUISE * this.p.pace * speedScale, Math.sqrt(2 * DECEL * Math.max(0, remaining - 0.02)));
    if (remaining < 0.02) speed = 0;
    // Slow into bends: the sharper the turn from the current velocity, the slower
    const v = Math.hypot(s.vx, s.vy);
    if (v > 0.2 && leg > 1e-6) {
      const cos = (s.vx * dx + s.vy * dy) / (v * leg);
      speed *= 0.55 + 0.45 * Math.max(0, cos);
    }
    let vx = leg > 1e-6 ? (dx / leg) * speed : 0;
    let vy = leg > 1e-6 ? (dy / leg) * speed : 0;
    // Human wobble, more at speed
    vx += this.noise.x * (0.3 + speed);
    vy += this.noise.y * (0.3 + speed);

    // Dodge robots in the way (defenders don't dodge the robot they are marking)
    for (const o of others) {
      if (aggressive && o.alliance !== robot.alliance) continue;
      const ox = o.state.x - s.x;
      const oy = o.state.y - s.y;
      const d = Math.hypot(ox, oy);
      if (d > 0.85 || d < 1e-6) continue;
      const ahead = (ox * vx + oy * vy) / (d * (Math.hypot(vx, vy) || 1));
      if (ahead < 0.1 && d > 0.5) continue;
      const push = ((0.85 - d) / 0.85) * 0.9;
      const side = this.p.side >= 0 ? 1 : -1;
      vx += (-ox / d) * push * 0.6 + (-oy / d) * push * side * 0.5;
      vy += (-oy / d) * push * 0.6 + (ox / d) * push * side * 0.5;
    }
    dx = vx / vmax;
    dy = vy / vmax;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }

    let want = face;
    if (want === null) want = Math.hypot(vx, vy) > 0.2 ? Math.atan2(vy, vx) : s.heading;
    const err = wrap(want - s.heading);
    const turnRate = (robot.drivetrain.maxTurnRateDeg * Math.PI) / 180;
    let turn = (2.6 * err - 0.18 * s.omega) / Math.max(0.5, turnRate / 2) + this.noise.turn * 0.6;
    turn = Math.max(-1, Math.min(1, turn));
    // Drivers who turn-then-drive ease off while far from the heading they want
    if (face === null && !this.strafing && Math.abs(err) > 1.0) {
      dx *= 0.45;
      dy *= 0.45;
    }
    if (Math.abs(err) > 1.2 && goalDist < 0.5) {
      dx *= 0.4;
      dy *= 0.4;
    }
    return { ...IDLE, x: dx, y: dy, turn, fieldCentric: true };
  }

  private startUnstick(match: MatchWorld, robot: MatchRobot) {
    const s = robot.state;
    const t = match.time;
    this.stuckCount++;
    let ax = 0;
    let ay = 0;
    for (const o of this.others(match, robot)) {
      const d = Math.hypot(o.state.x - s.x, o.state.y - s.y);
      if (d < 0.7) {
        ax -= (o.state.x - s.x) / (d || 1);
        ay -= (o.state.y - s.y) / (d || 1);
      }
    }
    for (const o of BIOBUZZ.obstacles) {
      const cx = Math.max(o.minX, Math.min(o.maxX, s.x));
      const cy = Math.max(o.minY, Math.min(o.maxY, s.y));
      const d = Math.hypot(s.x - cx, s.y - cy);
      if (d < 0.45) {
        ax += (s.x - cx) / (d || 1);
        ay += (s.y - cy) / (d || 1);
      }
    }
    if (HALF - Math.abs(s.x) < 0.3) ax -= Math.sign(s.x);
    if (HALF - Math.abs(s.y) < 0.3) ay -= Math.sign(s.y);
    if (Math.hypot(ax, ay) < 1e-3) {
      ax = -Math.cos(s.heading);
      ay = -Math.sin(s.heading);
    }
    const l = Math.hypot(ax, ay);
    const side = this.random() < 0.5 ? -1 : 1;
    const vx = (ax / l) * 0.8 + (-ay / l) * 0.35 * side;
    const vy = (ay / l) * 0.8 + (ax / l) * 0.35 * side;
    this.unstick = { until: t + 0.55 + 0.3 * this.random(), vx, vy, turn: side * 0.6 };
    this.history = [];
    this.path = [];
    if (this.stuckCount >= 2 && this.target !== null) {
      const target = this.target;
      const key =
        target.kind === "ball"
          ? this.ballKey(target.x, target.y)
          : target.kind === "flower"
          ? "f" + target.index
          : target.kind === "spot"
          ? this.spotKey(target.x, target.y)
          : "";
      if (key !== "") this.blacklist.set(key, t + 8);
      this.setTarget(null, 0, t);
      this.decideAt = t + 0.3;
    }
  }
}

/** Chaikin corner cutting (two passes): turns the planner's straight legs into a smooth curve, keeping both ends. */
function smoothPath(points: [number, number][]): [number, number][] {
  let path = points;
  for (let pass = 0; pass < 2; pass++) {
    if (path.length < 3) break;
    const next: [number, number][] = [path[0]];
    for (let i = 0; i < path.length - 1; i++) {
      const [ax, ay] = path[i];
      const [bx, by] = path[i + 1];
      const q: [number, number] = [ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25];
      const r: [number, number] = [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75];
      // Only keep cut points that stay clear of the frame bars and FLOWER feet
      if (i > 0) next.push(isBlocked(q[0], q[1]) ? path[i] : q);
      if (i < path.length - 2) next.push(isBlocked(r[0], r[1]) ? path[i + 1] : r);
    }
    next.push(path[path.length - 1]);
    path = next;
  }
  return path;
}

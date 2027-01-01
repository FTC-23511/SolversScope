// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The BIOBUZZ field's moving parts for the Drive Competition: the same world the robot repo's auto sim runs
 * (BioBuzz-2026 `sim/BioBuzzField` + `BioBuzzSim`), in the SolversScope sim frame (see GamePresets).
 *
 * - Two HIVE bars that tip about their pivots. The torque model is a straight port: each bar has its own weight,
 *   damping and a hard stop at 30 deg, and the POLLEN / NECTAR resting in its CELLs weigh it down. A tip finishes
 *   when the bar settles on the other stop.
 * - Four POLLEN in each FLOWER, four along each GARDEN, three NECTAR in each alliance's up CELL.
 * - The robot's intake mouth (floor POLLEN) and pollinator wedge (FLOWER POLLEN), with the same CAD numbers.
 *
 * Everything here is pure (no DOM, no log), so `npm run test:sim` can check it. Lengths are metres in the sim frame;
 * the bar's own physics runs in inches and pounds like the Java it comes from.
 */

import { Alliance, BIOBUZZ, HiveCell, hiveSolids, simToLogTranslation } from "./GamePresets";
import { FIELD_HALF_IN } from "./PhysicsEngine";
import { FieldPiece, NECTAR_RADIUS, POLLEN_RADIUS, PhysicsRobot, SolidBox, stepPieces } from "./PiecePhysics";
import { GAME_PIECES } from "./RobotConstants";

export { NECTAR_RADIUS, POLLEN_RADIUS };
export type { FieldPiece };

const IN = 0.0254;
const DEG = Math.PI / 180;

export const HOLD_LIMIT = 4;

// HIVE bar (BioBuzzField): inches, pounds, seconds
const HIVE_TILT = 30 * DEG;
const HIVE_PIVOT_HEIGHT_IN = 43.95;
const HIVE_PIVOT_X_IN = 12.75;
const BAR_MASS = 3.0;
const BAR_COM_ABOVE_PIVOT = 2.7;
const BAR_INERTIA = 2600.0;
const BAR_DAMPING_PER_SECOND = 1.2;
const STOP_RESTITUTION = 0.1;
const INTEGRATION_STEP = 0.002;
const GRAVITY_IN = 386.09;
/** From one POLLEN to the next in a FLOWER (in). */
const FLOWER_PITCH_IN = 2.8;
const GRAMS_PER_POUND = 453.592;
/** Piece masses come from RobotConstants.ts (GAME_PIECES): weigh real pieces and put the numbers there. */
const POLLEN_GRAMS = GAME_PIECES.pollen.massGrams;
const NECTAR_GRAMS = GAME_PIECES.nectar.massGrams;
const POLLEN_LB = POLLEN_GRAMS / GRAMS_PER_POUND;
const NECTAR_LB = NECTAR_GRAMS / GRAMS_PER_POUND;
const CELL_NEAR_IN = 9.644;
const CELL_MOUTH_IN = 21.394;
/** A ball rolling down the tray: (5/7) g sin(tilt) for a solid ball, a little rolling drag, and it only starts past this tilt. */
const ROLL_FACTOR = 5 / 7;
const ROLL_DRAG_PER_SECOND = 0.6;
const SLIDE_MIN_TILT = 2 * DEG;
/** A scored ball glides from the mouth to its spot in the tray in this long (s). */
const ARRIVE_TIME = 0.35;
/** The fixed solids pieces collide with (the frame's base bars, the FLOWER feet), from the robot repo's BioBuzzField.world(). */
const SOLIDS: SolidBox[] = BIOBUZZ.obstacles.map((o) => ({
  minX: o.minX,
  maxX: o.maxX,
  minY: o.minY,
  maxY: o.maxY,
  height: o.height ?? 22 * IN
}));
const CELL_FLOOR_OFFSET_IN = -1.47;
const CELL_HALF_WIDTH_IN = 10.07;
/** The competition rule: a CELL holding at least this much tips its HIVE (G-rule, 186 g). */
export const TIP_GRAMS = 186;

// FLOWERs (BioBuzzField)
const FLOWER_ALONG_IN = 23.392;
export const FLOWER_FROM_WALL_IN = 2.629;
export const FLOWER_FOOT_ALONG_IN = 5.951;
export const FLOWER_FOOT_DEEP_IN = 5.013;
/** Center of the lowest POLLEN: it is smaller than the bottom ring's hole, so it lies on the tiles (field CAD). */
const FLOWER_STACK_START_IN = 1.4;

// Robot intake (BioBuzzSimConfig CAD_* / WEDGE_*), robot frame, inches
const INTAKE_MOUTH_FORWARD_IN = 6.8;
const INTAKE_MOUTH_DEPTH_IN = 2.0;
const INTAKE_MOUTH_WIDTH_IN = 12.19;
const WEDGE_TIP_FORWARD_IN = 13.21;
/** Seconds between FLOWER pickups (the roll down the wedge takes about this long). */
export const FLOWER_PICKUP_PERIOD = 0.4;
/** Held POLLEN as the CAD draws them along the transfer, the next to launch first: {forward, left, up}. */
const HELD_QUEUE_IN: [number, number, number][] = [
  [-0.33, 0, 9.89],
  [0.89, 0, 5.52],
  [3.04, 0, 3.32],
  [6.49, 0, 1.99]
];

export type PieceKind = "pollen" | "nectar";

interface CellPiece {
  kind: PieceKind;
  cell: HiveCell;
  col: number;
  row: number;
  layer: number;
  /** Sideways offset in the tray (inches), for the staged NECTAR whose spacing is wider than the grid's. */
  xIn?: number;
  /** How far it has rolled from its spot toward the mouth (inches) and how fast (in/s). */
  slide: number;
  slideV: number;
  /** A ball that was just scored is still gliding in from where it crossed the mouth (sim frame, m). */
  from?: [number, number, number];
  age: number;
}

export interface Hive {
  alliance: Alliance;
  /** Pivot x in the sim frame (m). */
  pivotX: number;
  /** Radians, positive with the far (rear) side up. */
  angle: number;
  omega: number;
  /** Which stop it last settled on: 1 far side up, -1 audience side up. */
  side: number;
  /** Finished tips. */
  tips: number;
  pieces: CellPiece[];
}

/** Anything that holds POLLEN (a robot): the world's own `held` is the single Drive Competition robot; a match gives each robot one. */
export interface PieceHolder {
  held: number;
  /** Earliest time the next FLOWER pickup may happen (the roll down the wedge takes FLOWER_PICKUP_PERIOD). */
  nextFlowerTime: number;
}

/** A world's state as plain numbers, small enough to send over the network many times a second (see toSnapshot). */
export interface WorldSnapshot {
  /** Per HIVE: angle, omega, side, tips, then its CELL pieces (each a flat number array). */
  h: [number, number, number, number, number[][]][];
  /** Free pieces, 7 numbers each: x, y, z, vx, vy, vz, kind (0 POLLEN, 1 red NECTAR, 2 blue NECTAR). */
  f: number[];
  fl: number[];
  held: number;
  seed: number;
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export interface FlowerSite {
  x: number;
  y: number;
  /** Unit vector from the FLOWER out into the field. */
  outward: [number, number];
}

/** The four FLOWER axes in the sim frame (same order as the robot repo's FLOWER_NAMES), with their outward directions. */
export const FLOWER_SITES: FlowerSite[] = [
  [-(FIELD_HALF_IN - FLOWER_FROM_WALL_IN), -FLOWER_ALONG_IN],
  [-FLOWER_ALONG_IN, FIELD_HALF_IN - FLOWER_FROM_WALL_IN],
  [FIELD_HALF_IN - FLOWER_FROM_WALL_IN, FLOWER_ALONG_IN],
  [FLOWER_ALONG_IN, -(FIELD_HALF_IN - FLOWER_FROM_WALL_IN)]
].map(([x, y]) => ({
  x: x * IN,
  y: y * IN,
  outward: (Math.abs(x) > Math.abs(y) ? [-Math.sign(x), 0] : [0, -Math.sign(y)]) as [number, number]
}));

/** POLLEN pile up against the closed inner end of the tray, one ball diameter (plus a little) apart. */
const SLOT_PITCH_IN = 3.0;
const NECTAR_PITCH_IN = 3.8;
const SLOT_COLS = Math.floor((CELL_HALF_WIDTH_IN * 2) / SLOT_PITCH_IN);
const SLOT_ROWS = Math.floor((21.394 - CELL_NEAR_IN) / SLOT_PITCH_IN);
/** Columns in the order a CELL fills: the middle first. */
const COL_ORDER = [2, 3, 1, 4, 0, 5].filter((c) => c < SLOT_COLS);

export interface FlowerPickup {
  flower: number;
}

export interface IntakeResult {
  /** POLLEN taken off the floor. */
  floor: number;
  /** FLOWER taken (index into FLOWER_SITES) or -1. */
  flower: number;
}

function makeHive(alliance: Alliance): Hive {
  // Red starts with its audience CELL up (angle < 0), blue with its far CELL up (angle > 0): the match's start
  const angle = alliance === "red" ? -HIVE_TILT : HIVE_TILT;
  return {
    alliance,
    pivotX: (alliance === "red" ? -HIVE_PIVOT_X_IN : HIVE_PIVOT_X_IN) * IN,
    angle,
    omega: 0,
    side: angle > 0 ? 1 : -1,
    tips: 0,
    pieces: []
  };
}

/** Position of a piece resting in a CELL, in the bar frame (inches): along the bar from the pivot, and above its floor. */
function slotInches(piece: CellPiece): { x: number; along: number; across: number } {
  const radius = piece.kind === "nectar" ? 1.8 : 1.4;
  const side = piece.cell === "rear" ? 1 : -1;
  return {
    x: piece.xIn ?? (piece.col - (SLOT_COLS - 1) / 2) * SLOT_PITCH_IN,
    along: side * (CELL_NEAR_IN + radius + 0.2 + piece.row * SLOT_PITCH_IN + piece.slide),
    across: CELL_FLOOR_OFFSET_IN + radius + 0.2 + piece.layer * SLOT_PITCH_IN
  };
}

/** True once a scored ball has finished gliding into the tray (its weight counts on the bar from then). */
function settled(piece: CellPiece): boolean {
  return piece.from === undefined || piece.age >= ARRIVE_TIME;
}

/** A piece's centre in the sim frame (m) given the bar's angle. */
function pieceField(hive: Hive, piece: CellPiece): [number, number, number] {
  const slot = slotInches(piece);
  const c = Math.cos(hive.angle);
  const s = Math.sin(hive.angle);
  const at: [number, number, number] = [
    hive.pivotX + slot.x * IN,
    (slot.along * c - slot.across * s) * IN,
    (HIVE_PIVOT_HEIGHT_IN + slot.along * s + slot.across * c) * IN
  ];
  if (settled(piece)) return at;
  // Still gliding in from the mouth: speeding up as it goes, like a ball dropping down the slope
  const u = Math.pow(piece.age / ARRIVE_TIME, 1.6);
  const from = piece.from as [number, number, number];
  return [from[0] + (at[0] - from[0]) * u, from[1] + (at[1] - from[1]) * u, from[2] + (at[2] - from[2]) * u];
}

export function hiveName(hive: Hive): string {
  return hive.alliance === "red" ? "Red HIVE" : "Blue HIVE";
}

export class TeleopWorld {
  hives: Hive[] = [makeHive("red"), makeHive("blue")];
  /** Every loose piece on the field (resting, rolling or in the air): the GARDEN's POLLEN, missed shots, what fell out of a CELL. */
  free: FieldPiece[] = [];
  /** POLLEN left in each FLOWER (index into FLOWER_SITES). */
  flowers: number[] = [4, 4, 4, 4];
  /** How far each FLOWER's stack still has to fall after losing its lowest POLLEN (in), and how fast it falls (in/s). Only drawn. */
  private falling = FLOWER_SITES.map(() => ({ drop: 0, v: 0 }));
  /** POLLEN in the robot. */
  held = HOLD_LIMIT;
  nextFlowerTime = -Infinity;
  /** Small deterministic scatter for balls tumbling out of a CELL (so a run is repeatable). */
  private seed = 12345;

  private random(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  constructor() {
    this.reset();
  }

  /** Stages the match: bars at their starting tilt, FLOWERs and GARDENs full, three NECTAR in each up CELL, robot loaded. */
  reset() {
    this.hives = [makeHive("red"), makeHive("blue")];
    this.flowers = [4, 4, 4, 4];
    this.falling = FLOWER_SITES.map(() => ({ drop: 0, v: 0 }));
    this.held = HOLD_LIMIT;
    this.nextFlowerTime = -Infinity;
    this.seed = 12345;
    this.free = [];
    // Four POLLEN along each alliance's GARDEN, in the corner (red audience-left, blue rear-right)
    for (let i = 0; i < 4; i++) {
      const x = (-FIELD_HALF_IN + 1.4 + i * 2.8) * IN;
      const y = (-FIELD_HALF_IN + 1.4) * IN;
      this.addFloorPiece(x, y);
      this.addFloorPiece(-x, -y);
    }
    for (const hive of this.hives) {
      const cell = this.upCellOf(hive);
      // Three NECTAR side by side against the closed end; POLLEN then pile up behind them
      for (let i = 0; i < 3; i++) {
        hive.pieces.push({
          kind: "nectar",
          cell,
          col: i,
          row: 0,
          layer: 0,
          xIn: (i - 1) * NECTAR_PITCH_IN,
          slide: 0,
          slideV: 0,
          age: 0
        });
      }
    }
  }

  /** Puts a POLLEN at rest on the tiles. */
  addFloorPiece(x: number, y: number) {
    this.free.push({ x, y, z: POLLEN_RADIUS, vx: 0, vy: 0, vz: 0 });
  }

  /** Takes the lowest POLLEN out of a FLOWER; the ones above it fall into place. */
  takeFromFlower(site: number) {
    this.flowers[site]--;
    this.falling[site].drop += FLOWER_PITCH_IN;
  }

  /** Where a FLOWER's lowest POLLEN lies (sim frame, m). */
  flowerBottom(site: number): [number, number, number] {
    return [FLOWER_SITES[site].x, FLOWER_SITES[site].y, FLOWER_STACK_START_IN * IN];
  }

  hive(alliance: Alliance): Hive {
    return this.hives[alliance === "red" ? 0 : 1];
  }

  private upCellOf(hive: Hive): HiveCell {
    return hive.angle > 0 ? "rear" : "audience";
  }

  /** Both bars' angles right now (rad, + raises the rear CELL): a shot flies against the HIVEs where they really are. */
  hiveAngles(): { red: number; blue: number } {
    return { red: this.hive("red").angle, blue: this.hive("blue").angle };
  }

  /** The CELL of an alliance's HIVE that faces up (the one to shoot at). */
  upCell(alliance: Alliance): HiveCell {
    return this.upCellOf(this.hive(alliance));
  }

  /** What rests in one CELL (grams, POLLEN count, NECTAR count). */
  cellLoad(alliance: Alliance, cell: HiveCell): { grams: number; pollen: number; nectar: number } {
    let pollen = 0;
    let nectar = 0;
    for (const piece of this.hive(alliance).pieces) {
      if (piece.cell !== cell) continue;
      if (piece.kind === "pollen") pollen++;
      else nectar++;
    }
    return { grams: pollen * POLLEN_GRAMS + nectar * NECTAR_GRAMS, pollen, nectar };
  }

  /**
   * Drops a scored piece into a CELL (the next free spot, middle first). Returns false if the CELL is full.
   * With `from` (where it crossed the mouth, sim frame m) the ball glides in instead of appearing in place.
   */
  addToCell(alliance: Alliance, cell: HiveCell, kind: PieceKind = "pollen", from?: [number, number, number]): boolean {
    const hive = this.hive(alliance);
    const inCell = hive.pieces.filter((p) => p.cell === cell);
    const taken = new Set(inCell.map((p) => p.layer * 1000 + p.row * 10 + p.col));
    // A row holding NECTAR (wider than the grid) is not shared with POLLEN
    const nectarRows = new Set(inCell.filter((p) => p.kind === "nectar").map((p) => p.layer * 100 + p.row));
    for (let layer = 0; layer < 3; layer++) {
      for (let row = 0; row < SLOT_ROWS; row++) {
        if (kind === "pollen" && nectarRows.has(layer * 100 + row)) continue;
        for (const col of COL_ORDER) {
          if (taken.has(layer * 1000 + row * 10 + col)) continue;
          hive.pieces.push({ kind, cell, col, row, layer, slide: 0, slideV: 0, from, age: 0 });
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Advances both HIVE bars and every loose piece by `dt` seconds. With the robot given, its body pushes pieces around;
   * `intakeOn` lets balls ride over the floor wedges into the intake mouth instead of being shoved.
   */
  update(
    dt: number,
    robot?: { x: number; y: number; heading: number; vx: number; vy: number; omega: number },
    intakeOn = false
  ) {
    const body: PhysicsRobot[] =
      robot === undefined ? [] : [{ ...robot, wedgesSolid: !(intakeOn && this.held < HOLD_LIMIT) }];
    this.updateBodies(dt, body);
  }

  /** Same as `update` for any number of robots (a match): each body says itself whether its wedges are solid. */
  updateBodies(dt: number, bodies: PhysicsRobot[]) {
    if (dt <= 0) return;
    for (const stack of this.falling) {
      stack.v = stack.drop === 0 ? 0 : stack.v + GRAVITY_IN * dt;
      stack.drop = Math.max(0, stack.drop - stack.v * dt);
    }
    for (const hive of this.hives) {
      this.updateHive(hive, dt);
      this.rollPieces(hive, dt);
    }
    stepPieces(
      this.free,
      dt,
      { x: FIELD_HALF_IN * IN, y: FIELD_HALF_IN * IN },
      SOLIDS,
      bodies,
      hiveSolids(this.hiveAngles())
    );
  }

  /**
   * Pieces in the CELL that tipped down roll toward its open mouth and fall out onto the tiles; in the CELL that is up they
   * stay against the closed end (and roll back there if the bar swings the other way before they get out).
   */
  private rollPieces(hive: Hive, dt: number) {
    const tilt = Math.abs(hive.angle);
    const c = Math.cos(hive.angle);
    const s = Math.sin(hive.angle);
    const keep: CellPiece[] = [];
    for (const piece of hive.pieces) {
      if (!settled(piece)) {
        piece.age += dt;
        keep.push(piece);
        continue;
      }
      const side = piece.cell === "rear" ? 1 : -1;
      // Positive = downhill toward the mouth
      const downhill = -side * hive.angle;
      if (tilt > SLIDE_MIN_TILT || piece.slide > 0) {
        const accel = ROLL_FACTOR * GRAVITY_IN * Math.sin(downhill);
        if (tilt > SLIDE_MIN_TILT) piece.slideV += accel * dt;
        piece.slideV *= Math.max(0, 1 - ROLL_DRAG_PER_SECOND * dt);
        piece.slide += piece.slideV * dt;
        if (piece.slide <= 0) {
          piece.slide = 0;
          piece.slideV = Math.max(0, piece.slideV);
        }
      }
      const radius = piece.kind === "nectar" ? 1.8 : 1.4;
      const slot = slotInches(piece);
      if (Math.abs(slot.along) - radius > CELL_MOUTH_IN) {
        // Out of the mouth: it leaves along the bar, downhill, with the speed it rolled up
        const at = pieceField(hive, piece);
        const speed = piece.slideV * IN;
        this.free.push({
          x: at[0],
          y: at[1],
          z: at[2],
          // Balls don't leave in perfect lanes: they tumble over the tray's edge, so each gets some sideways drift and speed
          vx: (this.random() - 0.5) * 0.6,
          vy: side * c * speed * (0.85 + 0.3 * this.random()),
          vz: side * s * speed,
          nectar: piece.kind === "nectar" ? hive.alliance : undefined
        });
        continue;
      }
      keep.push(piece);
    }
    hive.pieces = keep;
  }

  private updateHive(hive: Hive, dt: number) {
    const steps = Math.max(1, Math.ceil(dt / INTEGRATION_STEP));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      // Sum what rests in the bar's CELLs: mass * y (gravity torque arm) and mass * r^2 (inertia), inches / pounds
      let moment = 0;
      let inertia = 0;
      const c = Math.cos(hive.angle);
      const s = Math.sin(hive.angle);
      for (const piece of hive.pieces) {
        if (!settled(piece)) continue;
        const slot = slotInches(piece);
        const mass = piece.kind === "pollen" ? POLLEN_LB : NECTAR_LB;
        const y = slot.along * c - slot.across * s;
        const z = slot.along * s + slot.across * c;
        moment += mass * y;
        inertia += mass * (y * y + z * z);
      }
      const barTorque = BAR_MASS * GRAVITY_IN * BAR_COM_ABOVE_PIVOT * Math.sin(hive.angle);
      const torque = barTorque - GRAVITY_IN * moment;
      hive.omega += (torque / (BAR_INERTIA + inertia)) * h;
      hive.omega *= Math.max(0, 1 - BAR_DAMPING_PER_SECOND * h);
      hive.angle += hive.omega * h;
      if (Math.abs(hive.angle) > HIVE_TILT) {
        hive.angle = Math.sign(hive.angle) * HIVE_TILT;
        // The stop: bounce back a little (never off it while the torque holds it there)
        hive.omega = Math.sign(hive.angle) * hive.omega > 0 ? -STOP_RESTITUTION * hive.omega : hive.omega;
      }
    }
    const side = hive.angle > 0 ? 1 : -1;
    if (Math.abs(hive.angle) >= HIVE_TILT - 1e-6 && side !== hive.side && Math.abs(hive.omega) < 0.05) {
      hive.side = side;
      hive.tips++;
    }
  }

  /**
   * The intake: takes POLLEN off the floor that touches the intake mouth, and one POLLEN out of a FLOWER when the
   * pollinator wedge is in its bottom opening. Only while there is room (G407: at most 4).
   */
  intake(robot: { x: number; y: number; heading: number }, now: number, holder: PieceHolder = this): IntakeResult {
    const result: IntakeResult = { floor: 0, flower: -1 };
    if (holder.held >= HOLD_LIMIT) return result;
    const c = Math.cos(robot.heading);
    const s = Math.sin(robot.heading);
    const keep: FieldPiece[] = [];
    for (const piece of this.free) {
      // Only POLLEN near the tiles go in (not NECTAR, not one that is flying past)
      if (holder.held >= HOLD_LIMIT || piece.nectar !== undefined || piece.z > POLLEN_RADIUS + 0.03) {
        keep.push(piece);
        continue;
      }
      const dx = piece.x - robot.x;
      const dy = piece.y - robot.y;
      const lx = (dx * c + dy * s) / IN;
      const ly = (-dx * s + dy * c) / IN;
      // A floor ball counts once its edge overlaps the pickup zone
      if (
        Math.abs(lx - INTAKE_MOUTH_FORWARD_IN) <= INTAKE_MOUTH_DEPTH_IN / 2 + 1.4 &&
        Math.abs(ly) <= INTAKE_MOUTH_WIDTH_IN / 2 + 1.4
      ) {
        holder.held++;
        result.floor++;
      } else {
        keep.push(piece);
      }
    }
    this.free = keep;

    if (holder.held < HOLD_LIMIT && now >= holder.nextFlowerTime) {
      const tipX = robot.x + c * WEDGE_TIP_FORWARD_IN * IN;
      const tipY = robot.y + s * WEDGE_TIP_FORWARD_IN * IN;
      for (let i = 0; i < FLOWER_SITES.length; i++) {
        const site = FLOWER_SITES[i];
        if (this.flowers[i] <= 0) continue;
        const rx = tipX - site.x;
        const ry = tipY - site.y;
        const out = (rx * site.outward[0] + ry * site.outward[1]) / IN;
        const along = (-rx * site.outward[1] + ry * site.outward[0]) / IN;
        // Facing the FLOWER's wall, wedge tip inside its bottom opening
        const facing = -(c * site.outward[0] + s * site.outward[1]);
        if (
          facing >= 0.85 &&
          Math.abs(along) <= FLOWER_FOOT_ALONG_IN &&
          out >= -FLOWER_FROM_WALL_IN &&
          out <= FLOWER_FOOT_DEEP_IN - 2.5
        ) {
          this.takeFromFlower(i);
          holder.held++;
          holder.nextFlowerTime = now + FLOWER_PICKUP_PERIOD;
          result.flower = i;
          break;
        }
      }
    }
    return result;
  }

  /** Pieces resting in an alliance's up CELL right now (each worth 2 at the end of the match). */
  upCellCount(alliance: Alliance): number {
    const hive = this.hive(alliance);
    const up = this.upCellOf(hive);
    return hive.pieces.filter((p) => p.cell === up).length;
  }

  /** True while an alliance's HIVE is swinging (between its stops): nothing scores in it then. */
  isTipping(alliance: Alliance): boolean {
    const hive = this.hive(alliance);
    return Math.abs(hive.angle) < HIVE_TILT - 0.5 * DEG || Math.abs(hive.omega) > 0.05;
  }

  // -------------------------------------------------------------------------------------------
  // Network snapshots (multiplayer): the host sends its world, everyone else replaces theirs with it
  // -------------------------------------------------------------------------------------------

  toSnapshot(): WorldSnapshot {
    const f: number[] = [];
    for (const p of this.free) {
      f.push(
        r4(p.x),
        r4(p.y),
        r4(p.z),
        r4(p.vx),
        r4(p.vy),
        r4(p.vz),
        p.nectar === undefined ? 0 : p.nectar === "red" ? 1 : 2
      );
    }
    return {
      h: this.hives.map((hive) => [
        r4(hive.angle),
        r4(hive.omega),
        hive.side,
        hive.tips,
        hive.pieces.map((p) => [
          p.kind === "pollen" ? 0 : 1,
          p.cell === "rear" ? 0 : 1,
          p.col,
          p.row,
          p.layer,
          p.xIn ?? NaN,
          r4(p.slide),
          r4(p.slideV),
          r4(p.age),
          ...(p.from === undefined ? [] : p.from.map(r4))
        ])
      ]),
      f,
      fl: [...this.flowers],
      held: this.held,
      seed: this.seed
    };
  }

  applySnapshot(snap: WorldSnapshot) {
    this.hives = snap.h.map(([angle, omega, side, tips, pieces], i) => ({
      alliance: i === 0 ? "red" : "blue",
      pivotX: ((i === 0 ? -HIVE_PIVOT_X_IN : HIVE_PIVOT_X_IN) * IN) as number,
      angle,
      omega,
      side,
      tips,
      pieces: pieces.map((a) => ({
        kind: a[0] === 0 ? "pollen" : "nectar",
        cell: a[1] === 0 ? "rear" : "audience",
        col: a[2],
        row: a[3],
        layer: a[4],
        // JSON turns NaN into null
        xIn: typeof a[5] === "number" && isFinite(a[5]) ? a[5] : undefined,
        slide: a[6],
        slideV: a[7],
        age: a[8],
        from: a.length >= 12 ? ([a[9], a[10], a[11]] as [number, number, number]) : undefined
      }))
    })) as Hive[];
    this.free = [];
    for (let i = 0; i + 6 < snap.f.length; i += 7) {
      const kind = snap.f[i + 6];
      this.free.push({
        x: snap.f[i],
        y: snap.f[i + 1],
        z: snap.f[i + 2],
        vx: snap.f[i + 3],
        vy: snap.f[i + 4],
        vz: snap.f[i + 5],
        nectar: kind === 1 ? "red" : kind === 2 ? "blue" : undefined
      });
    }
    // Another player took one: the rest fall here too (and a ball put back lifts them again)
    snap.fl.forEach((left, i) => {
      const stack = this.falling[i];
      stack.drop = Math.max(0, stack.drop + (this.flowers[i] - left) * FLOWER_PITCH_IN);
    });
    this.flowers = [...snap.fl];
    this.held = snap.held;
    this.seed = snap.seed;
  }

  // -------------------------------------------------------------------------------------------
  // What the 3D views draw (all in the sim frame unless named "log")
  // -------------------------------------------------------------------------------------------

  /** Every POLLEN on the field: floor, FLOWER stacks, resting in CELLs. In the FTC log frame. */
  pollenLog(): [number, number, number][] {
    const out: [number, number, number][] = [];
    for (const piece of this.free)
      if (piece.nectar === undefined) out.push(simToLogTranslation([piece.x, piece.y, piece.z]));
    FLOWER_SITES.forEach((site, i) => {
      for (let k = 0; k < this.flowers[i]; k++) {
        out.push(
          simToLogTranslation([
            site.x,
            site.y,
            (FLOWER_STACK_START_IN + k * FLOWER_PITCH_IN + this.falling[i].drop) * IN
          ])
        );
      }
    });
    for (const hive of this.hives) {
      for (const piece of hive.pieces) {
        if (piece.kind === "pollen") out.push(simToLogTranslation(pieceField(hive, piece)));
      }
    }
    return out;
  }

  /** NECTAR in an alliance's CELLs, in the FTC log frame. */
  nectarLog(alliance: Alliance): [number, number, number][] {
    const hive = this.hive(alliance);
    const out = hive.pieces.filter((p) => p.kind === "nectar").map((p) => simToLogTranslation(pieceField(hive, p)));
    for (const piece of this.free)
      if (piece.nectar === alliance) out.push(simToLogTranslation([piece.x, piece.y, piece.z]));
    return out;
  }

  /** The POLLEN in the robot, queued along the transfer as the CAD draws them (next to launch first), log frame. */
  heldLog(robot: { x: number; y: number; heading: number }, held = this.held): [number, number, number][] {
    const c = Math.cos(robot.heading);
    const s = Math.sin(robot.heading);
    const out: [number, number, number][] = [];
    for (let i = 0; i < Math.min(held, HELD_QUEUE_IN.length); i++) {
      const [fx, fy, fz] = HELD_QUEUE_IN[i];
      out.push(simToLogTranslation([robot.x + (fx * c - fy * s) * IN, robot.y + (fx * s + fy * c) * IN, fz * IN]));
    }
    return out;
  }

  /** A HIVE bar's pose for the 3D field: translation and quaternion (w, x, y, z), in the FTC log frame. */
  hivePose(alliance: Alliance): {
    translation: [number, number, number];
    quaternion: [number, number, number, number];
  } {
    const hive = this.hive(alliance);
    const translation = simToLogTranslation<[number, number, number]>([hive.pivotX, 0, HIVE_PIVOT_HEIGHT_IN * IN]);
    // Pitch about the log y axis (= the sim x axis) tips the bar; positive angle raises the far side
    const half = hive.angle / 2;
    return { translation, quaternion: [Math.cos(half), 0, Math.sin(half), 0] };
  }
}

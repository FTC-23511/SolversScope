// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Loose game piece physics for the Drive Competition, copied from the numbers of the auto sim's engine (its
 * `GamePiecePhysics` / `GamePiecePhysicsConfig`, with the BioBuzz repo's overrides in `BioBuzzField.world()`):
 * gravity, bounces on the tiles / walls / obstacles, rolling friction that brings a ball to rest, ball-ball collisions, and the
 * robot's own body pushing balls around (its chassis and floor wedges, as boxes that turn with the robot).
 *
 * Everything is in the sim frame, metres. A piece is a sphere (POLLEN 2.8 in, NECTAR 3.6 in). Pure functions: no DOM, no log.
 */

import { FieldSolid, solidContact } from "./FieldSolids";
import { GAME_PIECES, LOOSE_BALLS } from "./RobotConstants";

const IN = 0.0254;

// GamePiecePhysicsConfig defaults the BioBuzz field keeps. The measurable ones live in RobotConstants.ts (LOOSE_BALLS).
export const GRAVITY = 386.08858267716533 * IN;
/** Ball-ball bounce, and the tangential friction of a ball-ball contact. */
const PIECE_RESTITUTION = LOOSE_BALLS.ballBallRestitution;
const PIECE_FRICTION = LOOSE_BALLS.ballBallFriction;
/** BioBuzzField.world() sets these three to its RESTITUTION (0.55) and the robot to 0.3. */
const FLOOR_RESTITUTION = LOOSE_BALLS.floorRestitution;
const WALL_RESTITUTION = LOOSE_BALLS.wallRestitution;
const OBSTACLE_RESTITUTION = LOOSE_BALLS.obstacleRestitution;
const ROBOT_RESTITUTION = LOOSE_BALLS.robotRestitution;
/** A rolling ball slows at 28 in/s^2 and is at rest below 2 in/s. */
const ROLLING_DECEL = LOOSE_BALLS.rollingDecelInPerSec2 * IN;
const REST_SPEED = LOOSE_BALLS.restSpeedInPerSec * IN;
/** Below this landing speed a ball stops bouncing and rolls. */
const MIN_BOUNCE_SPEED = 0.3;
const MAX_SUBSTEP = 0.005;
/**
 * Most a ball moves in one substep (m). The HIVE trays are 0.25 in thick: a ball moving further than its radius in one step
 * could land on the far side of a wall and be pushed out there (through it). The auto sim limits this to 1 in near its
 * bodies (maxContactTravelInches); half an inch everywhere is cheap.
 */
const MAX_TRAVEL = 0.5 * IN;
const MAX_STEPS = 400;
const CONTACT_ITERATIONS = 3;

export const POLLEN_RADIUS = (GAME_PIECES.pollen.diameterIn / 2) * IN;
export const NECTAR_RADIUS = (GAME_PIECES.nectar.diameterIn / 2) * IN;
/** NECTAR's mass over a POLLEN's (1.6 in the robot repo). */
const NECTAR_MASS_RATIO = GAME_PIECES.nectar.massGrams / GAME_PIECES.pollen.massGrams;

export interface FieldPiece {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Set for a NECTAR (of that alliance's colour); a POLLEN otherwise. */
  nectar?: "red" | "blue";
}

export function pieceRadius(piece: FieldPiece): number {
  return piece.nectar !== undefined ? NECTAR_RADIUS : POLLEN_RADIUS;
}

function pieceMass(piece: FieldPiece): number {
  return piece.nectar !== undefined ? NECTAR_MASS_RATIO : 1;
}

/** Fixed solid (axis-aligned box from the tiles up): the frame's base bars, a FLOWER's foot. Metres. */
export interface SolidBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Height above the tiles (m). */
  height: number;
}

/** A box of the robot's body, in the robot frame (inches, like BioBuzzSimConfig.robotBoxes). */
export interface RobotBox {
  name: string;
  cx: number;
  cy: number;
  hx: number;
  hy: number;
  z0: number;
  z1: number;
  /** The floor wedges are only solid while the intake isn't taking balls in. */
  wedge: boolean;
}

/** The parts of the CAD robot a ball on the tiles can touch (the rest is above a ball's top). From BioBuzzSimConfig.robotBoxes. */
const ROBOT_BOXES: RobotBox[] = [
  { name: "chassis-lower", cx: -0.17, cy: 0, hx: 6.47, hy: 7.09, z0: 0, z1: 4.5, wedge: false },
  { name: "floor-wedges", cx: 6.85, cy: 0, hx: 1.18, hy: 7.09, z0: 0.55, z1: 2.41, wedge: true }
];

export interface PhysicsRobot {
  x: number;
  y: number;
  heading: number;
  vx: number;
  vy: number;
  /** rad/s */
  omega: number;
  /** False while the intake is lowered and has room: balls ride over the wedges into the mouth instead of being shoved. */
  wedgesSolid: boolean;
  /** Its solid boxes near the tiles, when it isn't the team's CAD robot. */
  boxes?: RobotBox[];
}

/** One contact of a sphere with the robot's boxes: pushes the piece out and bounces it off the moving body. */
function collideRobot(piece: FieldPiece, robot: PhysicsRobot) {
  const r = pieceRadius(piece);
  const c = Math.cos(robot.heading);
  const s = Math.sin(robot.heading);
  const dx = piece.x - robot.x;
  const dy = piece.y - robot.y;
  // Piece in the robot frame (m)
  const lx = dx * c + dy * s;
  const ly = -dx * s + dy * c;
  for (const box of robot.boxes ?? ROBOT_BOXES) {
    if (box.wedge && !robot.wedgesSolid) continue;
    const cx = box.cx * IN;
    const cy = box.cy * IN;
    const hx = box.hx * IN;
    const hy = box.hy * IN;
    const z0 = box.z0 * IN;
    const z1 = box.z1 * IN;
    const qx = Math.min(Math.max(lx, cx - hx), cx + hx);
    const qy = Math.min(Math.max(ly, cy - hy), cy + hy);
    const qz = Math.min(Math.max(piece.z, z0), z1);
    let nx = lx - qx;
    let ny = ly - qy;
    const nz = piece.z - qz;
    let dist = Math.hypot(nx, ny, nz);
    if (dist >= r) continue;
    let nzz = nz;
    if (dist < 1e-9) {
      // Centre inside the box: leave by the nearest side (horizontally)
      const left = lx - (cx - hx);
      const right = cx + hx - lx;
      const back = ly - (cy - hy);
      const front = cy + hy - ly;
      const m = Math.min(left, right, back, front);
      nx = m === left ? -1 : m === right ? 1 : 0;
      ny = m === back ? -1 : m === front ? 1 : 0;
      nzz = 0;
      dist = -m;
    } else {
      nx /= dist;
      ny /= dist;
      nzz /= dist;
    }
    const push = r - dist;
    // Normal in the field frame
    const wx = nx * c - ny * s;
    const wy = nx * s + ny * c;
    piece.x += wx * push;
    piece.y += wy * push;
    piece.z += nzz * push;
    // Velocity of the robot at the contact (its drive plus its spin about its centre)
    const px = piece.x - robot.x;
    const py = piece.y - robot.y;
    const rvx = robot.vx - robot.omega * py;
    const rvy = robot.vy + robot.omega * px;
    const relx = piece.vx - rvx;
    const rely = piece.vy - rvy;
    const relz = piece.vz;
    const vn = relx * wx + rely * wy + relz * nzz;
    if (vn < 0) {
      const k = -(1 + ROBOT_RESTITUTION) * vn;
      piece.vx = rvx + relx + k * wx;
      piece.vy = rvy + rely + k * wy;
      piece.vz = relz + k * nzz;
    }
  }
}

function collideSolid(piece: FieldPiece, box: SolidBox) {
  const r = pieceRadius(piece);
  const qx = Math.min(Math.max(piece.x, box.minX), box.maxX);
  const qy = Math.min(Math.max(piece.y, box.minY), box.maxY);
  const qz = Math.min(Math.max(piece.z, 0), box.height);
  let nx = piece.x - qx;
  let ny = piece.y - qy;
  let nz = piece.z - qz;
  let dist = Math.hypot(nx, ny, nz);
  if (dist >= r) return;
  if (dist < 1e-9) {
    const left = piece.x - box.minX;
    const right = box.maxX - piece.x;
    const back = piece.y - box.minY;
    const front = box.maxY - piece.y;
    const m = Math.min(left, right, back, front);
    nx = m === left ? -1 : m === right ? 1 : 0;
    ny = m === back ? -1 : m === front ? 1 : 0;
    nz = 0;
    dist = -m;
  } else {
    nx /= dist;
    ny /= dist;
    nz /= dist;
  }
  const push = r - dist;
  piece.x += nx * push;
  piece.y += ny * push;
  piece.z += nz * push;
  const vn = piece.vx * nx + piece.vy * ny + piece.vz * nz;
  if (vn < 0) {
    const k = -(1 + OBSTACLE_RESTITUTION) * vn;
    piece.vx += k * nx;
    piece.vy += k * ny;
    piece.vz += k * nz;
  }
}

/** A HIVE tray, bar or frame part (any angle): pushes the piece out along the contact normal and bounces it. */
function collideElement(piece: FieldPiece, solid: FieldSolid) {
  const r = pieceRadius(piece);
  const contact = solidContact(solid, [piece.x, piece.y, piece.z], r);
  if (contact === null) return;
  const [nx, ny, nz] = contact.normal;
  const push = r - contact.distance;
  piece.x += nx * push;
  piece.y += ny * push;
  piece.z += nz * push;
  const vn = piece.vx * nx + piece.vy * ny + piece.vz * nz;
  if (vn < 0) {
    const k = -(1 + solid.restitution) * vn;
    piece.vx += k * nx;
    piece.vy += k * ny;
    piece.vz += k * nz;
  }
}

function collidePieces(a: FieldPiece, b: FieldPiece) {
  const ra = pieceRadius(a);
  const rb = pieceRadius(b);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const reach = ra + rb;
  if (Math.abs(dx) >= reach || Math.abs(dy) >= reach || Math.abs(dz) >= reach) return;
  const dist = Math.hypot(dx, dy, dz);
  if (dist >= reach) return;
  let nx: number;
  let ny: number;
  let nz: number;
  if (dist < 1e-9) {
    // Exactly on top of each other (a ball dropped on another): separate sideways
    nx = 1;
    ny = 0;
    nz = 0;
  } else {
    nx = dx / dist;
    ny = dy / dist;
    nz = dz / dist;
  }
  const ma = pieceMass(a);
  const mb = pieceMass(b);
  const overlap = reach - dist;
  // Separate in proportion to the other's mass
  a.x -= nx * overlap * (mb / (ma + mb));
  a.y -= ny * overlap * (mb / (ma + mb));
  a.z -= nz * overlap * (mb / (ma + mb));
  b.x += nx * overlap * (ma / (ma + mb));
  b.y += ny * overlap * (ma / (ma + mb));
  b.z += nz * overlap * (ma / (ma + mb));
  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const rvz = b.vz - a.vz;
  const vn = rvx * nx + rvy * ny + rvz * nz;
  if (vn >= 0) return; // already separating
  const invSum = 1 / ma + 1 / mb;
  const j = (-(1 + PIECE_RESTITUTION) * vn) / invSum;
  a.vx -= (j * nx) / ma;
  a.vy -= (j * ny) / ma;
  a.vz -= (j * nz) / ma;
  b.vx += (j * nx) / mb;
  b.vy += (j * ny) / mb;
  b.vz += (j * nz) / mb;
  // Friction: slows the sliding between the two surfaces, never more than PIECE_FRICTION times the normal impulse
  const tx = rvx - vn * nx;
  const ty = rvy - vn * ny;
  const tz = rvz - vn * nz;
  const tLen = Math.hypot(tx, ty, tz);
  if (tLen > 1e-9) {
    const jt = Math.min(tLen / invSum, PIECE_FRICTION * j);
    const ux = tx / tLen;
    const uy = ty / tLen;
    const uz = tz / tLen;
    a.vx += (jt * ux) / ma;
    a.vy += (jt * uy) / ma;
    a.vz += (jt * uz) / ma;
    b.vx -= (jt * ux) / mb;
    b.vy -= (jt * uy) / mb;
    b.vz -= (jt * uz) / mb;
  }
}

/**
 * Advances every free piece by `dt`: gravity and bounces, rolling to a stop, collisions with each other, the walls, the fixed
 * solids, the HIVE trays / bars / frame (`elements`) and the robot(s). Substeps of at most 5 ms like the auto sim, shorter
 * while anything moves fast enough to cross a thin tray wall in one.
 */
export function stepPieces(
  pieces: FieldPiece[],
  dt: number,
  half: { x: number; y: number },
  solids: SolidBox[],
  robot: PhysicsRobot | PhysicsRobot[] | null,
  elements: FieldSolid[] = []
) {
  const robots = robot === null ? [] : Array.isArray(robot) ? robot : [robot];
  if (pieces.length === 0 || dt <= 0) return;
  let fastest = 0;
  for (const p of pieces) fastest = Math.max(fastest, Math.hypot(p.vx, p.vy, p.vz));
  // Gravity adds speed during the step too
  fastest += GRAVITY * dt;
  const steps = Math.min(MAX_STEPS, Math.max(1, Math.ceil(dt / MAX_SUBSTEP), Math.ceil((fastest * dt) / MAX_TRAVEL)));
  const h = dt / steps;
  for (let step = 0; step < steps; step++) {
    for (const p of pieces) {
      const r = pieceRadius(p);
      const resting = p.z <= r + 1e-6 && p.vz === 0;
      if (!resting) {
        p.vz -= GRAVITY * h;
        p.z += p.vz * h;
      }
      p.x += p.vx * h;
      p.y += p.vy * h;
      if (p.z <= r) {
        p.z = r;
        if (p.vz < -MIN_BOUNCE_SPEED) p.vz = -p.vz * FLOOR_RESTITUTION;
        else p.vz = 0;
      }
      if (p.z <= r + 1e-6 && p.vz === 0) {
        // Rolling on the tiles: slows at a constant rate, and is at rest below the rest speed
        const speed = Math.hypot(p.vx, p.vy);
        if (speed < REST_SPEED) {
          p.vx = 0;
          p.vy = 0;
        } else {
          const k = Math.max(0, speed - ROLLING_DECEL * h) / speed;
          p.vx *= k;
          p.vy *= k;
        }
      }
    }
    for (let iteration = 0; iteration < CONTACT_ITERATIONS; iteration++) {
      for (let i = 0; i < pieces.length; i++) {
        for (let j = i + 1; j < pieces.length; j++) collidePieces(pieces[i], pieces[j]);
      }
      for (const p of pieces) {
        for (const box of solids) collideSolid(p, box);
        for (const solid of elements) collideElement(p, solid);
        for (const body of robots) collideRobot(p, body);
        const r = pieceRadius(p);
        if (Math.abs(p.x) > half.x - r) {
          p.x = Math.sign(p.x) * (half.x - r);
          if (p.vx * Math.sign(p.x) > 0) p.vx = -p.vx * WALL_RESTITUTION;
        }
        if (Math.abs(p.y) > half.y - r) {
          p.y = Math.sign(p.y) * (half.y - r);
          if (p.vy * Math.sign(p.y) > 0) p.vy = -p.vy * WALL_RESTITUTION;
        }
        if (p.z < r) {
          p.z = r;
          if (p.vz < 0) p.vz = 0;
        }
      }
    }
  }
}

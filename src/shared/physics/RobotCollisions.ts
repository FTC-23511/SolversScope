// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Robot-to-robot contact for multi-robot Drive Competition matches.
 *
 * Each robot is its frame footprint (a rectangle that turns with it). Two footprints that overlap are pushed apart along
 * the axis of least overlap (separating-axis test), half each since FTC robots weigh about the same, and the speed they
 * close at is swapped through a low-bounce impulse (bumpers don't bounce much). The contact point also twists both
 * robots a little, so a corner hit spins them like a real hit does. Pure functions, sim frame, metres.
 */

import { DriveState, DrivetrainConfig, robotCorners } from "./DriveSim";

/** Bumper-to-bumper bounce: low, FTC robots mostly shove. */
export const ROBOT_RESTITUTION = 0.15;
/** How much an off-centre hit turns a robot (rad/s per m/s of impact per m of lever arm). Tuned by feel. */
const TWIST = 1.6;

export interface RobotContact {
  /** Indices of the two robots. */
  a: number;
  b: number;
  /** Unit normal from a to b. */
  nx: number;
  ny: number;
  depth: number;
}

function project(points: [number, number][], ax: number, ay: number): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    const d = p[0] * ax + p[1] * ay;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

/**
 * Overlap of two robot footprints: the push direction (a to b) and depth, or null when they don't touch.
 * Separating-axis test on the four edge normals of the two rectangles.
 */
export function footprintOverlap(
  a: { x: number; y: number; heading: number },
  configA: DrivetrainConfig,
  b: { x: number; y: number; heading: number },
  configB: DrivetrainConfig
): { nx: number; ny: number; depth: number } | null {
  // Quick reject on the bounding circles (around the frames' middles, which may sit ahead of the pose points)
  const offA = configA.frameOffset ?? 0;
  const offB = configB.frameOffset ?? 0;
  const ra = Math.hypot(configA.length, configA.width) / 2;
  const rb = Math.hypot(configB.length, configB.width) / 2;
  const dx = b.x + offB * Math.cos(b.heading) - (a.x + offA * Math.cos(a.heading));
  const dy = b.y + offB * Math.sin(b.heading) - (a.y + offA * Math.sin(a.heading));
  if (dx * dx + dy * dy > (ra + rb) * (ra + rb)) return null;
  const ca = robotCorners(a, configA);
  const cb = robotCorners(b, configB);
  const axes: [number, number][] = [
    [Math.cos(a.heading), Math.sin(a.heading)],
    [-Math.sin(a.heading), Math.cos(a.heading)],
    [Math.cos(b.heading), Math.sin(b.heading)],
    [-Math.sin(b.heading), Math.cos(b.heading)]
  ];
  let best: { nx: number; ny: number; depth: number } | null = null;
  for (const [ax, ay] of axes) {
    const [minA, maxA] = project(ca, ax, ay);
    const [minB, maxB] = project(cb, ax, ay);
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap <= 0) return null;
    if (best === null || overlap < best.depth) {
      const sign = dx * ax + dy * ay >= 0 ? 1 : -1;
      best = { nx: ax * sign, ny: ay * sign, depth: overlap };
    }
  }
  return best;
}

/** The corner of `corners` deepest along (nx, ny) from the other robot: where the hit lands, for the twist. */
function contactPoint(
  a: { x: number; y: number; heading: number },
  configA: DrivetrainConfig,
  b: { x: number; y: number; heading: number },
  configB: DrivetrainConfig,
  nx: number,
  ny: number
): [number, number] {
  // Corners of b deepest toward a, and of a deepest toward b: average the nearest of each
  const ca = robotCorners(a, configA);
  const cb = robotCorners(b, configB);
  let pa = ca[0];
  let pb = cb[0];
  for (const p of ca) if (p[0] * nx + p[1] * ny > pa[0] * nx + pa[1] * ny) pa = p;
  for (const p of cb) if (p[0] * nx + p[1] * ny < pb[0] * nx + pb[1] * ny) pb = p;
  return [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
}

/**
 * Resolves every touching pair once (call after each drive substep). Robots are moved apart and their velocities changed
 * in place in `states` (each replaced by a new object). Returns the contacts found, for fouls such as pinning.
 */
export function resolveRobotContacts(states: DriveState[], configs: DrivetrainConfig[]): RobotContact[] {
  const contacts: RobotContact[] = [];
  for (let i = 0; i < states.length; i++) {
    for (let j = i + 1; j < states.length; j++) {
      const a = states[i];
      const b = states[j];
      const hit = footprintOverlap(a, configs[i], b, configs[j]);
      if (hit === null) continue;
      const { nx, ny, depth } = hit;
      contacts.push({ a: i, b: j, nx, ny, depth });
      const p = contactPoint(a, configs[i], b, configs[j], nx, ny);
      // Velocity of each robot at the contact point (drive + spin)
      const ra = [p[0] - a.x, p[1] - a.y];
      const rb = [p[0] - b.x, p[1] - b.y];
      const vax = a.vx - a.omega * ra[1];
      const vay = a.vy + a.omega * ra[0];
      const vbx = b.vx - b.omega * rb[1];
      const vby = b.vy + b.omega * rb[0];
      const vn = (vbx - vax) * nx + (vby - vay) * ny;
      let na = { ...a, x: a.x - nx * depth * 0.5, y: a.y - ny * depth * 0.5, wallContact: true, pushed: true };
      let nb = { ...b, x: b.x + nx * depth * 0.5, y: b.y + ny * depth * 0.5, wallContact: true, pushed: true };
      if (vn < 0) {
        // Equal masses: each takes half of the (1 + e) normal impulse
        const j2 = (-(1 + ROBOT_RESTITUTION) * vn) / 2;
        // Lever arm of the contact about each centre (2D cross of r and n) twists the robot
        const armA = ra[0] * ny - ra[1] * nx;
        const armB = rb[0] * ny - rb[1] * nx;
        na = { ...na, vx: na.vx - j2 * nx, vy: na.vy - j2 * ny, omega: na.omega - TWIST * j2 * armA };
        nb = { ...nb, vx: nb.vx + j2 * nx, vy: nb.vy + j2 * ny, omega: nb.omega + TWIST * j2 * armB };
      }
      states[i] = na;
      states[j] = nb;
    }
  }
  return contacts;
}

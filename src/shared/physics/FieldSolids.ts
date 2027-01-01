// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Solid field structures a ball bounces off in the air (the HIVE trays, bar and frame): convex prisms, each a convex outline
 * extruded along one axis of its body, and the body turned about the field x axis (a HIVE bar tipping) and moved into place.
 * Both ball engines use them: `PhysicsEngine` (shots in flight) and `PiecePhysics` (loose balls). Sim frame, metres.
 *
 * The contact is exact for a sphere and a prism: the closest point of the prism (the 2D outline and the extrusion range
 * apart), or the shallowest way out when the ball's centre is inside it. Pure: no DOM, no log.
 */

import { Vector3 } from "./vector";

export interface FieldSolid {
  name: string;
  /** Extrusion axis in the body frame: "y" = outline drawn in (x, z), "x" = outline drawn in (y, z). */
  axis: "x" | "y";
  /** Convex outline (m), corners in order around it. */
  outline: [number, number][];
  /** Outward unit normal of each outline edge i -> i+1, and the edge's offset (inside: n.p <= d). */
  edgeNormals: [number, number][];
  edgeOffsets: number[];
  /** Extrusion range along `axis` (m). */
  e0: number;
  e1: number;
  /** Body: turned `angle` rad about the field x axis (+ raises +y), then moved to `origin` (sim frame, m). */
  angle: number;
  origin: Vector3;
  /** World bounding box (m), for a quick reject. */
  min: Vector3;
  max: Vector3;
  /** Bounce off this solid. */
  restitution: number;
}

/** Builds a prism. Outline and range in metres in the body frame; the outline may be wound either way. */
export function makePrism(
  name: string,
  axis: "x" | "y",
  outline: [number, number][],
  e0: number,
  e1: number,
  angle: number,
  origin: Vector3,
  restitution: number
): FieldSolid {
  const n = outline.length;
  const ca = outline.reduce((sum, p) => sum + p[0], 0) / n;
  const cb = outline.reduce((sum, p) => sum + p[1], 0) / n;
  const edgeNormals: [number, number][] = [];
  const edgeOffsets: number[] = [];
  for (let i = 0; i < n; i++) {
    const [a0, b0] = outline[i];
    const [a1, b1] = outline[(i + 1) % n];
    let na = b1 - b0;
    let nb = -(a1 - a0);
    const len = Math.hypot(na, nb) || 1;
    na /= len;
    nb /= len;
    // Point away from the centre
    if (na * (a0 - ca) + nb * (b0 - cb) < 0) {
      na = -na;
      nb = -nb;
    }
    edgeNormals.push([na, nb]);
    edgeOffsets.push(na * a0 + nb * b0);
  }
  const min: Vector3 = [Infinity, Infinity, Infinity];
  const max: Vector3 = [-Infinity, -Infinity, -Infinity];
  for (const [a, b] of outline) {
    for (const e of [e0, e1]) {
      const local: Vector3 = axis === "y" ? [a, e, b] : [e, a, b];
      const p = toWorld(local, angle, origin);
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[k]);
        max[k] = Math.max(max[k], p[k]);
      }
    }
  }
  return { name, axis, outline, edgeNormals, edgeOffsets, e0, e1, angle, origin, min, max, restitution };
}

/** An axis-aligned box in the body frame. */
export function makeBox(
  name: string,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  angle: number,
  origin: Vector3,
  restitution: number
): FieldSolid {
  return makePrism(
    name,
    "y",
    [
      [minX, minZ],
      [maxX, minZ],
      [maxX, maxZ],
      [minX, maxZ]
    ],
    minY,
    maxY,
    angle,
    origin,
    restitution
  );
}

function toWorld(p: Vector3, angle: number, origin: Vector3): Vector3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [origin[0] + p[0], origin[1] + p[1] * c - p[2] * s, origin[2] + p[1] * s + p[2] * c];
}

export interface SolidContact {
  /** Outward unit normal at the contact (sim frame). */
  normal: Vector3;
  /** Signed distance from the ball's centre to the surface (m): negative when the centre is inside. */
  distance: number;
}

/** The contact of a ball (centre `p`, radius `r`) with a solid, or null when they don't touch. */
export function solidContact(solid: FieldSolid, p: Vector3, r: number): SolidContact | null {
  if (
    p[0] < solid.min[0] - r ||
    p[0] > solid.max[0] + r ||
    p[1] < solid.min[1] - r ||
    p[1] > solid.max[1] + r ||
    p[2] < solid.min[2] - r ||
    p[2] > solid.max[2] + r
  ) {
    return null;
  }
  // Into the body frame
  const c = Math.cos(solid.angle);
  const s = Math.sin(solid.angle);
  const dx = p[0] - solid.origin[0];
  const dy = p[1] - solid.origin[1];
  const dz = p[2] - solid.origin[2];
  const lx = dx;
  const ly = dy * c + dz * s;
  const lz = -dy * s + dz * c;
  const a = solid.axis === "y" ? lx : ly;
  const b = lz;
  const e = solid.axis === "y" ? ly : lx;

  // Outline: inside (depth, through which edge) or outside (closest point on the boundary)
  const outline = solid.outline;
  const n = outline.length;
  let maxS = -Infinity;
  let maxEdge = 0;
  for (let i = 0; i < n; i++) {
    const sd = solid.edgeNormals[i][0] * a + solid.edgeNormals[i][1] * b - solid.edgeOffsets[i];
    if (sd > maxS) {
      maxS = sd;
      maxEdge = i;
    }
  }
  const inside2 = maxS <= 0;
  let qa = a;
  let qb = b;
  if (!inside2) {
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      const [a0, b0] = outline[i];
      const [a1, b1] = outline[(i + 1) % n];
      const ea = a1 - a0;
      const eb = b1 - b0;
      const len2 = ea * ea + eb * eb;
      const t = len2 > 0 ? Math.min(1, Math.max(0, ((a - a0) * ea + (b - b0) * eb) / len2)) : 0;
      const pa = a0 + t * ea;
      const pb = b0 + t * eb;
      const d2 = (a - pa) * (a - pa) + (b - pb) * (b - pb);
      if (d2 < best) {
        best = d2;
        qa = pa;
        qb = pb;
      }
    }
  }
  const inside1 = e >= solid.e0 && e <= solid.e1;
  const qe = Math.min(solid.e1, Math.max(solid.e0, e));

  let na: number;
  let nb: number;
  let ne: number;
  let distance: number;
  if (!inside2 || !inside1) {
    const va = a - qa;
    const vb = b - qb;
    const ve = e - qe;
    const dist = Math.hypot(va, vb, ve);
    if (dist >= r) return null;
    if (dist < 1e-12) return null;
    na = va / dist;
    nb = vb / dist;
    ne = ve / dist;
    distance = dist;
  } else {
    // Centre inside: leave by the shallowest way (through an outline edge or an end)
    const depth2 = -maxS;
    const depthLo = e - solid.e0;
    const depthHi = solid.e1 - e;
    if (depth2 <= depthLo && depth2 <= depthHi) {
      na = solid.edgeNormals[maxEdge][0];
      nb = solid.edgeNormals[maxEdge][1];
      ne = 0;
      distance = -depth2;
    } else if (depthLo <= depthHi) {
      na = 0;
      nb = 0;
      ne = -1;
      distance = -depthLo;
    } else {
      na = 0;
      nb = 0;
      ne = 1;
      distance = -depthHi;
    }
  }
  // Back to the field frame
  const nx = solid.axis === "y" ? na : ne;
  const nyl = solid.axis === "y" ? ne : na;
  const nzl = nb;
  return { normal: [nx, nyl * c - nzl * s, nyl * s + nzl * c], distance };
}

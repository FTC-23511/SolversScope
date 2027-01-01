// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Smooths how other players' robots are drawn in a multiplayer match.
 *
 * Between network messages every window moves the other robots itself (their last sticks through the drivetrain sim).
 * When a message arrives the robot's true pose replaces that guess, which would show as a small jump. This keeps the
 * difference as an offset that fades out over SMOOTH_SECONDS, so the robot glides onto its true path. Only the jumps
 * are smoothed: normal driving is drawn exactly where the sim has it, with no lag.
 */

export interface SmoothPose {
  x: number;
  y: number;
  heading: number;
}

/** A robot's state as the sim has it (field frame, m, rad, m/s, rad/s). */
export interface SmoothInput extends SmoothPose {
  vx: number;
  vy: number;
  omega: number;
}

/** How long a correction takes to fade (to ~5%: three time constants). */
export const SMOOTH_SECONDS = 0.15;
/** A jump bigger than this is a teleport (reset, new match): drawn at once. */
const TELEPORT_M = 0.75;

function wrap(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export class PoseSmoother {
  private robots = new Map<string, { last: SmoothInput; ox: number; oy: number; oh: number }>();

  /**
   * Call once per frame with every robot to draw (by a stable id) and the frame's length. Returns the pose to draw for
   * each id.
   */
  update(robots: Map<string, SmoothInput>, dt: number): Map<string, SmoothPose> {
    const out = new Map<string, SmoothPose>();
    const fade = dt > 0 ? Math.exp(-dt / (SMOOTH_SECONDS / 3)) : 1;
    for (const [id, state] of robots) {
      const prev = this.robots.get(id);
      let ox = 0,
        oy = 0,
        oh = 0;
      if (prev !== undefined && dt > 0) {
        // Where it would be if it had kept moving smoothly; the difference from the sim's pose is a correction
        const jx = prev.last.x + prev.last.vx * dt - state.x;
        const jy = prev.last.y + prev.last.vy * dt - state.y;
        const jh = wrap(prev.last.heading + prev.last.omega * dt - state.heading);
        ox = (prev.ox + jx) * fade;
        oy = (prev.oy + jy) * fade;
        oh = wrap(prev.oh + jh) * fade;
        if (Math.hypot(ox, oy) > TELEPORT_M) ox = oy = oh = 0;
      } else if (prev !== undefined) {
        ({ ox, oy, oh } = prev);
      }
      this.robots.set(id, { last: { ...state }, ox, oy, oh });
      out.set(id, { x: state.x + ox, y: state.y + oy, heading: wrap(state.heading + oh) });
    }
    for (const id of [...this.robots.keys()]) if (!robots.has(id)) this.robots.delete(id);
    return out;
  }

  clear() {
    this.robots.clear();
  }
}

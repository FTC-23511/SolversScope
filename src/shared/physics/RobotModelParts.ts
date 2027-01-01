// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The moving parts of the team robot model ("BioBuzz CAD"): turret, hood, intake and pollinator, as the robot repo's sim
 * places them (BioBuzzSim.robotComponents(), pivots from BioBuzzSimConfig.MODEL_*; the model's own pivots must match).
 * Poses are in the robot frame (m, +X forward, +Z up), in the model's component order, for the 3D field's
 * "Component" sources. Pure: no DOM, no log.
 */

const IN = 0.0254;

// BioBuzzSimConfig.MODEL_* (inches). The turret pivot is RobotGeometry.TURRET_OFFSET_X.
const TURRET_PIVOT_X = -2.119;
const TURRET_PIVOT_Z = 10.2;
const HOOD_HINGE_FORWARD = 2.056;
const HOOD_HINGE_Z = 12.599;
const INTAKE_X = 6.299;
const INTAKE_Z = 4.292;
/** Radians the model's intake part is pitched from its CAD pose (positive lowers it). */
const INTAKE_PITCH = 0.248;
const POLLINATOR_PIVOT_X = 4.437;
const POLLINATOR_PIVOT_Z = 5.103;

/** The hood's travel (robot repo Constants.MIN_HOOD_ANGLE / MAX_HOOD_ANGLE, radians). */
export const HOOD_MIN = (1 * Math.PI) / 180;
export const HOOD_MAX = (13 * Math.PI) / 180;

export type PartPose = { translation: [number, number, number]; quaternion: [number, number, number, number] };

/** WPILib Rotation3d(0, pitch, yaw) as a quaternion (w, x, y, z): yaw about Z after pitch about Y. */
function pitchYaw(pitch: number, yaw: number): [number, number, number, number] {
  const cy = Math.cos(yaw / 2);
  const sy = Math.sin(yaw / 2);
  const cp = Math.cos(pitch / 2);
  const sp = Math.sin(pitch / 2);
  return [cy * cp, -sy * sp, cy * sp, sy * cp];
}

/** A hood angle for a shot this far from the target: flat up close, raised for long shots (looks like the real hood). */
export function hoodForDistance(distanceM: number): number {
  const f = Math.max(0, Math.min(1, (distanceM - 0.6) / 1.8));
  return HOOD_MIN + (HOOD_MAX - HOOD_MIN) * f;
}

/** Turret, hood, intake, pollinator poses for a turret angle (deg from straight ahead) and hood angle (rad). */
export function robotParts(turretYawDeg: number, hood: number = HOOD_MIN): PartPose[] {
  const yaw = (turretYawDeg * Math.PI) / 180;
  const pivotX = TURRET_PIVOT_X * IN;
  const hinge = HOOD_HINGE_FORWARD * IN;
  return [
    { translation: [pivotX, 0, TURRET_PIVOT_Z * IN], quaternion: pitchYaw(0, yaw) },
    {
      translation: [pivotX + hinge * Math.cos(yaw), hinge * Math.sin(yaw), HOOD_HINGE_Z * IN],
      quaternion: pitchYaw(hood, yaw)
    },
    { translation: [INTAKE_X * IN, 0, INTAKE_Z * IN], quaternion: pitchYaw(INTAKE_PITCH, 0) },
    { translation: [POLLINATOR_PIVOT_X * IN, 0, POLLINATOR_PIVOT_Z * IN], quaternion: pitchYaw(0, 0) }
  ];
}

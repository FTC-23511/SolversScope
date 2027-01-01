// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Live match score for a BioBuzz robot-code sim run, recomputed at the playhead and drawn over the 3D field.
 *
 * AUTO points from the Competition Manual (Table 10-2), which the robot repo's game.md also lists:
 *   LEAVE 3 (no longer touching the perimeter wall), PARK 5 (touching your LOADING ZONE), HIVE TIP 20.
 * Balls in a CELL (2 each) and FLOWER/GARDEN points only count in TELEOP, so they are shown as a count
 * but add no points to an AUTO score.
 *
 * Tips count both HIVEs' counters, like the Multisim compare panel. LEAVE and PARK are assessed at the
 * end of AUTO from the robot's actual pose, so before then they are PROVISIONAL: what they would be if AUTO ended now
 * (they can turn off again if the robot goes back to the wall or out of the zone).
 */

import LoggableType from "../shared/log/LoggableType";
import { applyKeyPrefix } from "../shared/log/LogKeyUtils";
import { BIOBUZZ } from "../shared/physics/GamePresets";
import { getMultisimSummary } from "./multisimStats";

const IN = 0.0254;

export const POINTS = { leave: 3, park: 5, tip: 20 };

/** Inner wall face from the field CAD (game.md): 70.674 in from center, not the nominal 72. */
const WALL_HALF = 70.674 * IN;
/** Closer to a wall than this counts as touching it. */
const WALL_TOUCH = 1.5 * IN;
/** The robot starts in an 18 in cube (R102). */
const ROBOT_HALF = 9 * IN;
const AUTO_SECONDS = 30;

const K = {
  robotX: "RealOutputs/Field/Robot/translation/x",
  robotY: "RealOutputs/Field/Robot/translation/y",
  robotRot: "RealOutputs/Field/Robot/rotation/value",
  redTips: "RealOutputs/Sim/Hive/redTips",
  blueTips: "RealOutputs/Sim/Hive/blueTips"
};

/** One alliance's row values on the match display. */
export type BoardSide = {
  leavePark: number;
  hive: number;
  flower: number;
  garden: number;
  foul: number;
  total: number;
};

/**
 * A full match's scoreboard (Drive Competition multiplayer / bot matches): both alliances, their teams, the period and clock.
 * When a LiveScore carries one, the scoreboard shows it instead of the single-robot AUTO score.
 */
export type MatchBoard = {
  /** "AUTO", "TELEOP", "AUTO Complete", "Match Complete", ... */
  title: string;
  clockSeconds: number;
  final: boolean;
  red: BoardSide;
  blue: BoardSide;
  /** Up to two names per alliance (plain text, escaped when drawn). */
  teams: { red: string[]; blue: string[] };
};

export type LiveScore = {
  board?: MatchBoard;
  /** Seconds since AUTO started (can be negative before it). */
  elapsed: number;
  tips: number;
  tipPoints: number;
  leave: boolean;
  park: boolean;
  /** True once AUTO is over, so LEAVE and PARK are final. */
  final: boolean;
  /** Points banked (tips) + LEAVE and PARK if true right now. */
  total: number;
  /** Balls scored through a CELL mouth so far (worth 1 each only at the end of TELEOP). */
  cellBalls: number;
  shots: number;
  alliance: "red" | "blue";
};

/** Times (absolute) each step of a counter happened. */
function stepTimes(key: string): number[] {
  const set = window.log.getNumber(key, -Infinity, Infinity);
  const times: number[] = [];
  if (set === undefined) return times;
  for (let i = 1; i < set.values.length; i++) {
    for (let k = set.values[i - 1]; k < set.values[i]; k++) times.push(set.timestamps[i]);
  }
  return times;
}

const tipCache = new Map<string, { keyCount: number; times: number[] }>();

function tipTimes(prefix: string): number[] {
  const keyCount = window.log.getFieldKeys().length;
  const cached = tipCache.get(prefix);
  if (cached !== undefined && cached.keyCount === keyCount) return cached.times;
  const times = [
    ...stepTimes(applyKeyPrefix(prefix, K.redTips)),
    ...stepTimes(applyKeyPrefix(prefix, K.blueTips))
  ].sort((a, b) => a - b);
  tipCache.set(prefix, { keyCount, times });
  return times;
}

type PoseState = { t: number; touchingWall: boolean; inLoadingZone: boolean };
type PoseSeries = { alliance: "red" | "blue"; states: PoseState[] };
const poseCache = new Map<string, { keyCount: number; sampleCount: number; series: PoseSeries }>();

/**
 * Per pose sample from AUTO's start: is the robot touching a perimeter wall, and is it in its LOADING ZONE.
 * LEAVE and PARK are judged from these states at the playhead (and at the end of AUTO once that has passed),
 * so they are earned only when the robot really is off the wall / in the zone then.
 */
function getPoseSeries(prefix: string, start: number): PoseSeries {
  const xs = window.log.getNumber(applyKeyPrefix(prefix, K.robotX), -Infinity, Infinity);
  const keyCount = window.log.getFieldKeys().length;
  const sampleCount = xs?.timestamps.length ?? 0;
  const cached = poseCache.get(prefix);
  if (cached !== undefined && cached.keyCount === keyCount && cached.sampleCount === sampleCount) return cached.series;

  const series: PoseSeries = { alliance: "blue", states: [] };
  const ys = window.log.getNumber(applyKeyPrefix(prefix, K.robotY), -Infinity, Infinity);
  const rots = window.log.getNumber(applyKeyPrefix(prefix, K.robotRot), -Infinity, Infinity);
  if (xs !== undefined && ys !== undefined && xs.timestamps.length > 0 && ys.values.length > 0) {
    // Alliance from where the robot starts: red is on the -X wall (log y < 0)
    const first = xs.timestamps.findIndex((t) => t >= start - 1e-6);
    const startIndex = first < 0 ? 0 : first;
    const startY = ys.values[Math.min(startIndex, ys.values.length - 1)];
    series.alliance = startY < 0 ? "red" : "blue";
    const lz = BIOBUZZ.zones.find((zone) => zone.kind === "loading" && zone.alliance === series.alliance);
    let yi = 0;
    let ri = 0;
    for (let i = startIndex; i < xs.timestamps.length; i++) {
      const t = xs.timestamps[i];
      // Latest y / rotation sample at or before this x sample
      while (yi + 1 < ys.timestamps.length && ys.timestamps[yi + 1] <= t + 1e-9) yi++;
      while (rots !== undefined && ri + 1 < rots.timestamps.length && rots.timestamps[ri + 1] <= t + 1e-9) ri++;
      const heading = rots !== undefined && rots.values.length > 0 ? rots.values[ri] : 0;
      // Log (x, y) -> sim (y, -x)
      const x = ys.values[yi];
      const y = -xs.values[i];
      const half = ROBOT_HALF * (Math.abs(Math.cos(heading)) + Math.abs(Math.sin(heading)));
      series.states.push({
        t,
        touchingWall:
          x - half <= -WALL_HALF + WALL_TOUCH ||
          x + half >= WALL_HALF - WALL_TOUCH ||
          y - half <= -WALL_HALF + WALL_TOUCH ||
          y + half >= WALL_HALF - WALL_TOUCH,
        inLoadingZone:
          lz !== undefined && x + half >= lz.minX && x - half <= lz.maxX && y + half >= lz.minY && y - half <= lz.maxY
      });
    }
  }
  poseCache.set(prefix, { keyCount, sampleCount, series });
  return series;
}

/** The robot's state at `time` (latest sample at or before it), or null when there is no pose yet. */
function stateAt(series: PoseSeries, time: number): PoseState | null {
  let lo = 0;
  let hi = series.states.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series.states[mid].t <= time + 1e-9) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found < 0 ? null : series.states[found];
}

/** Live score at `time` for the run under `prefix`, or null when it isn't a robot-code sim log. */
export function getLiveScore(prefix: string, time: number): LiveScore | null {
  const summary = getMultisimSummary(prefix);
  if (!summary.isSim) return null;
  if (window.log.getType(applyKeyPrefix(prefix, K.robotX)) !== LoggableType.Number) return null;

  const elapsed = time - summary.start;
  const series = getPoseSeries(prefix, summary.start);
  // Judged where the robot is now; after AUTO ends, where it was when AUTO ended
  const state = stateAt(series, Math.min(time, summary.start + AUTO_SECONDS));
  const leave = state !== null && !state.touchingWall;
  const park = state !== null && state.inLoadingZone;

  const tips = tipTimes(prefix).filter((t) => t <= time + 1e-9 && t - summary.start <= AUTO_SECONDS + 1e-6).length;
  const tipPoints = tips * POINTS.tip;
  const total = tipPoints + (leave ? POINTS.leave : 0) + (park ? POINTS.park : 0);
  return {
    elapsed,
    tips,
    tipPoints,
    leave,
    park,
    final: elapsed >= AUTO_SECONDS,
    total,
    cellBalls: summary.scoreTimes.filter((t) => t <= time + 1e-9).length,
    shots: summary.launchTimes.filter((t) => t <= time + 1e-9).length,
    alliance: series.alliance
  };
}

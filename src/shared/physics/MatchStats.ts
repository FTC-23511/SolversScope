// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * One player's result from a finished Drive Competition match, for the leaderboard (src/hub/leaderboard/Leaderboard.ts).
 *
 * Points contributed: the robot's own LEAVE / PARK points, plus its share of the alliance's HIVE points (TIPs and CELL
 * balls) by how many of the alliance's hits were its own, plus an even share of the GARDEN points. Fouls aren't anyone's
 * contribution. So an alliance's robots add up to its score minus foul points.
 */

import { MATCH_POINTS, MatchWorld } from "./MatchWorld";

export interface MatchResult {
  outcome: "W" | "L" | "T";
  /** Points this robot contributed (see above). */
  points: number;
  /** Its alliance's final score. */
  alliance: number;
  hits: number;
  shots: number;
  /** HIVE TIPs its alliance scored. */
  tips: number;
  /** 1 if it was parked in its LOADING ZONE at the end. */
  park: number;
  /**
   * Which leaderboard it counts on: "solo" = only you and bots, "multi" = at least one other person played. Set by the
   * multiplayer session (computeMatchResult doesn't know who was a person).
   */
  mode?: LeaderboardMode;
}

export type LeaderboardMode = "solo" | "multi";

/** The result for the robot in `slot`, or null if the match isn't over or that robot isn't in it. */
export function computeMatchResult(match: MatchWorld, slot: number): MatchResult | null {
  if (match.phase !== "post") return null;
  const robot = match.robot(slot);
  if (robot === undefined) return null;
  const score = match.score();
  const mine = robot.alliance === "red" ? score.red : score.blue;
  const theirs = robot.alliance === "red" ? score.blue : score.red;
  const team = match.robots.filter((r) => r.alliance === robot.alliance);
  const teamHits = team.reduce((sum, r) => sum + r.hits, 0);
  const own =
    (robot.leave ? MATCH_POINTS.leave : 0) + (robot.autoPark ? MATCH_POINTS.park : 0) + (robot.endPark ? MATCH_POINTS.park : 0);
  const hiveShare = teamHits > 0 ? (mine.hive * robot.hits) / teamHits : mine.hive / Math.max(1, team.length);
  const gardenShare = mine.garden / Math.max(1, team.length);
  const alliance = Math.max(0, Math.round(mine.total));
  const points = Math.max(0, Math.min(alliance, Math.round(own + hiveShare + gardenShare)));
  return {
    outcome: mine.total > theirs.total ? "W" : mine.total < theirs.total ? "L" : "T",
    points,
    alliance,
    hits: robot.hits,
    shots: Math.max(robot.shots, robot.hits),
    tips: mine.tips,
    park: robot.endPark ? 1 : 0
  };
}

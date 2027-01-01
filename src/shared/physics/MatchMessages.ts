// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Checks what other players' computers send in a multiplayer match before any of it is used. Anyone can join a lobby with
 * the app's public key and send anything, so every value is rebuilt here as a plain number, a known word or a short id: text
 * can't reach the screen as HTML, and a huge count can't freeze the app. What a real host sends passes unchanged.
 */

import type { FlyingShot, MatchPhase, MatchSnapshot, RobotSnapshot } from "./MatchWorld";
import type { WorldSnapshot } from "./TeleopWorld";

const PHASES: MatchPhase[] = ["pregame", "auto", "transition", "teleop", "post"];
const MAX_ROBOTS = 4;
const MAX_FREE_PIECES = 300;
const MAX_CELL_PIECES = 100;
const MAX_PATH_POINTS = 2000;
/** More shots than this in the air at once can't come from four robots. */
export const MAX_SHOTS = 100;

const isNumber = (v: unknown): v is number => typeof v === "number" && isFinite(v);
/** A number kept inside a range, or the fallback if it isn't one (JSON turns NaN and Infinity into null). */
const num = (v: unknown, min: number, max: number, fallback = 0) =>
  isNumber(v) ? Math.max(min, Math.min(max, v)) : fallback;
const whole = (v: unknown, min: number, max: number, fallback = 0) => Math.round(num(v, min, max, fallback));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A player, bot or lobby id: letters, digits and dashes. */
export function isCleanId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9-]{1,64}$/.test(id);
}

function cleanRobot(raw: unknown): RobotSnapshot | null {
  if (!isObject(raw) || !isCleanId(raw.id)) return null;
  if (!Number.isInteger(raw.s) || (raw.s as number) < 0 || (raw.s as number) >= MAX_ROBOTS) return null;
  const st = raw.st;
  if (!Array.isArray(st) || st.length < 7 || !st.slice(0, 7).every(isNumber)) return null;
  const tr = Array.isArray(raw.tr) ? raw.tr : [];
  const robot: RobotSnapshot = {
    s: raw.s as number,
    id: raw.id,
    a: raw.a === 0 ? 0 : 1,
    b: raw.b === 1 ? 1 : 0,
    st: [
      num(st[0], -10, 10),
      num(st[1], -10, 10),
      num(st[2], -1e6, 1e6),
      num(st[3], -50, 50),
      num(st[4], -50, 50),
      num(st[5], -200, 200),
      num(st[6], -1, 20)
    ],
    held: whole(raw.held, 0, 50),
    nft: num(raw.nft, -1e9, 1e9, -1e9),
    // decodeInput, decodeDrivetrain, decodeTurret and cleanModelName check these four
    in: Array.isArray(raw.in) ? raw.in : [],
    dt: Array.isArray(raw.dt) ? raw.dt : [],
    cad: typeof raw.cad === "string" ? raw.cad : "",
    tc: Array.isArray(raw.tc) ? raw.tc : [],
    cm: whole(raw.cm, 0, 2),
    lv: whole(raw.lv, -1, 1, -1),
    ap: whole(raw.ap, -1, 1, -1),
    ep: whole(raw.ep, -1, 1, -1),
    sh: whole(raw.sh, 0, 1e5),
    hi: whole(raw.hi, 0, 1e5),
    tr: [num(tr[0], 0, 100), tr[1] === 1 ? 1 : 0, num(tr[2], -1e4, 1e4), num(tr[3], 0, 100)]
  };
  if (isNumber(raw.ty)) robot.ty = num(raw.ty, -1e4, 1e4);
  return robot;
}

function cleanWorld(raw: unknown): WorldSnapshot | null {
  if (!isObject(raw) || !Array.isArray(raw.h) || raw.h.length !== 2 || !Array.isArray(raw.f) || !Array.isArray(raw.fl))
    return null;
  const h: WorldSnapshot["h"] = [];
  for (const hive of raw.h) {
    if (!Array.isArray(hive) || !isNumber(hive[0]) || !isNumber(hive[1]) || !Array.isArray(hive[4])) return null;
    const pieces: number[][] = [];
    for (const p of hive[4].slice(0, MAX_CELL_PIECES)) {
      // [5] is null when the piece has no place across the CELL yet
      if (!Array.isArray(p) || p.length < 9 || p.length > 12 || !p.every((v, i) => isNumber(v) || i === 5)) continue;
      pieces.push(p.map((v, i) => (i === 5 && !isNumber(v) ? NaN : num(v, -1e6, 1e6))));
    }
    h.push([num(hive[0], -10, 10), num(hive[1], -100, 100), hive[2] === 1 ? 1 : -1, whole(hive[3], 0, 1000), pieces]);
  }
  const f: number[] = [];
  for (let i = 0; i + 6 < raw.f.length && f.length < MAX_FREE_PIECES * 7; i += 7) {
    const piece = raw.f.slice(i, i + 7);
    if (piece.every(isNumber)) f.push(...piece.map((v) => num(v, -1000, 1000)));
  }
  return {
    h,
    f,
    fl: [0, 1, 2, 3].map((i) => whole((raw.fl as unknown[])[i], 0, 20)),
    held: whole(raw.held, 0, 50),
    seed: whole(raw.seed, 0, 4294967295)
  };
}

/** A host's snapshot, or null if it isn't one. */
export function cleanSnapshot(raw: unknown): MatchSnapshot | null {
  if (!isObject(raw) || !isNumber(raw.t) || !isNumber(raw.ms) || !PHASES.includes(raw.phase as MatchPhase)) return null;
  if (!Array.isArray(raw.robots) || raw.robots.length > MAX_ROBOTS) return null;
  const robots = raw.robots.map(cleanRobot);
  if (robots.some((r) => r === null) || new Set(robots.map((r) => r!.s)).size !== robots.length) return null;
  const world = cleanWorld(raw.world);
  if (world === null) return null;
  const fouls = Array.isArray(raw.fouls) ? raw.fouls : [];
  return {
    t: raw.t,
    phase: raw.phase as MatchPhase,
    ms: raw.ms,
    fouls: [whole(fouls[0], 0, 1e4), whole(fouls[1], 0, 1e4)],
    finals: Array.isArray(raw.finals) ? [0, 1, 2, 3].map((i) => whole((raw.finals as unknown[])[i], 0, 1000)) : null,
    robots: robots as RobotSnapshot[],
    world
  };
}

/** A shot the host fired, or null if it isn't one. */
export function cleanShot(raw: unknown): FlyingShot | null {
  if (!isObject(raw) || !Array.isArray(raw.path) || !Array.isArray(raw.final)) return null;
  const { id, owner, fireTime, revealTime, path, final } = raw;
  if (!isNumber(id) || !isNumber(owner) || !isNumber(fireTime) || !isNumber(revealTime)) return null;
  if (path.length < 4 || path.length % 4 !== 0 || path.length > MAX_PATH_POINTS * 4 || !path.every(isNumber))
    return null;
  if (final.length !== 3 || !final.every(isNumber)) return null;
  return {
    id,
    owner: whole(owner, 0, MAX_ROBOTS - 1),
    alliance: raw.alliance === "red" ? "red" : "blue",
    cell: raw.cell === "rear" ? "rear" : "audience",
    fireTime,
    hit: raw.hit === true,
    exitSpeed: num(raw.exitSpeed, 0, 100),
    robotSpeed: num(raw.robotSpeed, 0, 100),
    path: path as number[],
    revealTime: num(revealTime, 0, 60),
    final: final as [number, number, number]
  };
}

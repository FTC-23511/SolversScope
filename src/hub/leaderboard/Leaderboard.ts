// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The Drive Competition leaderboard: every multiplayer match a player finishes is added to their stats on the team's Supabase
 * server 0 (tables + functions in supabase/leaderboard.sql; the app only calls those functions). Solo (only you and
 * bots) and multiplayer (another person played) matches are kept apart: separate stats, ranks and boards.
 *
 * A player is this computer: a random id + secret made on first use and kept in localStorage (no email, no password).
 * Until they pick a username they show as "Unknown user". Matches wait in a queue here until they upload (offline
 * matches against bots upload the next time the server can be reached). Only match numbers are sent, never log data.
 */

import type { LeaderboardMode, MatchResult } from "../../shared/physics/MatchStats";
import { OnlineService } from "../multiplayer/Online";

export const UNKNOWN_USER = "Unknown user";

const STORAGE = {
  id: "solversLbId",
  secret: "solversLbSecret",
  name: "solversLbName",
  pending: "solversLbPending"
};
const MAX_PENDING = 50;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The stats a leaderboard can show, in the order the tab lists them. `min` = what it takes to be ranked. */
export const STATS = [
  { key: "wins", label: "Wins", unit: "" },
  { key: "points", label: "Points contributed", unit: "" },
  { key: "avg_points", label: "Avg points / match", unit: "", min: "3 matches" },
  { key: "best_points", label: "Best match (points)", unit: "" },
  { key: "win_rate", label: "Win rate", unit: "%", min: "5 matches" },
  { key: "matches", label: "Matches played", unit: "" },
  { key: "hits", label: "CELL hits", unit: "" },
  { key: "accuracy", label: "Accuracy", unit: "%", min: "20 shots" },
  { key: "best_alliance", label: "Best alliance score", unit: "" },
  { key: "avg_alliance", label: "Avg alliance score", unit: "", min: "3 matches" },
  { key: "tips", label: "HIVE TIPs", unit: "" },
  { key: "parks", label: "End parks", unit: "" }
] as const;
export type StatKey = (typeof STATS)[number]["key"];

export interface BoardRow {
  rank: number;
  name: string | null;
  value: number;
  matches: number;
  you: boolean;
}

export interface MyStats {
  name: string | null;
  matches: number;
  wins: number;
  losses: number;
  ties: number;
  points: number;
  best_points: number;
  alliance_points: number;
  best_alliance: number;
  hits: number;
  shots: number;
  tips: number;
  parks: number;
  /** Players with at least one match. */
  players: number;
  ranks: Record<string, { value: number | null; rank: number | null; of: number }>;
}

type Pending = { key: string; result: MatchResult };

export class Leaderboard {
  private static instance: Leaderboard | null = null;
  static get(): Leaderboard {
    if (Leaderboard.instance === null) Leaderboard.instance = new Leaderboard();
    return Leaderboard.instance;
  }

  readonly id: string;
  private readonly secret: string;
  private listeners = new Set<() => void>();
  private flushing = false;

  private constructor() {
    let id = read(STORAGE.id);
    let secret = read(STORAGE.secret);
    if (id === null || !/^[0-9a-f-]{36}$/.test(id) || secret === null || secret.length < 32) {
      id = crypto.randomUUID();
      secret = randomHex(24);
      write(STORAGE.id, id);
      write(STORAGE.secret, secret);
      write(STORAGE.name, null);
    }
    this.id = id;
    this.secret = secret;
  }

  /** The username registered on this computer (null = Unknown user). Cached; the server is the truth. */
  get name(): string | null {
    return read(STORAGE.name);
  }

  get pendingCount(): number {
    return this.pending().length;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    this.listeners.forEach((l) => {
      try {
        l();
      } catch (error) {
        console.error(error);
      }
    });
  }

  private pending(): Pending[] {
    try {
      const list = JSON.parse(read(STORAGE.pending) ?? "[]");
      return Array.isArray(list) ? list.filter((p) => typeof p?.key === "string" && typeof p?.result === "object") : [];
    } catch {
      return [];
    }
  }

  private setPending(list: Pending[]) {
    write(STORAGE.pending, list.length === 0 ? null : JSON.stringify(list.slice(-MAX_PENDING)));
  }

  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const client = await OnlineService.get().getClient(0);
    if (client === null) throw new Error("offline");
    const { data, error } = await client.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data as T;
  }

  /** A finished match: queued, then uploaded. */
  recordMatch(result: MatchResult) {
    const list = this.pending();
    list.push({ key: Date.now().toString(36) + "-" + randomHex(6), result });
    this.setPending(list);
    this.emit();
    void this.flush();
  }

  /** Uploads queued matches (kept for later if the server can't be reached). */
  async flush() {
    if (this.flushing) return;
    this.flushing = true;
    let changed = false;
    try {
      for (const item of this.pending()) {
        let status: string;
        try {
          status = await this.rpc<string>("lb_submit", {
            p_id: this.id,
            p_secret: this.secret,
            p_key: item.key,
            p_result: item.result
          });
        } catch (error) {
          console.warn("SolversScope leaderboard: upload failed, will retry", error);
          break;
        }
        if (status === "limit") break;
        // ok, dup (already counted) or invalid (never will be): done with it
        this.setPending(this.pending().filter((p) => p.key !== item.key));
        changed = true;
      }
    } finally {
      this.flushing = false;
      if (changed) this.emit();
    }
  }

  /** Picks or changes the username. "ok" | "taken" | "invalid" | "offline". */
  async register(name: string): Promise<"ok" | "taken" | "invalid" | "offline"> {
    const clean = name.trim().replace(/\s+/g, " ");
    if (!validName(clean)) return "invalid";
    let status: string;
    try {
      status = await this.rpc<string>("lb_register", { p_id: this.id, p_secret: this.secret, p_name: clean });
    } catch (error) {
      console.warn("SolversScope leaderboard: register failed", error);
      return "offline";
    }
    if (status === "ok") {
      write(STORAGE.name, clean);
      this.emit();
      void this.flush();
      return "ok";
    }
    return status === "taken" ? "taken" : "invalid";
  }

  async top(stat: StatKey, limit = 50, mode: LeaderboardMode = "multi"): Promise<BoardRow[]> {
    const rows = await this.rpc<any[]>("lb_top", { p_stat: stat, p_limit: limit, p_id: this.id, p_mode: mode });
    return (rows ?? []).map((r) => ({
      rank: Number(r.rank),
      name: typeof r.name === "string" ? r.name : null,
      value: Number(r.value),
      matches: Number(r.matches),
      you: r.you === true
    }));
  }

  /** This player's stats and ranks on one board (solo or multiplayer), or null before their first match there. */
  async me(mode: LeaderboardMode = "multi"): Promise<MyStats | null> {
    const data = await this.rpc<MyStats | null>("lb_me", { p_id: this.id, p_mode: mode });
    if (data !== null && typeof data === "object") {
      // Keep the cached name in step with the server (e.g. registered in another window)
      if (data.name !== this.name) write(STORAGE.name, data.name);
      return data;
    }
    return null;
  }
}

/** Same rules as the server: 3–20 letters, numbers, spaces, _ . -, and not "Unknown user". */
export function validName(name: string): boolean {
  return /^[A-Za-z0-9 _.\-]{3,20}$/.test(name) && name === name.trim() && !/ {2}/.test(name) && name.toLowerCase() !== "unknown user";
}

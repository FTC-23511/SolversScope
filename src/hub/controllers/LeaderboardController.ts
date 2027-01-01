// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Leaderboard tab (SolversScope): your account (username only), your stats with your global rank in each, then the
 * leaderboards for each stat. Every Drive Competition multiplayer match you finish counts (src/hub/leaderboard/Leaderboard.ts):
 * on the Solo board when it was only you and bots, on the Multiplayer board when another person played.
 * Builds everything in its renderer element; the tab's renderer is a no-op.
 */

import { createUUID } from "../../shared/util";
import type { LeaderboardMode } from "../../shared/physics/MatchStats";
import { BoardRow, Leaderboard, MyStats, STATS, StatKey, UNKNOWN_USER, validName } from "../leaderboard/Leaderboard";
import TabController from "./TabController";

/** While the tab is showing, re-read the server this often. */
const REFRESH_MS = 30000;

function esc(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string
  );
}

function fmt(value: number | null | undefined, unit = ""): string {
  if (value === null || value === undefined || !isFinite(value)) return "—";
  const text = Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1);
  return text + unit;
}

/** "Top 12% · #3 of 25" */
function rankText(rank: number | null, of: number): string {
  if (rank === null || of <= 0) return "";
  const top = Math.max(1, Math.ceil((100 * rank) / of));
  return (of > 1 ? "Top " + top + "% · " : "") + "#" + rank + " of " + of;
}

type State = { stat: StatKey; mode?: LeaderboardMode };

const MODES: { key: LeaderboardMode; label: string; title: string }[] = [
  { key: "multi", label: "👥 Multiplayer", title: "Matches with at least one other person on the field" },
  { key: "solo", label: "🤖 Solo", title: "Matches with only you and bots" }
];

export default class LeaderboardController implements TabController {
  UUID = createUUID();

  private ROOT: HTMLElement;
  private ACCOUNT: HTMLElement;
  private ME: HTMLElement;
  private CHIPS: HTMLElement;
  private MODES: HTMLElement;
  private BOARD: HTMLElement;
  private STATUS: HTMLElement;

  private stat: StatKey = "wins";
  private mode: LeaderboardMode = "multi";
  private lastFetch = 0;
  private fetching = false;
  private me: MyStats | null = null;
  private rows: BoardRow[] = [];
  private error: string | null = null;
  private editingName = false;
  private nameMessage: { text: string; bad: boolean } | null = null;
  /** What the account box shows now (rebuilt only when this changes, so a refresh never clears what you're typing). */
  private accountKey = "";

  constructor(root: HTMLElement) {
    this.ROOT = root.querySelector(".leaderboard") as HTMLElement;
    this.ROOT.innerHTML =
      '<div class="lb-head"><h2>🏆 Leaderboard</h2>' +
      '<span class="lb-status"></span>' +
      '<button type="button" class="lb-refresh" title="Load the latest stats">↻ Refresh</button></div>' +
      '<section class="lb-account"></section>' +
      '<div class="lb-modes" role="tablist"></div>' +
      '<h3>Your stats</h3><section class="lb-me"></section>' +
      '<h3>Leaderboards</h3><div class="lb-chips" role="tablist"></div><section class="lb-board"></section>' +
      '<p class="lb-foot">Every Drive Competition multiplayer match you play from start to finish counts: on the Solo boards when ' +
      "it was only you and bots, on the Multiplayer boards when another person played. " +
      "Points contributed = your own park points, your share of your alliance's HIVE points (by your CELL hits) and an " +
      "even share of its GARDEN points. Your account lives on this computer.</p>";
    const q = (s: string) => this.ROOT.querySelector(s) as HTMLElement;
    this.ACCOUNT = q(".lb-account");
    this.ME = q(".lb-me");
    this.CHIPS = q(".lb-chips");
    this.MODES = q(".lb-modes");
    for (const m of MODES) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.mode = m.key;
      button.innerText = m.label;
      button.title = m.title;
      button.addEventListener("click", () => {
        if (this.mode === m.key) return;
        this.mode = m.key;
        this.me = null;
        this.rows = [];
        this.renderChips();
        void this.load(true);
      });
      this.MODES.appendChild(button);
    }
    this.BOARD = q(".lb-board");
    this.STATUS = q(".lb-status");

    for (const s of STATS) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.dataset.stat = s.key;
      chip.innerText = s.label;
      chip.title = "min" in s ? "Ranked after " + s.min : "";
      chip.addEventListener("click", () => {
        this.stat = s.key;
        this.renderChips();
        void this.load(true);
      });
      this.CHIPS.appendChild(chip);
    }
    q(".lb-refresh").addEventListener("click", () => void this.load(true));
    Leaderboard.get().onChange(() => {
      this.renderAccount();
      void this.load(true);
    });
    this.renderChips();
    this.renderAccount();
    void this.load(true);
  }

  // -------------------------------------------------------------------------------------------
  // Data
  // -------------------------------------------------------------------------------------------

  private async load(force = false) {
    if (this.fetching || (!force && Date.now() - this.lastFetch < REFRESH_MS)) return;
    this.fetching = true;
    this.lastFetch = Date.now();
    this.STATUS.innerText = "Loading…";
    const lb = Leaderboard.get();
    try {
      await lb.flush();
      const stat = this.stat;
      const mode = this.mode;
      const [me, rows] = await Promise.all([lb.me(mode), lb.top(stat, 50, mode)]);
      if (mode === this.mode) {
        this.me = me;
        if (stat === this.stat) this.rows = rows;
      }
      this.error = null;
    } catch (error) {
      console.warn("SolversScope leaderboard:", error);
      this.error = "Can't reach the leaderboard server. Your matches are saved here and upload later.";
    } finally {
      this.fetching = false;
    }
    this.renderAccount();
    this.renderMe();
    this.renderBoard();
    const pending = lb.pendingCount;
    this.STATUS.innerText =
      (this.error === null ? "Updated " + new Date().toLocaleTimeString() : "Offline") +
      (pending > 0 ? " · " + pending + " match" + (pending === 1 ? "" : "es") + " waiting to upload" : "");
  }

  // -------------------------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------------------------

  private renderChips() {
    this.MODES.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
      const on = b.dataset.mode === this.mode;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
    this.CHIPS.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
      const on = b.dataset.stat === this.stat;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
  }

  private renderAccount() {
    const name = Leaderboard.get().name;
    const key = JSON.stringify([name, this.editingName, this.nameMessage]);
    if (key === this.accountKey) return;
    this.accountKey = key;
    const message =
      this.nameMessage === null
        ? ""
        : '<div class="lb-msg' + (this.nameMessage.bad ? " bad" : "") + '">' + esc(this.nameMessage.text) + "</div>";
    if (name !== null && !this.editingName) {
      this.ACCOUNT.innerHTML =
        '<div class="lb-signed">Signed in as <strong>' +
        esc(name) +
        '</strong> <button type="button" class="lb-rename">Change name</button></div>' +
        message;
      (this.ACCOUNT.querySelector(".lb-rename") as HTMLElement).addEventListener("click", () => {
        this.editingName = true;
        this.nameMessage = null;
        this.renderAccount();
      });
      return;
    }
    this.ACCOUNT.innerHTML =
      '<div class="lb-register">' +
      (name === null
        ? "<p>You're on the leaderboard as <strong>" +
          UNKNOWN_USER +
          "</strong>. Create an account to show your name: just pick a username.</p>"
        : "<p>Pick a new username.</p>") +
      '<form class="lb-form"><input type="text" class="lb-name" maxlength="20" placeholder="Username" ' +
      'autocomplete="off" spellcheck="false" aria-label="Username" />' +
      '<button type="submit" class="primary">' +
      (name === null ? "Create account" : "Save") +
      "</button>" +
      (name !== null ? '<button type="button" class="lb-cancel">Cancel</button>' : "") +
      '</form><div class="lb-hint">3–20 letters, numbers, spaces, _ . - · nobody else can have the exact same name</div>' +
      message +
      "</div>";
    const input = this.ACCOUNT.querySelector(".lb-name") as HTMLInputElement;
    if (name !== null) input.value = name;
    this.ACCOUNT.querySelector(".lb-cancel")?.addEventListener("click", () => {
      this.editingName = false;
      this.nameMessage = null;
      this.renderAccount();
    });
    (this.ACCOUNT.querySelector(".lb-form") as HTMLFormElement).addEventListener("submit", (event) => {
      event.preventDefault();
      void this.register(input.value);
    });
  }

  private async register(raw: string) {
    const name = raw.trim().replace(/\s+/g, " ");
    if (!validName(name)) {
      this.nameMessage = { text: "Use 3–20 letters, numbers, spaces, _ . or - (and not “Unknown user”).", bad: true };
      this.renderAccount();
      return;
    }
    const status = await Leaderboard.get().register(name);
    if (status === "ok") {
      this.editingName = false;
      this.nameMessage = { text: "You're " + name + " on the leaderboard now.", bad: false };
    } else {
      this.nameMessage = {
        text:
          status === "taken"
            ? "“" + name + "” is taken. Pick another name."
            : status === "offline"
            ? "Can't reach the leaderboard server. Try again in a moment."
            : "That name isn't allowed.",
        bad: true
      };
    }
    this.renderAccount();
  }

  private renderMe() {
    const me = this.me;
    if (me === null || me.matches === 0) {
      this.ME.innerHTML =
        '<div class="lb-empty">' +
        (this.error !== null && me === null
          ? esc(this.error)
          : this.mode === "solo"
          ? "No solo matches yet. Play a match against bots in Drive Competition → Multiplayer and it shows up here."
          : "No multiplayer matches yet. Play a match with other people in Drive Competition → Multiplayer and it shows up here.") +
        "</div>";
      return;
    }
    const avg = (total: number) => (me.matches > 0 ? total / me.matches : null);
    const sub: Partial<Record<StatKey, string>> = {
      matches: me.wins + "W · " + me.losses + "L · " + me.ties + "T",
      points: "avg " + fmt(avg(me.points)) + " · best " + fmt(me.best_points),
      hits: "of " + fmt(me.shots) + " shots",
      best_alliance: "avg " + fmt(avg(me.alliance_points)),
      tips: "avg " + fmt(avg(me.tips)) + " / match",
      parks: fmt(me.matches > 0 ? (100 * me.parks) / me.matches : null, "%") + " of matches"
    };
    this.ME.innerHTML = STATS.map((s) => {
      const r = me.ranks?.[s.key];
      const value = r?.value ?? null;
      const rank = r !== undefined ? rankText(r.rank, r.of) : "";
      const need = value === null && "min" in s ? "Ranked after " + s.min : "";
      return (
        '<div class="telemetry-card lb-card' +
        (this.stat === s.key ? " active" : "") +
        '" data-stat="' +
        s.key +
        '" title="Show this leaderboard"><div class="label">' +
        esc(s.label) +
        '</div><div class="value">' +
        fmt(value, s.unit) +
        "</div>" +
        (sub[s.key] !== undefined ? '<div class="stats">' + esc(sub[s.key] as string) + "</div>" : "") +
        '<div class="lb-rank">' +
        esc(rank || need) +
        "</div></div>"
      );
    }).join("");
    this.ME.querySelectorAll<HTMLElement>(".lb-card").forEach((card) =>
      card.addEventListener("click", () => {
        this.stat = card.dataset.stat as StatKey;
        this.renderChips();
        void this.load(true);
      })
    );
  }

  private renderBoard() {
    const stat = STATS.find((s) => s.key === this.stat) ?? STATS[0];
    if (this.error !== null && this.rows.length === 0) {
      this.BOARD.innerHTML = '<div class="lb-empty">' + esc(this.error) + "</div>";
      return;
    }
    const rows = [...this.rows];
    // You, even when you're below the top 50
    const mine = this.me?.ranks?.[stat.key];
    if (!rows.some((r) => r.you) && this.me !== null && mine !== undefined && mine.rank !== null && mine.value !== null) {
      rows.push({ rank: mine.rank, name: this.me.name, value: mine.value, matches: this.me.matches, you: true });
    }
    if (rows.length === 0) {
      this.BOARD.innerHTML =
        '<div class="lb-empty">Nobody on this board yet' + ("min" in stat ? " (ranked after " + stat.min + ")" : "") + ".</div>";
      return;
    }
    this.BOARD.innerHTML =
      '<table class="lb-table"><thead><tr><th>#</th><th>Player</th><th class="num">' +
      esc(stat.label) +
      '</th><th class="num">Matches</th></tr></thead><tbody>' +
      rows
        .map(
          (r, i) =>
            (i > 0 && r.rank > rows[i - 1].rank + 1 && r.you ? '<tr class="gap"><td colspan="4">⋯</td></tr>' : "") +
            '<tr class="' +
            (r.you ? "you " : "") +
            (r.rank <= 3 ? "podium p" + r.rank : "") +
            '"><td>' +
            r.rank +
            "</td><td>" +
            (r.name === null ? '<span class="unknown">' + UNKNOWN_USER + "</span>" : esc(r.name)) +
            (r.you ? ' <span class="tag">YOU</span>' : "") +
            '</td><td class="num">' +
            fmt(r.value, stat.unit) +
            '</td><td class="num">' +
            r.matches +
            "</td></tr>"
        )
        .join("") +
      "</tbody></table>";
  }

  // -------------------------------------------------------------------------------------------
  // TabController
  // -------------------------------------------------------------------------------------------

  saveState(): State {
    return { stat: this.stat, mode: this.mode };
  }

  restoreState(state: unknown): void {
    const saved = state as Partial<State> | null;
    const stat = saved?.stat;
    if (STATS.some((s) => s.key === stat)) this.stat = stat as StatKey;
    if (saved?.mode === "solo" || saved?.mode === "multi") this.mode = saved.mode;
    this.renderChips();
    void this.load(true);
  }

  refresh(): void {}

  newAssets(): void {}

  getActiveFields(): string[] {
    return [];
  }

  showTimeline(): boolean {
    return false;
  }

  /** Called every frame while the tab is showing: keeps it fresh. */
  getCommand(): unknown {
    void this.load();
    return null;
  }
}

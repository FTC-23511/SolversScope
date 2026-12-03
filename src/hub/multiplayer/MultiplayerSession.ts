// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * A Drive Sim multiplayer session: find or make a lobby, play matches in it, leave.
 *
 * Matchmaking: join the open lobby with the most players waiting (hosts advertise lobbies in the online presence
 * channel); if there is none, or all are full, make one. Two people who make lobbies at the same moment end up together:
 * a host still alone moves into an older open lobby.
 *
 * In a lobby the host is the member who joined first (everyone works that out the same way from the lobby's presence, so
 * when the host leaves the next one takes over from its own copy of the match without a pause). The host runs the match
 * (MatchWorld with authority): roster and alliances (red, blue, red, blue in join order), the 30 s wait for players from
 * when the lobby was made, AI bots in the empty spots after it, the clock, every shot, the score. It sends a snapshot 10
 * times a second and each shot as it is fired. Every player drives their own robot locally (so it responds at once) and
 * sends its pose and sticks 10 times a second; the host and the other players follow it from those.
 *
 * Without a Supabase project (or if it can't connect) the session is local: you host a lobby nobody else can join, and
 * the bots fill in after a short countdown, so a match against bots always works.
 */

import { BotBrain } from "../../shared/physics/BotBrain";
import { DEFAULT_TURRET, TurretCalibration } from "../../shared/physics/DriveShooting";
import { DEFAULT_DRIVETRAIN, DrivetrainConfig } from "../../shared/physics/DriveSim";
import {
  FlyingShot,
  IDLE_INPUT,
  MatchInput,
  MatchSnapshot,
  MatchWorld,
  cleanModelName,
  decodeDrivetrain,
  decodeInput,
  decodeTurret,
  encodeDrivetrain,
  encodeInput
} from "../../shared/physics/MatchWorld";
import { FTC_FIELD } from "../../shared/physics/PhysicsEngine";
import { ShotLabConfig } from "../../shared/physics/ShotLab";
import { LobbyChannel, MAX_PLAYERS, OnlineService, getOnlineConfig } from "./Online";

/** The first player waits this long for others before bots fill the empty spots. */
export const LOBBY_WAIT_SECONDS = 30;
/** With no way for anyone to join (no project set up / offline), the bots come after this. */
const LOCAL_WAIT_SECONDS = 5;
/** A full lobby starts after this short countdown. */
const FULL_COUNTDOWN = 3;
const SNAPSHOT_PERIOD = 0.1;
/** Realtime message budget: a 4-player lobby is ~10 x 3 snapshots + 10 x 3 x 3 inputs = ~120 deliveries/s. */
const INPUT_PERIOD = 1 / 10;
const SEARCH_TIMEOUT_MS = 6000;

export type SessionMode = "searching" | "lobby" | "local" | "closed";

export interface SessionView {
  mode: SessionMode;
  /** One line: what is happening. */
  status: string;
  isHost: boolean;
  online: number | null;
  roster: { slot: number; name: string; alliance: "red" | "blue"; bot: boolean; me: boolean }[];
  /** Seconds until bots fill and the match starts (while waiting). */
  waitLeft: number | null;
  canStartNow: boolean;
  /** The match is over and this player hasn't asked for another round yet. */
  canPlayAgain: boolean;
}

/** `again` = players who pressed Play again after the match (a new round starts when every player has). */
type SnapMessage = { m: MatchSnapshot; wait: number | null; host: string; again?: string[] };
/** A player's robot: pose, sticks, and their drivetrain settings (so everyone's sim moves it the same way). */
type InputMessage = { id: string; st: number[]; in: number[]; dt?: number[]; cad?: string; tc?: number[] };

export class MultiplayerSession {
  readonly match: MatchWorld;
  mode: SessionMode = "searching";
  /** Slot of this player's robot (-1 until the host has given one). */
  mySlot = -1;
  /** Set when the session gave up on online play, shown in the status line. */
  note: string | null = null;

  private online = OnlineService.get();
  private myId = this.online.clientId;
  private lobby: LobbyChannel | null = null;
  private lobbyCreated = 0;
  private hostId: string | null = null;
  private waitEnds: number | null = null;
  private waitLeft: number | null = null;
  private lastSnapshot = 0;
  private lastInputSent = 0;
  private rejected = new Set<string>();
  private lastMergeCheck = 0;
  private searchStarted = Date.now();
  private searching = false;
  private closed = false;
  private knownMembers = new Set<string>();
  /** Players (client ids) who pressed Play again after the match. */
  private again = new Set<string>();

  /** `getDrivetrain` = this player's Drive Sim drivetrain settings, read every frame (so edits apply mid-match). */
  constructor(
    shotConfig: ShotLabConfig,
    private readonly getDrivetrain: () => DrivetrainConfig = () => DEFAULT_DRIVETRAIN,
    /** This player's robot CAD (asset name, "" = team CAD). */
    private readonly getModel: () => string = () => "",
    /** This player's turret calibration (Drive Sim → Turret). */
    private readonly getTurret: () => TurretCalibration = () => DEFAULT_TURRET
  ) {
    this.match = new MatchWorld(shotConfig);
    this.match.onShot = (shot) => this.lobby?.send("shot", shot);
    this.online.acquire();
    void this.search();
  }

  get isHost(): boolean {
    return this.mode === "local" || (this.mode === "lobby" && this.hostId === this.myId);
  }

  // -------------------------------------------------------------------------------------------
  // Matchmaking
  // -------------------------------------------------------------------------------------------

  private async search() {
    if (this.searching || this.closed) return;
    this.searching = true;
    this.mode = "searching";
    this.searchStarted = Date.now();
    try {
      if (getOnlineConfig() === null) {
        this.startLocal("Online play isn't set up (Drive Sim → Robot & server), so this match is you and the bots.");
        return;
      }
      // Wait for the online presence list so we can see the open lobbies
      while (!this.online.connected && Date.now() - this.searchStarted < SEARCH_TIMEOUT_MS) {
        await sleep(150);
        if (this.closed) return;
      }
      if (!this.online.connected) {
        this.startLocal("Couldn't reach the server, so this match is you and the bots.");
        return;
      }
      await sleep(600); // let the first presence sync arrive
      if (this.closed) return;
      const open = this.online.openLobbies(this.rejected);
      const target = open[0];
      if (target !== undefined) await this.joinLobby(target.id, target.created);
      else await this.joinLobby(this.myId + "-" + Date.now().toString(36), Date.now());
    } finally {
      this.searching = false;
    }
  }

  private async joinLobby(id: string, created: number) {
    await this.lobby?.close();
    this.resetMatch();
    const lobby = new LobbyChannel(id, this.myId, Date.now());
    this.lobby = lobby;
    this.lobbyCreated = created;
    this.hostId = null;
    this.waitEnds = null;
    this.knownMembers.clear();
    lobby.on("snap", (payload: SnapMessage) => this.onSnapshot(payload));
    lobby.on("shot", (payload: FlyingShot) => {
      if (!this.isHost) this.match.addShot(payload);
    });
    lobby.on("in", (payload: InputMessage) => this.onRemoteInput(payload));
    lobby.on("again", (payload: { id: string }) => {
      if (this.isHost && typeof payload?.id === "string") this.again.add(payload.id);
    });
    lobby.on("full", (payload: { id: string }) => {
      if (payload?.id === this.myId) {
        this.rejected.add(id);
        void this.leaveLobbyAndSearch();
      }
    });
    lobby.onMembers = () => this.onMembers();
    const ok = await lobby.open();
    if (this.closed) return;
    if (!ok) {
      this.startLocal("Couldn't join a lobby, so this match is you and the bots.");
      return;
    }
    this.mode = "lobby";
  }

  private async leaveLobbyAndSearch() {
    await this.lobby?.close();
    this.lobby = null;
    this.online.advertise(null);
    void this.search();
  }

  private startLocal(note: string) {
    void this.lobby?.close();
    this.lobby = null;
    this.online.advertise(null);
    this.note = note;
    this.mode = "local";
    this.resetMatch();
    this.hostId = this.myId;
    this.becomeHost(LOCAL_WAIT_SECONDS);
    this.ensureMyRobot();
  }

  private resetMatch() {
    this.match.robots = [];
    this.match.shots = [];
    this.match.phase = "pregame";
    this.match.world.reset();
    this.match.authority = false;
    this.match.controlled.clear();
    this.mySlot = -1;
  }

  // -------------------------------------------------------------------------------------------
  // Lobby membership and the host
  // -------------------------------------------------------------------------------------------

  private onMembers() {
    if (this.lobby === null) return;
    const members = this.lobby.members;
    const newHost = members[0]?.id ?? null;
    if (newHost !== this.hostId) {
      const wasHost = this.hostId === this.myId;
      this.hostId = newHost;
      if (newHost === this.myId && !wasHost) {
        // First in (we made it) or the host left: run the match from our copy of it
        const fresh = this.match.robots.length === 0;
        this.becomeHost(fresh ? LOBBY_WAIT_SECONDS : this.waitLeft);
      } else if (newHost !== this.myId) {
        this.match.authority = false;
      }
    }
    if (this.isHost) this.syncRoster();
  }

  private becomeHost(wait: number | null) {
    this.match.authority = true;
    this.waitEnds = this.match.phase === "pregame" ? this.match.time + (wait ?? LOBBY_WAIT_SECONDS) : null;
    // Our copy has the other players' last inputs and every bot: drive the bots from here on
    for (const robot of this.match.robots) {
      if (robot.bot) {
        this.match.controlled.add(robot.slot);
        robot.brain ??= new BotBrain(robot.slot, (Math.random() * 1e9) | 0);
      }
    }
  }

  private ensureMyRobot() {
    let mine = this.match.robots.find((r) => r.id === this.myId);
    if (mine === undefined) {
      const bot = this.match.robots.find((r) => r.bot);
      if (this.match.phase !== "pregame" && bot !== undefined) {
        this.match.replaceBot(bot.slot, this.myId);
        mine = bot;
      } else mine = this.match.addRobot(this.myId, false) ?? undefined;
    }
    if (mine !== undefined) {
      this.mySlot = mine.slot;
      this.match.controlled.add(mine.slot);
    }
  }

  /** Host: robots for everyone in the lobby (up to 4), bots take over for players who left mid-match. */
  private syncRoster() {
    const members = this.mode === "local" ? [{ id: this.myId, joined: 0 }] : this.lobby?.members ?? [];
    const players = members.slice(0, MAX_PLAYERS);
    const extra = members.slice(MAX_PLAYERS);
    for (const m of extra) if (!this.knownMembers.has(m.id)) this.lobby?.send("full", { id: m.id });
    this.knownMembers = new Set(members.map((m) => m.id));
    const ids = new Set(players.map((p) => p.id));
    // Players who left
    for (const robot of [...this.match.robots]) {
      if (robot.bot || ids.has(robot.id)) continue;
      if (this.match.phase === "pregame") this.match.removeRobot(robot.slot);
      else {
        robot.bot = true;
        robot.drivetrain = { ...DEFAULT_DRIVETRAIN };
        robot.model = "";
        robot.turret = { ...DEFAULT_TURRET };
        robot.id = "bot-" + robot.slot;
        robot.brain = new BotBrain(robot.slot, (Math.random() * 1e9) | 0);
        this.match.controlled.add(robot.slot);
      }
    }
    // Players who joined: a free spot, or a bot's robot if the match is running
    for (const p of players) {
      if (this.match.robots.some((r) => r.id === p.id)) continue;
      const bot = this.match.robots.find((r) => r.bot);
      if (bot !== undefined && this.match.phase !== "pregame") {
        this.match.replaceBot(bot.slot, p.id);
        if (p.id !== this.myId) this.match.controlled.delete(bot.slot);
      } else {
        const robot = this.match.addRobot(p.id, false);
        if (robot !== null && p.id === this.myId) this.match.controlled.add(robot.slot);
      }
    }
    const mine = this.match.robots.find((r) => r.id === this.myId);
    if (mine !== undefined) {
      this.mySlot = mine.slot;
      this.match.controlled.add(mine.slot);
    }
    // Everyone is here: start soon
    const humans = this.match.robots.filter((r) => !r.bot).length;
    if (this.match.phase === "pregame" && humans >= MAX_PLAYERS && this.waitEnds !== null) {
      this.waitEnds = Math.min(this.waitEnds, this.match.time + FULL_COUNTDOWN);
    }
  }

  private fillBots() {
    while (this.match.robots.length < MAX_PLAYERS) {
      const slot = this.match.freeSlot();
      if (slot < 0) break;
      const robot = this.match.addRobot("bot-" + slot, true, undefined, slot);
      if (robot === null) break;
      this.match.controlled.add(robot.slot);
    }
  }

  /** Host button: don't wait the full 30 s. */
  /** After a match: this player wants another round. It starts once every player in the lobby has pressed it. */
  playAgain() {
    if (this.match.phase !== "post") return;
    this.again.add(this.myId);
    if (!this.isHost) this.lobby?.send("again", { id: this.myId });
  }

  startNow() {
    if (!this.isHost || this.match.phase !== "pregame") return;
    this.waitEnds = this.match.time;
  }

  // -------------------------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------------------------

  private onSnapshot(message: SnapMessage) {
    if (this.isHost || typeof message !== "object" || message === null || message.m === undefined) return;
    // Only the host's (during a hand-over another player may still be sending for a moment)
    if (message.host !== this.hostId) return;
    try {
      this.match.applySnapshot(message.m);
    } catch (error) {
      console.warn("SolversScope multiplayer: bad snapshot", error);
      return;
    }
    this.waitLeft = typeof message.wait === "number" ? message.wait : null;
    // Keep our own press until the host has it (it may not have arrived yet)
    const pressed = this.again.has(this.myId);
    this.again = new Set(Array.isArray(message.again) ? message.again.filter((id) => typeof id === "string") : []);
    if (pressed && this.match.phase === "post") this.again.add(this.myId);
    const mine = this.match.robots.find((r) => r.id === this.myId);
    this.match.controlled.clear();
    if (mine !== undefined) {
      if (this.mySlot !== mine.slot) mine.input = { ...IDLE_INPUT };
      this.mySlot = mine.slot;
      this.match.controlled.add(mine.slot);
    } else this.mySlot = -1;
  }

  private onRemoteInput(message: InputMessage) {
    if (typeof message !== "object" || message === null || typeof message.id !== "string") return;
    const robot = this.match.robots.find((r) => r.id === message.id && !r.bot);
    if (robot === undefined || this.match.controlled.has(robot.slot)) return;
    const st = message.st;
    const limit = FTC_FIELD.halfX + 0.1;
    if (
      Array.isArray(st) &&
      st.length >= 7 &&
      st.every((v) => typeof v === "number" && isFinite(v)) &&
      Math.abs(st[0]) <= limit &&
      Math.abs(st[1]) <= limit &&
      Math.hypot(st[3], st[4]) < 6
    ) {
      this.match.setRobotState(robot, st);
    }
    robot.input = decodeInput(message.in);
    if (message.dt !== undefined) robot.drivetrain = decodeDrivetrain(message.dt);
    if (message.cad !== undefined) robot.model = cleanModelName(message.cad);
    if (message.tc !== undefined) robot.turret = decodeTurret(message.tc);
  }

  // -------------------------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------------------------

  /** Advances the match and talks to the lobby. `input` drives this player's robot. */
  tick(dt: number, input: MatchInput) {
    if (this.closed) return;
    const m = this.match;
    if (this.isHost) {
      if (this.mode === "local" || this.lobby !== null) this.syncRoster();
      // Waiting for players, then bots and go
      if (m.phase === "pregame" && this.waitEnds !== null && m.time >= this.waitEnds) {
        this.fillBots();
        m.startMatch();
        this.waitEnds = null;
      } else if (m.phase === "post") {
        // No automatic rematch: a new round only once every player still here has pressed Play again
        const players = m.robots.filter((r) => !r.bot).map((r) => r.id);
        if (players.length > 0 && players.every((id) => this.again.has(id))) {
          this.fillBots();
          m.startMatch();
          this.again.clear();
        }
      }
      this.waitLeft = m.phase === "pregame" && this.waitEnds !== null ? Math.max(0, this.waitEnds - m.time) : null;
    }

    const local = new Map<number, MatchInput>();
    if (this.mySlot >= 0) local.set(this.mySlot, input);
    const mine = m.robot(this.mySlot);
    // Your robot drives with your own drivetrain settings (through the same limits the host applies to everyone)
    if (mine !== undefined) {
      mine.drivetrain = decodeDrivetrain(encodeDrivetrain(this.getDrivetrain()));
      mine.model = cleanModelName(this.getModel());
      const turret = this.getTurret();
      mine.turret = decodeTurret([turret.rangeDeg, turret.speedDegPerSec]);
    }
    m.step(dt, local);

    if (this.lobby !== null && this.mode === "lobby") {
      if (this.isHost) {
        if (m.time - this.lastSnapshot >= SNAPSHOT_PERIOD) {
          this.lastSnapshot = m.time;
          this.lobby.send("snap", {
            m: m.toSnapshot(),
            wait: this.waitLeft,
            host: this.myId,
            again: [...this.again]
          } satisfies SnapMessage);
        }
        const humans = m.robots.filter((r) => !r.bot).length;
        this.online.advertise({
          id: this.lobby.lobbyId,
          humans,
          open: humans < MAX_PLAYERS,
          created: this.lobbyCreated,
          playing: m.phase !== "pregame"
        });
        this.maybeMerge();
      } else {
        this.online.advertise(null);
        const mine = m.robot(this.mySlot);
        const now = performance.now() / 1000;
        if (mine !== undefined && now - this.lastInputSent >= INPUT_PERIOD) {
          this.lastInputSent = now;
          const s = mine.state;
          const r3 = (v: number) => Math.round(v * 1000) / 1000;
          this.lobby.send("in", {
            id: this.myId,
            st: [
              r3(s.x),
              r3(s.y),
              r3(s.heading),
              r3(s.vx),
              r3(s.vy),
              r3(s.omega),
              r3(isFinite(s.batteryRest) ? s.batteryRest : -1)
            ],
            in: encodeInput(mine.input),
            dt: encodeDrivetrain(mine.drivetrain),
            cad: mine.model,
            tc: [mine.turret.rangeDeg, mine.turret.speedDegPerSec]
          } satisfies InputMessage);
        }
      }
    }
  }

  /** A host still alone in its lobby moves into an older open lobby (two people searched at the same moment). */
  private maybeMerge() {
    const now = Date.now();
    if (now - this.lastMergeCheck < 2000 || this.lobby === null) return;
    this.lastMergeCheck = now;
    if (this.match.phase !== "pregame" || (this.lobby.members.length ?? 0) > 1) return;
    const older = this.online
      .openLobbies(new Set([this.lobby.lobbyId, ...this.rejected]))
      .find((ad) => ad.created < this.lobbyCreated && !ad.playing);
    if (older !== undefined) {
      this.online.advertise(null);
      void this.joinLobby(older.id, older.created);
    }
  }

  view(): SessionView {
    const m = this.match;
    const roster = m.robots.map((r) => ({
      slot: r.slot,
      name: r.name,
      alliance: r.alliance,
      bot: r.bot,
      me: r.slot === this.mySlot
    }));
    const humans = roster.filter((r) => !r.bot).length;
    let status: string;
    if (this.mode === "searching") status = "Finding a lobby…";
    else if (this.mode === "closed") status = "Left the lobby";
    else if (m.phase === "pregame") {
      const wait = this.waitLeft;
      status =
        (this.mode === "local" ? "Practice lobby" : "Lobby") +
        " · " +
        humans +
        " / " +
        MAX_PLAYERS +
        " players" +
        (wait !== null
          ? (humans >= MAX_PLAYERS ? " · starting in " : " · bots join in ") + Math.ceil(wait) + " s"
          : "") +
        " · robots unlock when the match starts";
    } else if (m.phase === "post") {
      const waiting = m.robots.filter((r) => !r.bot && !this.again.has(r.id)).length;
      status = !this.again.has(this.myId)
        ? "Match over · press Play again for another round"
        : waiting > 0
        ? "Waiting for " + waiting + " more player" + (waiting === 1 ? "" : "s") + " to press Play again"
        : "Starting the next round…";
    } else
      status =
        (m.phase === "auto" ? "AUTO" : m.phase === "transition" ? "Get ready" : "Match") +
        " · " +
        humans +
        " player" +
        (humans === 1 ? "" : "s");
    if (this.mySlot < 0 && this.mode === "lobby" && m.robots.length > 0) status += " · watching (waiting for a spot)";
    return {
      mode: this.mode,
      status,
      isHost: this.isHost,
      online: this.online.count,
      roster,
      waitLeft: m.phase === "pregame" ? this.waitLeft : null,
      canStartNow: this.isHost && m.phase === "pregame",
      canPlayAgain: m.phase === "post" && !this.again.has(this.myId)
    };
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    this.mode = "closed";
    this.online.advertise(null);
    await this.lobby?.close();
    this.lobby = null;
    this.online.release();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

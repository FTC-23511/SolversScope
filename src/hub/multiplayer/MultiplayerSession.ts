// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * A Drive Competition multiplayer session: find or make a lobby, play matches in it, leave.
 *
 * Matchmaking: a lobby is one field of up to 4 players. Join the open lobby with the most players waiting (hosts
 * advertise lobbies in the online presence channel, counting the lobby's members); if there is none, or all are full,
 * make one, which becomes another field. If several people join a lobby with one spot at the same moment, the host keeps
 * the ones who were in line first (players already in a robot never lose it) and tells the rest it is full: they look
 * again and end up on another field. Two people who make lobbies at the same moment end up together: a host still alone
 * moves into an older open lobby.
 *
 * In a lobby the host is the member who joined first (everyone works that out the same way from the lobby's presence, so
 * when the host leaves the next one takes over from its own copy of the match without a pause). Snapshots carry the
 * host's join time: if a dropped connection leaves two players each thinking they're host, the later one sees the
 * earlier one's snapshots and steps down. The host runs the match
 * (MatchWorld with authority): roster and alliances (red, blue, red, blue in join order), the 30 s wait for players from
 * when the lobby was made, AI bots in the empty spots after it, the clock, every shot, the score. It sends a snapshot 10
 * times a second and each shot as it is fired. Every player drives their own robot locally (so it responds at once) and
 * sends its pose and sticks to the host (on its own uplink channel) only when the host's picture of it would be off: the
 * player runs the same drivetrain sim the host does on a copy of the robot from its last message (a "ghost") and sends
 * when the real robot is more than an inch or 2 degrees from it, when a button changes, and at least twice a second. The other players see it through the host's snapshots.
 *
 * If the team's server can't be reached the session is local: you host a lobby nobody else can join, and
 * the bots fill in after a short countdown, so a match against bots always works.
 */

import { BotBrain } from "../../shared/physics/BotBrain";
import { DEFAULT_TURRET, TurretCalibration } from "../../shared/physics/DriveShooting";
import { DEFAULT_DRIVETRAIN, DriveState, DrivetrainConfig, stepDrive } from "../../shared/physics/DriveSim";
import { BIOBUZZ } from "../../shared/physics/GamePresets";
import { MAX_SHOTS, cleanShot, cleanSnapshot, isCleanId } from "../../shared/physics/MatchMessages";
import { MatchResult, computeMatchResult } from "../../shared/physics/MatchStats";
import {
  IDLE_INPUT,
  MatchInput,
  MatchPhase,
  MatchSnapshot,
  MatchWorld,
  cleanModelName,
  decodeDrivetrain,
  decodeInput,
  decodeTurret,
  encodeDrivetrain,
  encodeInput,
  sameMatchStart
} from "../../shared/physics/MatchWorld";
import { FTC_FIELD } from "../../shared/physics/PhysicsEngine";
import { ShotLabConfig } from "../../shared/physics/ShotLab";
import { LobbyChannel, MAX_PLAYERS, OnlineService, getPlayerId } from "./Online";

/** Lobbies that couldn't be opened in a row before giving up and playing locally with bots. */
const MAX_JOIN_FAILURES = 3;

/** The first player waits this long for others before bots fill the empty spots. */
export const LOBBY_WAIT_SECONDS = 30;
/** With no way for anyone to join (offline), the bots come after this. */
const LOCAL_WAIT_SECONDS = 5;
/** A full lobby starts after this short countdown. */
const FULL_COUNTDOWN = 3;
/**
 * Realtime message budget (see Online.ts: sends + deliveries count, one limit for every lobby). A full lobby is 5
 * snapshots to 3 players (20) + each player's inputs to the host only (2-10 a second each, sent + delivered): about
 * 35-40 a second, half the old 5 Hz-to-everyone design. Robots keep moving between messages (every window runs the
 * match with the last sticks it got) and the Drive Competition view smooths corrections, so this looks smooth.
 * All rates halve while the server says the project is over its limit.
 */
const SNAPSHOT_PERIOD = 0.2;
/** Inputs: at least this often (heartbeat)... */
const INPUT_HEARTBEAT = 0.5;
/** ...and at most this often. */
const INPUT_MIN_GAP = 0.1;
/** Send when the robot is this far from the ghost (m, rad). A stick change on its own isn't sent: once it matters the
 *  robot drifts from the ghost and that sends it. */
const INPUT_POS_ERROR = 0.025;
const INPUT_HEADING_ERROR = (2 * Math.PI) / 180;
/** How often the host checks which uplinks to listen to. */
const LISTEN_CHECK_MS = 500;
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
  /** New match would do something now (see newMatch). */
  canNewMatch: boolean;
}

/** `again` = players who pressed Play again after the match (a new round starts when every player has).
 *  `hj` = when the host joined the lobby (decides the host if two players both think they are). `field` = field number. */
type SnapMessage = { m: MatchSnapshot; wait: number | null; host: string; hj: number; field: number; again?: string[] };

/** A host claim seen in a snapshot counts this long without a newer one. */
const HOST_CLAIM_MS = 1500;
/** A player's robot: pose, sticks, and their drivetrain settings (so everyone's sim moves it the same way). */
/** `sr` = how fast each stick (x, y, turn) is moving, per second: the host carries the sticks on that way for a moment. */
/** `ms` = the match start the sender knows: the host ignores a pose sent before the sender saw the latest restart. */
type InputMessage = {
  id: string;
  st: number[];
  in: number[];
  sr?: number[];
  dt?: number[];
  cad?: string;
  tc?: number[];
  ms?: number;
};

/** Sticks are carried on at their last rate of change for at most this long after a message, */
const STICK_LOOKAHEAD = 0.3;
/** and that rate is averaged over about this long. */
const STICK_RATE_SMOOTHING = 0.1;

/** The sticks `age` seconds after a message that had `input` moving at `rate` per second. */
function carrySticks(input: MatchInput, rate: number[], age: number): MatchInput {
  const h = Math.min(Math.max(age, 0), STICK_LOOKAHEAD);
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  return {
    ...input,
    x: clamp(input.x + rate[0] * h),
    y: clamp(input.y + rate[1] * h),
    turn: clamp(input.turn + rate[2] * h)
  };
}

export class MultiplayerSession {
  readonly match: MatchWorld;
  mode: SessionMode = "searching";
  /** Slot of this player's robot (-1 until the host has given one). */
  mySlot = -1;
  /** Set when the session gave up on online play, shown in the status line. */
  note: string | null = null;

  private online = OnlineService.get();
  private myId = getPlayerId();
  private lobby: LobbyChannel | null = null;
  private lobbyCreated = 0;
  /** Which server this lobby's game runs on. */
  private server = 0;
  private joinFailures = 0;
  /** This lobby's field number (from its ad, or picked when we made it). */
  private fieldNo: number | null = null;
  /** The last host that sent us a snapshot, for when our presence list is missing it. */
  private claimedHost: { id: string; joined: number; at: number } | null = null;
  private lastElection = 0;
  private hostId: string | null = null;
  private waitEnds: number | null = null;
  private waitLeft: number | null = null;
  private lastSnapshot = 0;
  private lastInputSent = 0;
  /** What our last input message said (to tell whether the next one is needed). */
  private lastSentInput: { st: number[]; in: number[]; extra: string } | null = null;
  /** Our robot as the host is simulating it since our last message (same drivetrain, same sticks). */
  private ghost: { state: DriveState; input: MatchInput; rate: number[]; start: number; time: number } | null = null;
  /** How fast our sticks are moving (smoothed), for `sr`. */
  private stickRate = [0, 0, 0];
  private lastSticks: { v: number[]; at: number } | null = null;
  /** Host: each remote player's last message sticks, their rate and when it arrived (slot -> ...). */
  private remoteSticks = new Map<number, { input: MatchInput; rate: number[]; at: number }>();
  private lastListenCheck = 0;
  private rejected = new Set<string>();
  private lastMergeCheck = 0;
  private searchStarted = Date.now();
  private searching = false;
  private closed = false;
  private knownMembers = new Set<string>();
  /** Players (client ids) who pressed Play again after the match. */
  private again = new Set<string>();
  /** Leaderboard: the phase last tick, and the start time of the match our robot was in from its start. */
  private lastPhase: MatchPhase | null = null;
  private playedFrom: number | null = null;
  /** Our robot was waiting on the field before the match started. */
  private readyInPregame = false;
  /** Leaderboard: whether another person (not just bots) was on the field at any point of the match we're playing. */
  private playedWithPeople = false;
  /** Called once per match this player played start to finish (the Drive Competition adds it to the leaderboard). */
  onMatchResult: ((result: MatchResult) => void) | null = null;

  /** `getDrivetrain` = this player's Drive Competition drivetrain settings, read every frame (so edits apply mid-match). */
  constructor(
    shotConfig: ShotLabConfig,
    private readonly getDrivetrain: () => DrivetrainConfig = () => DEFAULT_DRIVETRAIN,
    /** This player's robot CAD (asset name, "" = team CAD). */
    private readonly getModel: () => string = () => "",
    /** This player's turret calibration (Drive Competition → Turret). */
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
      if (target !== undefined) await this.joinLobby(target.id, target.created, target.field, target.srv);
      else
        await this.joinLobby(
          this.myId + "-" + Date.now().toString(36),
          Date.now(),
          this.online.freeFieldNumber(),
          this.online.pickServer()
        );
    } finally {
      this.searching = false;
    }
  }

  private async joinLobby(id: string, created: number, field: number | null, server: number) {
    await this.lobby?.close();
    this.resetMatch();
    const lobby = new LobbyChannel(id, this.myId, server);
    this.server = server;
    this.lobby = lobby;
    this.lobbyCreated = created;
    this.fieldNo = field;
    this.claimedHost = null;
    this.lastSentInput = null;
    this.ghost = null;
    this.hostId = null;
    this.waitEnds = null;
    this.knownMembers.clear();
    lobby.on("snap", (payload: SnapMessage) => this.onSnapshot(payload));
    lobby.on("shot", (payload: unknown) => {
      const shot = cleanShot(payload);
      if (!this.isHost && shot !== null && this.match.shots.length < MAX_SHOTS) this.match.addShot(shot);
    });
    lobby.on("in", (payload: InputMessage) => this.onRemoteInput(payload));
    lobby.on("again", (payload: { id: string }) => {
      if (this.isHost && this.match.robots.some((r) => !r.bot && r.id === payload?.id)) this.again.add(payload.id);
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
      // That server may be down (or a paused project): skip it and look again, then fall back to bots
      this.online.markServerBad(server);
      this.rejected.add(id);
      if (++this.joinFailures >= MAX_JOIN_FAILURES) {
        this.startLocal("Couldn't join a lobby, so this match is you and the bots.");
        return;
      }
      await lobby.close();
      if (this.lobby === lobby) this.lobby = null;
      setTimeout(() => void this.search(), 0);
      return;
    }
    this.joinFailures = 0;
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
    this.electHost();
  }

  /** The host is whoever joined first: the first in our presence list, or a host whose snapshots we are getting if it
   *  joined earlier still (our list can be missing someone for a moment after a reconnect). */
  private electHost() {
    if (this.lobby === null || this.mode === "local") return;
    this.lastElection = Date.now();
    const members = this.lobby.members;
    let newHost = members[0]?.id ?? null;
    const first = members[0];
    const claim = this.claimedHost;
    if (
      claim !== null &&
      Date.now() - claim.at < HOST_CLAIM_MS &&
      (first === undefined || claim.joined < first.joined || (claim.joined === first.joined && claim.id < first.id))
    )
      newHost = claim.id;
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
    // Players who already have a robot keep it; newcomers get the spots left, first in line first
    const seated = new Set(this.match.robots.filter((r) => !r.bot).map((r) => r.id));
    const ordered = [...members.filter((m) => seated.has(m.id)), ...members.filter((m) => !seated.has(m.id))];
    const players = ordered.slice(0, MAX_PLAYERS);
    const extra = ordered.slice(MAX_PLAYERS);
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
  /** After a match: this player wants another round. Once every player in the lobby has pressed it, the lobby waits
   *  for the next match like it did for the first. */
  playAgain() {
    if (this.match.phase !== "post") return;
    this.again.add(this.myId);
    if (!this.isHost) this.lobby?.sendToHost("again", { id: this.myId });
  }

  /** Only you (and bots) on the field: New match may end a running match. */
  private aloneWithBots(): boolean {
    return this.isHost && this.match.robots.every((r) => r.bot || r.id === this.myId);
  }

  canNewMatch(): boolean {
    const phase = this.match.phase;
    if (phase === "post") return !this.again.has(this.myId);
    return phase !== "pregame" && this.aloneWithBots();
  }

  /**
   * The New match button (C, Start): after a match it is Play again; during a match with only you and bots it ends the
   * match and goes back to the lobby wait. It can't restart a match other people are playing.
   */
  newMatch() {
    const m = this.match;
    if (m.phase === "post") {
      this.playAgain();
      return;
    }
    if (m.phase === "pregame" || !this.aloneWithBots()) return;
    m.backToLobby();
    this.waitEnds = m.time + (this.mode === "local" ? LOCAL_WAIT_SECONDS : LOBBY_WAIT_SECONDS);
    this.again.clear();
    this.syncRoster();
  }

  startNow() {
    if (!this.isHost || this.match.phase !== "pregame") return;
    this.waitEnds = this.match.time;
  }

  // -------------------------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------------------------

  private onSnapshot(message: SnapMessage) {
    if (typeof message !== "object" || message === null || message.m === undefined || !isCleanId(message.host)) return;
    if (typeof message.hj === "number" && isFinite(message.hj)) {
      this.claimedHost = { id: message.host, joined: message.hj, at: Date.now() };
      if (message.host !== this.hostId) this.electHost();
    }
    if (Number.isInteger(message.field) && message.field > 0) this.fieldNo = message.field;
    // Only the host's (during a hand-over another player may still be sending for a moment)
    if (this.isHost || message.host !== this.hostId) return;
    const snapshot = cleanSnapshot(message.m);
    if (snapshot === null) return;
    try {
      this.match.applySnapshot(snapshot);
    } catch (error) {
      console.warn("SolversScope multiplayer: bad snapshot", error);
      return;
    }
    this.waitLeft = typeof message.wait === "number" && isFinite(message.wait) ? message.wait : null;
    // Keep our own press until the host has it (it may not have arrived yet)
    const pressed = this.again.has(this.myId);
    this.again = new Set(Array.isArray(message.again) ? message.again.slice(0, MAX_PLAYERS).filter(isCleanId) : []);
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
    // Robots wait on their start spots outside a match, and a pose from before the player saw the latest restart is
    // where their robot was last match: either way the host keeps its own (the start spot)
    const current = this.match.canMove() && sameMatchStart(message.ms, this.match.matchStart);
    if (
      current &&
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
    const rate =
      Array.isArray(message.sr) &&
      message.sr.length === 3 &&
      message.sr.every((v) => typeof v === "number" && isFinite(v))
        ? message.sr.map((v) => Math.max(-20, Math.min(20, v)))
        : [0, 0, 0];
    this.remoteSticks.set(robot.slot, { input: robot.input, rate, at: performance.now() / 1000 });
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
    // A host claim that stopped arriving (that host left or we lost it): fall back to the presence list
    if (this.mode === "lobby" && Date.now() - this.lastElection > 500) this.electHost();
    if (this.isHost) {
      if (this.mode === "local" || this.lobby !== null) this.syncRoster();
      // Waiting for players, then bots and go
      if (m.phase === "pregame" && this.waitEnds !== null && m.time >= this.waitEnds) {
        this.fillBots();
        m.startMatch();
        this.waitEnds = null;
      } else if (m.phase === "post") {
        // No automatic rematch: once every player still here has pressed Play again, the lobby opens for the next
        // match and waits like the first one (new players can join, bots fill the empty spots when the wait ends)
        const players = m.robots.filter((r) => !r.bot).map((r) => r.id);
        if (players.length > 0 && players.every((id) => this.again.has(id))) {
          m.backToLobby();
          this.waitEnds = m.time + (this.mode === "local" ? LOCAL_WAIT_SECONDS : LOBBY_WAIT_SECONDS);
          this.again.clear();
          this.syncRoster();
        }
      }
      this.waitLeft = m.phase === "pregame" && this.waitEnds !== null ? Math.max(0, this.waitEnds - m.time) : null;
    }

    // Host: other players' sticks carry on the way they were moving (the same thing their ghost does)
    if (this.isHost && this.mode === "lobby") {
      const now = performance.now() / 1000;
      for (const [slot, carried] of this.remoteSticks) {
        const robot = m.robot(slot);
        if (robot === undefined || robot.bot || m.controlled.has(slot)) this.remoteSticks.delete(slot);
        else robot.input = carrySticks(carried.input, carried.rate, now - carried.at);
      }
    } else this.remoteSticks.clear();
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
    this.watchMatchEnd();

    if (this.lobby !== null && this.mode === "lobby") {
      if (this.isHost) {
        // Nobody to send to while alone in the lobby
        const period = SNAPSHOT_PERIOD * (this.lobby.throttled ? 2 : 1);
        if (this.lobby.members.length > 1 && m.time - this.lastSnapshot >= period) {
          this.lastSnapshot = m.time;
          this.lobby.send(
            "snap",
            {
              m: m.toSnapshot(),
              wait: this.waitLeft,
              host: this.myId,
              hj: this.lobby.joined,
              field: this.fieldNo ?? 0,
              again: [...this.again]
            } satisfies SnapMessage,
            true
          );
        }
        // Count the lobby's members, not robots: someone who just joined has no robot until the next tick
        this.fieldNo ??= this.online.freeFieldNumber();
        const humans = Math.min(
          MAX_PLAYERS,
          Math.max(this.lobby.members.length, m.robots.filter((r) => !r.bot).length)
        );
        this.online.advertise({
          id: this.lobby.lobbyId,
          humans,
          open: humans < MAX_PLAYERS,
          created: this.lobbyCreated,
          playing: m.phase !== "pregame",
          field: this.fieldNo,
          srv: this.server
        });
        this.maybeMerge();
      } else {
        this.online.advertise(null);
        this.maybeSendInput();
      }
      // The host hears every other player's uplink; everyone else hears none
      if (Date.now() - this.lastListenCheck > LISTEN_CHECK_MS) {
        this.lastListenCheck = Date.now();
        this.lobby.listenTo(this.isHost ? this.lobby.members.map((member) => member.id) : []);
      }
    }
  }

  /**
   * Leaderboard: a match counts for this player only if their robot was in it when it started (not a bot's robot taken
   * over partway, whose hits would be the bot's) and it ran to the end ("New match" or leaving early doesn't count).
   */
  private watchMatchEnd() {
    const m = this.match;
    const mine = m.robot(this.mySlot);
    const mineHere = mine !== undefined && !mine.bot && mine.id === this.myId;
    if (m.phase === "pregame") {
      this.playedFrom = null;
      this.readyInPregame = mineHere;
    } else if (this.lastPhase === "pregame" && m.phase !== "post" && mineHere && this.readyInPregame) {
      this.playedFrom = m.matchStart;
      this.playedWithPeople = false;
    }
    // Solo and multiplayer have separate leaderboards: a match is multiplayer if another person played in it
    if (this.playedFrom !== null && m.robots.some((r) => !r.bot && r.id !== this.myId)) this.playedWithPeople = true;
    if (m.phase === "post" && this.lastPhase !== "post" && mineHere && this.playedFrom === m.matchStart) {
      const result = computeMatchResult(m, this.mySlot);
      if (result !== null) this.onMatchResult?.({ ...result, mode: this.playedWithPeople ? "multi" : "solo" });
      this.playedFrom = null;
    }
    this.lastPhase = m.phase;
  }

  /** Sends our robot to the host when the host's picture of it would be off (see INPUT_* above). */
  private maybeSendInput() {
    const mine = this.match.robot(this.mySlot);
    if (mine === undefined || this.lobby === null) return;
    const now = performance.now() / 1000;
    // How fast the sticks are moving (smoothed)
    const sticks = [mine.input.x, mine.input.y, mine.input.turn];
    if (this.lastSticks !== null && now - this.lastSticks.at > 1e-3) {
      const span = now - this.lastSticks.at;
      const k = 1 - Math.exp(-span / STICK_RATE_SMOOTHING);
      this.stickRate = this.stickRate.map((r, i) => r + ((sticks[i] - this.lastSticks!.v[i]) / span - r) * k);
    }
    this.lastSticks = { v: sticks, at: now };
    const elapsed = now - this.lastInputSent;
    const slow = this.lobby.throttled ? 2 : 1;
    const input = encodeInput(mine.input); // [x, y, turn, button flags]
    const last = this.lastSentInput;
    // A button press (shoot, intake, a one-frame clear) goes at once
    const buttons = last === null || input[3] !== last.in[3];
    if (!buttons && elapsed < INPUT_MIN_GAP * slow) return;
    const s = mine.state;
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    const st = [
      r3(s.x),
      r3(s.y),
      r3(s.heading),
      r3(s.vx),
      r3(s.vy),
      r3(s.omega),
      r3(isFinite(s.batteryRest) ? s.batteryRest : -1)
    ];
    const dt = encodeDrivetrain(mine.drivetrain);
    const tc = [mine.turret.rangeDeg, mine.turret.speedDegPerSec];
    const extra = JSON.stringify([dt, mine.model, tc]);
    let needed = buttons || elapsed >= INPUT_HEARTBEAT * slow || extra !== last?.extra;
    const ghost = this.advanceGhost(mine.drivetrain, now);
    if (!needed && last !== null && ghost !== null) {
      // Where the host thinks we are: the ghost
      const headingError = Math.abs(
        Math.atan2(Math.sin(s.heading - ghost.heading), Math.cos(s.heading - ghost.heading))
      );
      needed = Math.hypot(s.x - ghost.x, s.y - ghost.y) > INPUT_POS_ERROR || headingError > INPUT_HEADING_ERROR;
    }
    if (!needed) return;
    this.lastInputSent = now;
    this.lastSentInput = { st, in: input, extra };
    const sr = this.stickRate.map((r) => Math.round(r * 100) / 100);
    // The ghost starts from exactly what the host gets (rounded sticks and rates)
    const sent = { ...mine.input, ...decodeInput(input) };
    this.ghost = this.match.canMove()
      ? { state: { ...mine.state }, input: sent, rate: sr, start: now, time: now }
      : null;
    // A button change must arrive even if the uplink is still joining (it then goes over REST); the rest can wait
    this.lobby.sendToHost(
      "in",
      { id: this.myId, st, in: input, sr, dt, cad: mine.model, tc, ms: this.match.matchStart } satisfies InputMessage,
      !buttons
    );
  }

  /** Steps the ghost up to `now` the way the host steps our robot (walls and the field's solids, not other robots). */
  private advanceGhost(drivetrain: DrivetrainConfig, now: number): DriveState | null {
    const ghost = this.ghost;
    if (ghost === null) return null;
    let left = Math.min(1, now - ghost.time);
    while (left > 1e-6) {
      const h = Math.min(1 / 120, left);
      const input = carrySticks(ghost.input, ghost.rate, ghost.time - ghost.start);
      ghost.state = stepDrive(ghost.state, input, drivetrain, input.fieldCentric, h, FTC_FIELD, BIOBUZZ.obstacles);
      ghost.time += h;
      left -= h;
    }
    ghost.time = now;
    return ghost.state;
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
      void this.joinLobby(older.id, older.created, older.field, older.srv);
    }
  }

  /** "Field 2 · " while in an online lobby (which field this lobby is), else "". */
  private fieldLabel(): string {
    if (this.mode !== "lobby" || this.lobby === null) return "";
    const n = this.fieldNo ?? this.online.fieldNumber(this.lobby.lobbyId);
    return n === null ? "" : "Field " + n + " · ";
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
        (this.mode === "local" ? "Practice lobby" : this.fieldLabel() + "Lobby") +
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
        this.fieldLabel() +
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
      canPlayAgain: m.phase === "post" && !this.again.has(this.myId),
      canNewMatch: this.canNewMatch()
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

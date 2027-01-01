// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * SolversScope's only online feature: Supabase Realtime for the Drive Competition's multiplayer matches and the "N online" count.
 *
 * It only ever talks to the Seattle Solvers project below: there is no way to point it at another server (old builds
 * let people paste a URL + key; those saved values are deleted on start). Nothing touches the network until someone
 * opens Drive Competition. Then:
 * - one presence channel (`solversscope-online`) that every SolversScope window joins while "Count me as online" is on:
 *   its members are the online count, and lobby hosts advertise their open lobbies in their presence data (that is how a
 *   player finds a lobby to join without any database table);
 * - one channel per lobby (`solversscope-lobby-<id>`): presence = who is in it, broadcast = the host's snapshots,
 *   shots and notices to everyone;
 * - one "uplink" channel per player in a lobby (`solversscope-up-<lobby>-<player>`): that player's inputs and Play again
 *   presses. Only the host listens to them, so an input is delivered once instead of to every player (the others see that
 *   robot in the host's snapshots, which carry its sticks too).
 * Matches use only Realtime broadcast + presence on public channels (no tables). Their messages carry robot state only
 * (no names, accounts, email or file data): players are shown by alliance. The one exception is the leaderboard
 * (src/hub/leaderboard/Leaderboard.ts): server 0 has its tables + functions from supabase/leaderboard.sql.
 *
 * supabase-js is loaded on first use (dynamic import), so the app's startup bundle doesn't grow.
 */

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { isCleanId } from "../../shared/physics/MatchMessages";
import { SUPABASE_SERVERS } from "../../shared/supabaseServers";

/**
 * The Seattle Solvers Supabase projects, the only servers SolversScope connects to (publishable keys are public by
 * design). Each project has its own message limit, so fields are spread over them: server 0 also carries the online
 * count and the lobby list (very few messages), and each new field goes on the server with the fewest fields.
 * Add a project here (same team account, Realtime public access on, no tables) for more room.
 */
const SERVERS: readonly OnlineConfig[] = SUPABASE_SERVERS;
export const SERVER_COUNT = SERVERS.length;
/** A server that couldn't be reached is skipped for new fields for this long. */
const BAD_SERVER_MS = 5 * 60 * 1000;

/** Bumped when the message format changes, so old and new builds never share a lobby. */
export const PROTOCOL = 9;
export const MAX_PLAYERS = 4;

const STORAGE = {
  id: "solversOnlineClientId",
  counted: "solversOnlineCounted"
};

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null || value === "") localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

export type OnlineConfig = { url: string; anonKey: string };

/** Server overrides that older builds saved: removed so nothing can point the app at another project. */
for (const key of ["solversOnlineUrl", "solversOnlineAnonKey"]) write(key, null);

export function getOnlineConfig(server = 0): OnlineConfig {
  return SERVERS[server] ?? SERVERS[0];
}

/** A server index from a message, or 0 if it isn't one this build knows. */
export function cleanServer(value: unknown): number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < SERVERS.length
    ? (value as number)
    : 0;
}

/** A random id per app window, for lobbies: two windows (or app copies) on one computer are two players, so they must
 *  not share the per-install id below (they would count as one member and end up on the same robot). Kept in
 *  sessionStorage so a reload keeps the seat; falls back to a fresh id each launch. */
export function getPlayerId(): string {
  const make = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(36).padStart(2, "0"))
      .join("")
      .slice(0, 12);
  try {
    let id = sessionStorage.getItem("solversPlayerId");
    if (id === null || !/^[a-z0-9]{8,32}$/.test(id)) {
      id = make();
      sessionStorage.setItem("solversPlayerId", id);
    }
    return id;
  } catch {
    return make();
  }
}

/** A random id per install (not tied to anything about the person), so two windows count once online. */
export function getClientId(): string {
  let id = read(STORAGE.id);
  if (id === null || !/^[a-z0-9]{8,32}$/.test(id)) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(36).padStart(2, "0"))
      .join("")
      .slice(0, 12);
    write(STORAGE.id, id);
  }
  return id;
}

export function isCountedOnline(): boolean {
  return read(STORAGE.counted) !== "0";
}

export function setCountedOnline(counted: boolean) {
  write(STORAGE.counted, counted ? "1" : "0");
  OnlineService.get().restart();
}

/** What a lobby host puts in its online-presence data so others can find the lobby. `field` = its field number,
 *  `srv` = which server (SERVERS index) its game runs on. */
export type LobbyAd = {
  id: string;
  humans: number;
  open: boolean;
  created: number;
  playing: boolean;
  field: number;
  srv: number;
};

type OnlineMeta = { v: number; lobby?: LobbyAd };

/** Another player's presence data, kept only as far as it is what this app would send (anyone can put anything there). */
function cleanMeta(raw: unknown): OnlineMeta {
  const meta = (typeof raw === "object" && raw !== null ? raw : {}) as { v?: unknown; lobby?: Partial<LobbyAd> | null };
  const v = typeof meta.v === "number" ? meta.v : -1;
  const ad = meta.lobby;
  const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
  if (typeof ad !== "object" || ad === null || !isCleanId(ad.id) || !isCount(ad.humans) || !isCount(ad.created))
    return { v };
  return {
    v,
    lobby: {
      id: ad.id,
      humans: ad.humans,
      open: ad.open === true,
      created: ad.created,
      playing: ad.playing === true,
      field: isCount(ad.field) && ad.field < 1e6 ? ad.field : 0,
      srv: cleanServer(ad.srv)
    }
  };
}

export type OnlineStatus = "off" | "connecting" | "online" | "error";

/** The online presence channel, the Supabase client, and lobby channels. One per window. */
export class OnlineService {
  private static instance: OnlineService | null = null;
  static get(): OnlineService {
    if (OnlineService.instance === null) OnlineService.instance = new OnlineService();
    return OnlineService.instance;
  }

  status: OnlineStatus = "off";
  /** People online in SolversScope right now (distinct installs), or null when not connected. */
  count: number | null = null;
  readonly clientId = getClientId();

  /** One Supabase client per server, made on first use. */
  private clients = new Map<number, SupabaseClient>();
  private connecting = new Map<number, Promise<SupabaseClient | null>>();
  private badUntil = new Map<number, number>();
  private presence: RealtimeChannel | null = null;
  private ad: LobbyAd | null = null;
  private metas: OnlineMeta[] = [];
  private listeners = new Set<() => void>();
  /** Something needs the connection even if "count me" is off (a multiplayer match). */
  private needed = 0;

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

  /** Starts counting this window as online, unless the person turned it off. */
  start() {
    if (!isCountedOnline() && this.needed === 0) {
      this.status = "off";
      this.emit();
      return;
    }
    void this.joinPresence();
  }

  /** Settings changed: drop everything and start over. */
  restart() {
    void this.stopPresence().then(() => {
      for (const client of this.clients.values()) void client.removeAllChannels();
      this.clients.clear();
      this.start();
    });
  }

  /** A multiplayer session holds the connection open while it runs. */
  acquire() {
    this.needed++;
    this.start();
  }

  release() {
    this.needed = Math.max(0, this.needed - 1);
    if (this.needed === 0 && !isCountedOnline()) void this.stopPresence();
  }

  /** The Supabase client for a server (0 = the one with the online count and lobby list). */
  async getClient(server = 0): Promise<SupabaseClient | null> {
    server = cleanServer(server);
    const existing = this.clients.get(server);
    if (existing !== undefined) return existing;
    const pending = this.connecting.get(server);
    if (pending !== undefined) return pending;
    const config = getOnlineConfig(server);
    const connecting = (async () => {
      try {
        const { createClient } = await import("@supabase/supabase-js");
        const client = createClient(config.url, config.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          realtime: { params: { eventsPerSecond: 40 } }
        });
        this.clients.set(server, client);
        return client;
      } catch (error) {
        console.error("SolversScope online: could not load Supabase", error);
        this.status = "error";
        this.emit();
        return null;
      } finally {
        this.connecting.delete(server);
      }
    })();
    this.connecting.set(server, connecting);
    return connecting;
  }

  /** A lobby on this server couldn't be opened: put new fields elsewhere for a while (e.g. a paused project). */
  markServerBad(server: number) {
    if (SERVERS.length > 1) this.badUntil.set(server, Date.now() + BAD_SERVER_MS);
  }

  private serverOk(server: number): boolean {
    return Date.now() >= (this.badUntil.get(server) ?? 0);
  }

  /** The server for a new field: the reachable one with the fewest fields on it (ties: the lowest). */
  pickServer(): number {
    const fields = SERVERS.map(() => 0);
    for (const m of this.metas) if (m.v === PROTOCOL && m.lobby !== undefined) fields[cleanServer(m.lobby.srv)]++;
    let best = -1;
    for (let i = 0; i < SERVERS.length; i++) {
      if (!this.serverOk(i)) continue;
      if (best < 0 || fields[i] < fields[best]) best = i;
    }
    return best < 0 ? 0 : best;
  }

  private async joinPresence() {
    if (this.presence !== null) return;
    this.status = "connecting";
    this.emit();
    const client = await this.getClient();
    if (client === null || this.presence !== null) return;
    const channel = client.channel("solversscope-online", {
      config: { presence: { key: this.clientId, enabled: true } }
    });
    this.presence = channel;
    channel.on("presence", { event: "sync" }, () => {
      const state = channel.presenceState<OnlineMeta>();
      this.metas = Object.values(state).map((list) => cleanMeta(list[list.length - 1]));
      this.count = Object.keys(state).length;
      this.emit();
    });
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        this.status = "online";
        void this.retrack();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        this.status = "error";
        this.count = null;
      } else if (status === "CLOSED") {
        this.status = "off";
        this.count = null;
      }
      this.emit();
    });
  }

  private async stopPresence() {
    const channel = this.presence;
    this.presence = null;
    this.count = null;
    this.metas = [];
    if (channel !== null) {
      try {
        await channel.untrack();
        await this.clients.get(0)?.removeChannel(channel);
      } catch {}
    }
    this.status = "off";
    this.emit();
  }

  /** Re-sends our presence data (lobby changed). */
  async retrack() {
    if (this.presence === null || this.status !== "online") return;
    const meta: OnlineMeta = { v: PROTOCOL, ...(this.ad !== null ? { lobby: this.ad } : {}) };
    try {
      await this.presence.track(meta);
    } catch (error) {
      console.warn("SolversScope online: presence update failed", error);
    }
  }

  /** Lobby hosts advertise their lobby (null to stop). */
  advertise(ad: LobbyAd | null) {
    const same = JSON.stringify(ad) === JSON.stringify(this.ad);
    this.ad = ad;
    if (!same) void this.retrack();
  }

  /** Open lobbies other hosts advertise, best first (most players waiting, then oldest). */
  openLobbies(exclude: Set<string> = new Set()): LobbyAd[] {
    return this.metas
      .filter((m) => m.v === PROTOCOL && m.lobby !== undefined && m.lobby.open && m.lobby.humans < MAX_PLAYERS)
      .map((m) => ({ ...(m.lobby as LobbyAd), srv: cleanServer(m.lobby?.srv) }))
      .filter((ad) => this.serverOk(ad.srv))
      .filter((ad) => !exclude.has(ad.id))
      .sort((a, b) => b.humans - a.humans || a.created - b.created);
  }

  /** A lobby's advertised field number (set once when the lobby is made), or null if it isn't advertised. */
  fieldNumber(lobbyId: string): number | null {
    if (this.ad?.id === lobbyId) return this.ad.field;
    const ad = this.metas.find((m) => m.v === PROTOCOL && m.lobby?.id === lobbyId)?.lobby;
    return ad !== undefined && Number.isInteger(ad.field) && ad.field > 0 ? ad.field : null;
  }

  /** The lowest field number no advertised lobby is using, for a new lobby (like server numbers in a game). */
  freeFieldNumber(): number {
    const used = new Set(
      this.metas.filter((m) => m.v === PROTOCOL && m.lobby !== undefined).map((m) => (m.lobby as LobbyAd).field)
    );
    let n = 1;
    while (used.has(n)) n++;
    return n;
  }

  get connected(): boolean {
    return this.status === "online";
  }
}

/**
 * The Supabase project's message limit counts every message sent AND every copy delivered, averaged over about a
 * minute (measured on the free plan: ~140/s for 85 s is fine, ~220/s gets "Too many messages per second" after ~50 s).
 * It is one limit for every lobby together, so each message saved here is room for more fields.
 */

/** How long to send at half rate after the server says the project is over its message limit. */
const THROTTLE_MS = 10000;
const RECONNECT_MS = 1500;

/**
 * One lobby's channel: who is in it (presence) and the game's messages (broadcast).
 *
 * The Supabase project has one messages-per-second limit for every lobby together. When it is hit the server sends
 * "Too many messages per second" and may drop channels: `throttled` then asks the session to send less for a while,
 * and a channel the server closed is opened again on its own (same place in line, so the host doesn't change).
 */
export class LobbyChannel {
  members: { id: string; joined: number }[] = [];
  private channel: RealtimeChannel | null = null;
  private handlers = new Map<string, (payload: any) => void>();
  onMembers: (() => void) | null = null;
  onStatus: ((ok: boolean) => void) | null = null;

  /** When we joined. Set after the first presence sync to just after everyone already here, so a computer whose clock is
   *  behind can't count as joining first (and take a player's spot or the host role). */
  joined = 0;
  private firstSync: (() => void) | null = null;
  private closed = false;
  private throttledUntil = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Our own uplink (we send on it) and, as host, the other players' uplinks we listen to. */
  private uplink: RealtimeChannel | null = null;
  private listening = new Map<string, RealtimeChannel>();

  constructor(
    readonly lobbyId: string,
    private readonly clientId: string,
    /** Which server (SERVERS index) the lobby runs on. */
    readonly server = 0
  ) {}

  on(event: string, handler: (payload: any) => void) {
    this.handlers.set(event, handler);
  }

  /** The server said the project is sending too much: send less until this is false. */
  get throttled(): boolean {
    return Date.now() < this.throttledUntil;
  }

  /** Joins the lobby. Resolves true once we're in it (and in line), false if it couldn't be joined. */
  async open(): Promise<boolean> {
    return this.connect(false);
  }

  private async connect(rejoin: boolean): Promise<boolean> {
    const client = await OnlineService.get().getClient(this.server);
    if (client === null || this.closed) return false;
    const channel = client.channel("solversscope-lobby-" + this.lobbyId, {
      config: { broadcast: { self: false, ack: false }, presence: { key: this.clientId, enabled: true } }
    });
    this.channel = channel;
    for (const event of ["snap", "shot", "full"]) {
      channel.on("broadcast", { event }, (message: { payload: any }) => this.handlers.get(event)?.(message.payload));
    }
    channel.on("system", {}, (message: any) => {
      if (message?.status === "ok") return;
      if (/too many/i.test(String(message?.message))) this.throttledUntil = Date.now() + THROTTLE_MS;
      console.warn("SolversScope online: lobby server notice", JSON.stringify(message));
    });
    channel.on("presence", { event: "sync" }, () => {
      if (this.channel !== channel) return;
      const state = channel.presenceState<{ joined: number }>();
      this.members = Object.entries(state)
        .map(([id, list]) => {
          const meta = list[list.length - 1] as unknown as { joined: number };
          return { id, joined: typeof meta.joined === "number" ? meta.joined : Infinity };
        })
        .sort((a, b) => a.joined - b.joined || (a.id < b.id ? -1 : 1));
      this.firstSync?.();
      this.onMembers?.();
    });
    return new Promise((resolve) => {
      let settled = false;
      channel.subscribe((status, err) => {
        if (this.channel !== channel) return;
        if (status === "SUBSCRIBED") {
          if (settled || rejoin) {
            // (Re)connected: same place in line as before
            settled = true;
            resolve(true);
            void channel.track({ joined: this.joined });
            this.onStatus?.(true);
            return;
          }
          settled = true;
          // See who is already here (or give up waiting after a moment: an empty lobby may not sync), then line up after them
          void new Promise<void>((done) => {
            this.firstSync = done;
            setTimeout(done, 1500);
          }).then(() => {
            this.firstSync = null;
            const others = this.members.filter((m) => m.id !== this.clientId && isFinite(m.joined));
            this.joined = Math.max(Date.now(), ...others.map((m) => m.joined + 1));
            void channel.track({ joined: this.joined });
            resolve(true);
            this.onStatus?.(true);
          });
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          console.warn("SolversScope online: lobby channel " + status, err?.message ?? "");
          const wasIn = settled && this.joined > 0;
          if (!settled) resolve(false);
          settled = true;
          this.onStatus?.(false);
          // The server dropped a lobby we were in: open it again (unless we're leaving)
          if (wasIn || rejoin) this.scheduleReconnect(channel);
        }
      });
    });
  }

  private scheduleReconnect(old: RealtimeChannel) {
    if (this.closed || this.reconnectTimer !== null) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.closed || this.channel !== old) return;
      try {
        const client = await OnlineService.get().getClient(this.server);
        await client?.removeChannel(old);
      } catch {}
      if (this.closed || this.channel !== old) return;
      const ok = await this.connect(true);
      if (!ok && !this.closed && this.channel !== null) this.scheduleReconnect(this.channel);
    }, RECONNECT_MS);
  }

  private uplinkTopic(playerId: string): string {
    return "solversscope-up-" + this.lobbyId + "-" + playerId;
  }

  private async dropChannel(channel: RealtimeChannel) {
    try {
      const client = await OnlineService.get().getClient(this.server);
      await client?.removeChannel(channel);
    } catch {}
  }

  /** Sends to the host only, on our uplink (joined on first use, and again if the server drops it). */
  sendToHost(event: string, payload: unknown, periodic = false) {
    if (this.closed) return;
    const up = this.uplink;
    if (up === null || up.state === "closed" || up.state === "errored") {
      if (up !== null) void this.dropChannel(up);
      this.uplink = null;
      void OnlineService.get()
        .getClient(this.server)
        .then((client) => {
          if (client === null || this.closed || this.uplink !== null) return;
          const channel = client.channel(this.uplinkTopic(this.clientId), { config: { broadcast: { self: false } } });
          this.uplink = channel;
          channel.subscribe();
        });
      if (periodic) return;
    }
    const channel = this.uplink;
    if (channel === null) return;
    if (periodic && channel.state !== "joined") return;
    void channel.send({ type: "broadcast", event, payload }).catch(() => {});
  }

  /** Host: listen to these players' uplinks (and stop listening to everyone else's). [] when not the host. */
  listenTo(playerIds: string[]) {
    if (this.closed) return;
    const want = new Set(playerIds.filter((id) => id !== this.clientId));
    for (const [id, channel] of this.listening) {
      if (!want.has(id) || channel.state === "closed" || channel.state === "errored") {
        this.listening.delete(id);
        void this.dropChannel(channel);
      }
    }
    if ([...want].every((id) => this.listening.has(id))) return;
    void OnlineService.get()
      .getClient(this.server)
      .then((client) => {
        if (client === null || this.closed) return;
        for (const id of want) {
          if (this.listening.has(id)) continue;
          const channel = client.channel(this.uplinkTopic(id), { config: { broadcast: { self: false } } });
          for (const event of ["in", "again"]) {
            channel.on(
              "broadcast",
              { event },
              (message: { payload: any }) => this.handlers.get(event)?.(message.payload)
            );
          }
          this.listening.set(id, channel);
          channel.subscribe();
        }
      });
  }

  /** `periodic` messages (snapshots, inputs) are dropped while the channel is reconnecting: the next one replaces them. */
  send(event: string, payload: unknown, periodic = false) {
    if (this.channel === null) return;
    if (periodic && this.channel.state !== "joined") return;
    void this.channel.send({ type: "broadcast", event, payload }).catch(() => {});
  }

  async close() {
    this.closed = true;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const channel = this.channel;
    this.channel = null;
    this.members = [];
    for (const extra of [this.uplink, ...this.listening.values()]) if (extra !== null) void this.dropChannel(extra);
    this.uplink = null;
    this.listening.clear();
    if (channel === null) return;
    try {
      await channel.untrack();
      const client = await OnlineService.get().getClient(this.server);
      await client?.removeChannel(channel);
    } catch {}
  }
}

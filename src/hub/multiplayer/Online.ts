// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * SolversScope's only online feature: Supabase Realtime for the Drive Sim's multiplayer matches and the "N online" count.
 *
 * Nothing here touches the network until a Supabase project is set up (the built-in values below, or a URL + anon key
 * pasted into Drive Sim → Play → Server). Then:
 * - one presence channel (`solversscope-online`) that every SolversScope window joins while "Count me as online" is on:
 *   its members are the online count, and lobby hosts advertise their open lobbies in their presence data (that is how a
 *   player finds a lobby to join without any database table);
 * - one channel per lobby (`solversscope-lobby-<id>`): presence = who is in it, broadcast = the host's snapshots and
 *   shots and each player's input.
 * Only Realtime broadcast + presence on public channels are used, so the Supabase project needs no tables or SQL.
 * Messages carry robot state only (no names, accounts, email or file data): players are shown by alliance.
 *
 * supabase-js is loaded on first use (dynamic import), so the app's startup bundle doesn't grow.
 */

import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";

/** Fill these in to give every SolversScope build the team's project (the anon key is public by design). */
const BUILT_IN_URL: string = "https://hottufjhotvydzzfhqdg.supabase.co";
const BUILT_IN_ANON_KEY: string = "sb_publishable_QdWXwM2Niu8bLBu9J6gHNQ_XZDa6zyp";

/** Bumped when the message format changes, so old and new builds never share a lobby. */
export const PROTOCOL = 4;
export const MAX_PLAYERS = 4;

const STORAGE = {
  url: "solversOnlineUrl",
  key: "solversOnlineAnonKey",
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

/** The project's base URL, even if someone pastes the REST or Realtime endpoint ("…supabase.co/rest/v1/"). */
function normalizeUrl(url: string): string {
  return url
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/(rest|realtime|auth|storage)\/v1$/, "");
}

export function getOnlineConfig(): OnlineConfig | null {
  const url = normalizeUrl(read(STORAGE.url) ?? BUILT_IN_URL);
  const anonKey = (read(STORAGE.key) ?? BUILT_IN_ANON_KEY).trim();
  if (url === "" || anonKey === "" || !/^https:\/\//.test(url)) return null;
  return { url, anonKey };
}

export function getStoredOnlineConfig(): { url: string; anonKey: string; builtIn: boolean } {
  return {
    url: read(STORAGE.url) ?? "",
    anonKey: read(STORAGE.key) ?? "",
    builtIn: BUILT_IN_URL !== "" && BUILT_IN_ANON_KEY !== ""
  };
}

export function setOnlineConfig(url: string, anonKey: string) {
  write(STORAGE.url, url.trim());
  write(STORAGE.key, anonKey.trim());
  OnlineService.get().restart();
}

/** A random id per install (not tied to anything about the person), so two windows count once. */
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

/** What a lobby host puts in its online-presence data so others can find the lobby. */
export type LobbyAd = { id: string; humans: number; open: boolean; created: number; playing: boolean };

type OnlineMeta = { v: number; lobby?: LobbyAd };

export type OnlineStatus = "not-configured" | "off" | "connecting" | "online" | "error";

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

  private client: SupabaseClient | null = null;
  private clientKey = "";
  private presence: RealtimeChannel | null = null;
  private ad: LobbyAd | null = null;
  private metas: OnlineMeta[] = [];
  private listeners = new Set<() => void>();
  private connecting: Promise<SupabaseClient | null> | null = null;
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

  /** Starts counting this window as online, if a project is set up and the person hasn't turned it off. */
  start() {
    if (getOnlineConfig() === null) {
      this.status = "not-configured";
      this.emit();
      return;
    }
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
      if (this.client !== null) void this.client.removeAllChannels();
      this.client = null;
      this.clientKey = "";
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

  async getClient(): Promise<SupabaseClient | null> {
    const config = getOnlineConfig();
    if (config === null) return null;
    const key = config.url + "|" + config.anonKey;
    if (this.client !== null && this.clientKey === key) return this.client;
    if (this.connecting !== null) return this.connecting;
    this.connecting = (async () => {
      try {
        const { createClient } = await import("@supabase/supabase-js");
        this.client = createClient(config.url, config.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          realtime: { params: { eventsPerSecond: 40 } }
        });
        this.clientKey = key;
        return this.client;
      } catch (error) {
        console.error("SolversScope online: could not load Supabase", error);
        this.status = "error";
        this.emit();
        return null;
      } finally {
        this.connecting = null;
      }
    })();
    return this.connecting;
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
      this.metas = Object.values(state).map((list) => list[list.length - 1] as unknown as OnlineMeta);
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
        await this.client?.removeChannel(channel);
      } catch {}
    }
    this.status = getOnlineConfig() === null ? "not-configured" : "off";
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
      .map((m) => m.lobby as LobbyAd)
      .filter((ad) => !exclude.has(ad.id))
      .sort((a, b) => b.humans - a.humans || a.created - b.created);
  }

  get connected(): boolean {
    return this.status === "online";
  }
}

/** One lobby's channel: who is in it (presence) and the game's messages (broadcast). */
export class LobbyChannel {
  members: { id: string; joined: number }[] = [];
  private channel: RealtimeChannel | null = null;
  private handlers = new Map<string, (payload: any) => void>();
  onMembers: (() => void) | null = null;
  onStatus: ((ok: boolean) => void) | null = null;

  constructor(
    readonly lobbyId: string,
    private readonly clientId: string,
    private readonly joined: number
  ) {}

  on(event: string, handler: (payload: any) => void) {
    this.handlers.set(event, handler);
  }

  async open(): Promise<boolean> {
    const client = await OnlineService.get().getClient();
    if (client === null) return false;
    const channel = client.channel("solversscope-lobby-" + this.lobbyId, {
      config: { broadcast: { self: false, ack: false }, presence: { key: this.clientId, enabled: true } }
    });
    this.channel = channel;
    for (const event of ["snap", "shot", "in", "full", "again"]) {
      channel.on("broadcast", { event }, (message: { payload: any }) => this.handlers.get(event)?.(message.payload));
    }
    channel.on("presence", { event: "sync" }, () => {
      const state = channel.presenceState<{ joined: number }>();
      this.members = Object.entries(state)
        .map(([id, list]) => {
          const meta = list[list.length - 1] as unknown as { joined: number };
          return { id, joined: typeof meta.joined === "number" ? meta.joined : Infinity };
        })
        .sort((a, b) => a.joined - b.joined || (a.id < b.id ? -1 : 1));
      this.onMembers?.();
    });
    return new Promise((resolve) => {
      let settled = false;
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void channel.track({ joined: this.joined });
          if (!settled) resolve(true);
          settled = true;
          this.onStatus?.(true);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          if (!settled) resolve(false);
          settled = true;
          this.onStatus?.(false);
        }
      });
    });
  }

  send(event: string, payload: unknown) {
    if (this.channel === null) return;
    void this.channel.send({ type: "broadcast", event, payload }).catch(() => {});
  }

  async close() {
    const channel = this.channel;
    this.channel = null;
    this.members = [];
    if (channel === null) return;
    try {
      await channel.untrack();
      const client = await OnlineService.get().getClient();
      await client?.removeChannel(channel);
    } catch {}
  }
}

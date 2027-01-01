// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * One headless multiplayer player for `npm run test:mp` (one process each, since OnlineService is one per window).
 * Args: <name> <seconds> [clockSkewSeconds]. Prints a JSON status line every second.
 */

import { IDLE_INPUT } from "../../src/shared/physics/MatchWorld";
import { defaultShotLabConfig } from "../../src/shared/physics/ShotLab";
import { MultiplayerSession } from "../../src/hub/multiplayer/MultiplayerSession";
import { LobbyChannel, OnlineService } from "../../src/hub/multiplayer/Online";

const [name, secondsText, skewText] = process.argv.slice(2);
const skewMs = Number(skewText ?? 0) * 1000;
const realNow = Date.now.bind(Date);
if (skewMs !== 0) {
  Date.now = () => realNow() + skewMs;
}

const testStart = performance.now();
for (const level of ["warn", "error", "log"] as const) {
  const original = console[level].bind(console);
  if (level === "log") continue;
  console[level] = (...args: unknown[]) =>
    original(
      "t=" + ((performance.now() - testStart) / 1000).toFixed(1),
      "chan=" + ((session as any)?.lobby?.channel?.state ?? "-"),
      "presence=" + ((OnlineService.get() as any).presence?.state ?? "-"),
      ...args.map((a) => (a instanceof Error ? a.message : typeof a === "object" ? JSON.stringify(a) : a))
    );
}

// MP_BAD_SERVER=<n>: pretend that server is down (paused project), to test the fallback to the others
if (process.env.MP_BAD_SERVER !== undefined) {
  const bad = Number(process.env.MP_BAD_SERVER);
  const service = OnlineService.get() as any;
  const original = service.getClient.bind(service);
  let deadClient: any = null;
  service.getClient = async (server = 0) => {
    if (server !== bad) return original(server);
    if (deadClient === null) {
      const { createClient } = await import("@supabase/supabase-js");
      deadClient = createClient("https://127.0.0.1:9", "unreachable", { realtime: { timeout: 3000 } });
    }
    return deadClient;
  };
}

// A private lobby per test run (the players share a parent process): real players never see the test, or change its result
{
  const service = OnlineService.get() as any;
  const original = service.getClient.bind(service);
  const moved = new WeakSet<object>();
  service.getClient = async (server = 0) => {
    const client = await original(server);
    if (client && !moved.has(client)) {
      moved.add(client);
      const channel = client.channel.bind(client);
      client.channel = (topic: string, options?: unknown) => channel(`test-${process.ppid}-${topic}`, options);
    }
    return client;
  };
}

// Count every lobby message this player sends and receives (what the Supabase limit counts)
const counts = { sent: 0, received: 0, byEvent: {} as Record<string, number> };
for (const name of ["send", "sendToHost"] as const) {
  const original = (LobbyChannel.prototype as any)[name];
  (LobbyChannel.prototype as any)[name] = function (this: any, event: string, payload: unknown, periodic = false) {
    const channel = name === "send" ? this.channel : this.uplink;
    if (!(periodic && channel?.state !== "joined")) {
      counts.sent++;
      counts.byEvent["sent " + event] = (counts.byEvent["sent " + event] ?? 0) + 1;
    }
    return original.call(this, event, payload, periodic);
  };
}
const originalOn = LobbyChannel.prototype.on;
LobbyChannel.prototype.on = function (this: LobbyChannel, event: string, handler: (payload: any) => void) {
  return originalOn.call(this, event, (payload: any) => {
    counts.received++;
    counts.byEvent["got " + event] = (counts.byEvent["got " + event] ?? 0) + 1;
    handler(payload);
  });
};

const session = new MultiplayerSession(defaultShotLabConfig());
if (process.env.MP_TRACE) {
  void OnlineService.get()
    .getClient()
    .then((client) => {
      const rt = (client as any)?.realtime;
      if (rt === undefined) return;
      rt.logger = (kind: string, msg: string, data?: any) => {
        const text = kind + " " + msg + " " + JSON.stringify(data ?? "");
        if (/phx_error|phx_close|system|error|limit|too many|disconnect|close/i.test(text) && !/presence_diff/.test(text))
          console.warn("[rt]", text.slice(0, 400));
      };
    });
}
const started = performance.now();
let last = performance.now();
const ticker = setInterval(() => {
  const now = performance.now();
  // Drive around (sticks wander, each player differently) so robots move and turn like a real match
  const t = now / 1000;
  const phase = name.charCodeAt(0);
  session.tick(Math.min(0.05, (now - last) / 1000), {
    ...IDLE_INPUT,
    x: 0.7 * Math.sin(t * 0.9 + phase),
    y: 0.7 * Math.cos(t * 0.6 + phase * 2),
    turn: 0.4 * Math.sin(t * 0.35 + phase)
  });
  last = now;
}, 1000 / 60);

const report = () => {
  const s = session as any;
  const lobbyId: string | null = s.lobby?.lobbyId ?? null;
  console.log(
    JSON.stringify({
      name,
      // The id its robot has in the lobby (per window), not the per-computer online id
      clientId: s.myId,
      mode: session.mode,
      lobby: lobbyId,
      server: s.lobby?.server ?? null,
      field: lobbyId === null ? null : ((OnlineService.get() as any).fieldNumber?.(lobbyId) ?? null),
      slot: session.mySlot,
      host: session.isHost,
      seated: session.match.robots.filter((r) => !r.bot).map((r) => r.id),
      members: s.lobby?.members?.length ?? 0,
      phase: session.match.phase,
      chan: s.lobby?.channel?.state ?? null,
      online: OnlineService.get().status,
      memberIds: (s.lobby?.members ?? []).map((m: any) => m.id),
      // Wall-clock second this line is for (real clock, so every process lines up), and every robot as this window sees it
      at: Math.round(realNow() / 1000),
      sent: counts.sent,
      received: counts.received,
      byEvent: counts.byEvent,
      poses: Object.fromEntries(
        session.match.robots.map((r) => [r.id, [r.state.x, r.state.y, r.state.heading, r.bot ? 1 : 0]])
      ),
      status: session.view().status
    })
  );
};
// Report on whole seconds of the real clock, so the test can compare windows at the same moment
let reporter: ReturnType<typeof setInterval> | undefined;
setTimeout(() => {
  report();
  reporter = setInterval(report, 1000);
}, 1000 - (realNow() % 1000));

setTimeout(async () => {
  clearInterval(ticker);
  clearInterval(reporter);
  report();
  await session.close();
  // Leave the online list now, so the next test run doesn't still see this player's lobby
  await (OnlineService.get() as any).stopPresence();
  setTimeout(() => process.exit(0), 1000);
}, Number(secondsText) * 1000 - (performance.now() - started));

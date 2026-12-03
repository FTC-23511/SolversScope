// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * One headless multiplayer player for `npm run test:mp` (one process each, since OnlineService is one per window).
 * Args: <name> <seconds> [clockSkewSeconds]. Prints a JSON status line every second.
 */

import { IDLE_INPUT } from "../../src/shared/physics/MatchWorld";
import { defaultShotLabConfig } from "../../src/shared/physics/ShotLab";
import { MultiplayerSession } from "../../src/hub/multiplayer/MultiplayerSession";
import { OnlineService } from "../../src/hub/multiplayer/Online";

const [name, secondsText, skewText] = process.argv.slice(2);
const skewMs = Number(skewText ?? 0) * 1000;
if (skewMs !== 0) {
  const realNow = Date.now.bind(Date);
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
  session.tick(Math.min(0.05, (now - last) / 1000), { ...IDLE_INPUT });
  last = now;
}, 1000 / 60);

const report = () => {
  const s = session as any;
  const lobbyId: string | null = s.lobby?.lobbyId ?? null;
  console.log(
    JSON.stringify({
      name,
      clientId: OnlineService.get().clientId,
      mode: session.mode,
      lobby: lobbyId,
      field: lobbyId === null ? null : OnlineService.get().fieldNumber(lobbyId),
      slot: session.mySlot,
      host: session.isHost,
      seated: session.match.robots.filter((r) => !r.bot).map((r) => r.id),
      members: s.lobby?.members?.length ?? 0,
      phase: session.match.phase,
      chan: s.lobby?.channel?.state ?? null,
      online: OnlineService.get().status,
      memberIds: (s.lobby?.members ?? []).map((m: any) => m.id),
      status: session.view().status
    })
  );
};
const reporter = setInterval(report, 1000);

setTimeout(async () => {
  clearInterval(ticker);
  clearInterval(reporter);
  report();
  await session.close();
  // Leave the online list now, so the next test run doesn't still see this player's lobby
  await (OnlineService.get() as any).stopPresence();
  setTimeout(() => process.exit(0), 1000);
}, Number(secondsText) * 1000 - (performance.now() - started));

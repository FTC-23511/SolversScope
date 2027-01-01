// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

// Multiplayer test against the team's Supabase server: 9 headless players join in waves and drive around. Checks that
// they end up on fields of at most 4 (full fields send people to new ones, one host each), and measures what the
// Supabase message limit counts (messages sent + delivered per field) and how closely the host and the other players
// see each robot. Run with `npm run test:mp` (~75 s, needs internet); MP_DUMP=1 prints each player's history.

import { spawn } from "node:child_process";

const CLIENT = new URL("../../bundles/test-mp-client.mjs", import.meta.url).pathname;
const END = 70; // every client exits at this many seconds after the test starts
const t0 = Date.now();
const last = new Map();
const history = new Map();

// [name, start (s), clock skew (s)]
const plan = [
  ["A", 0, 0],
  ["B", 4, 0],
  ["C", 6, 0],
  ["D", 8, 0],
  // Field 1 is full now. E's clock is 2 minutes behind: it must not take a seat or the host role on field 1
  ["E", 14, -120],
  ["F", 18, 0],
  // Field 2 has 2 spots left: three arrive at once, one must move to a third field
  ["G", 26, 0],
  ["H", 26, 0],
  ["I", 26, 0]
];

const procs = plan.map(
  ([name, start, skew]) =>
    new Promise((resolve) => {
      setTimeout(() => {
        const seconds = END - (Date.now() - t0) / 1000;
        const p = spawn(process.execPath, [CLIENT, name, String(seconds), String(skew)]);
        let buf = "";
        p.stdout.on("data", (d) => {
          buf += d;
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            try {
              const j = JSON.parse(line);
              last.set(name, j);
              if (!history.has(name)) history.set(name, []);
              history.get(name).push(j);
            } catch {
              if (line.trim()) console.log(`[${name}] ${line}`);
            }
          }
        });
        p.stderr.on("data", (d) => process.stderr.write(`[${name}] ${d}`));
        p.on("exit", resolve);
      }, start * 1000);
    })
);

// Snapshot mid-test (everyone has settled) so the final numbers aren't from clients that are already leaving
let settled = null;
setTimeout(() => (settled = new Map([...last].map(([k, v]) => [k, v]))), (END - 4) * 1000);
await Promise.all(procs);

if (process.env.MP_DUMP) {
  for (const [name, h] of history)
    console.log(name + ": " + h.map((x) => `${x.field ?? "-"}${x.host ? "H" : ""}/${x.chan ?? "-"}/${x.memberIds?.length ?? 0}:${x.seated?.length ?? 0}`).join(" "));
  console.log("ids: " + JSON.stringify(Object.fromEntries([...last].map(([k, v]) => [k, v.clientId]))));
  for (const [name, h] of history) console.log(name + " final members " + JSON.stringify(h.at(-6)?.memberIds) + " seated " + JSON.stringify(h.at(-6)?.seated));
}
const failures = [];

// Messages and accuracy over the steady part of the run (everyone placed, matches running)
const WINDOW = [Math.round(t0 / 1000) + 40, Math.round(t0 / 1000) + END - 6];
const inWindow = (h) => h.filter((x) => x.at >= WINDOW[0] && x.at <= WINDOW[1]);
const fieldRates = new Map();
for (const [name, h] of history) {
  const w = inWindow(h);
  if (w.length < 2) continue;
  const a = w[0], b = w[w.length - 1];
  if (a.lobby !== b.lobby) continue;
  const rate = (b.sent - a.sent + b.received - a.received) / (b.at - a.at);
  fieldRates.set(b.lobby, (fieldRates.get(b.lobby) ?? 0) + rate);
}
// Host's view of each player's robot vs the player's own, at the same second
const errors = [];
for (const [name, h] of history) {
  for (const x of inWindow(h)) {
    if (!x.host || x.phase !== "teleop") continue;
    for (const [id, pose] of Object.entries(x.poses)) {
      if (id === x.clientId || pose[3] === 1) continue;
      const owner = [...history.values()].map((hh) => hh.find((y) => y.at === x.at && y.clientId === id)).find(Boolean);
      const truth = owner?.poses?.[id];
      if (truth) errors.push(Math.hypot(pose[0] - truth[0], pose[1] - truth[1]));
    }
  }
}
errors.sort((p, q) => p - q);
// What the other players see (through the host's snapshots): each non-host window's view of every other player's robot
const seen = [];
for (const [name, h] of history) {
  for (const x of inWindow(h)) {
    if (x.host || x.phase !== "teleop") continue;
    for (const [id, pose] of Object.entries(x.poses)) {
      if (id === x.clientId || pose[3] === 1) continue;
      const owner = [...history.values()].map((hh) => hh.find((y) => y.at === x.at && y.clientId === id)).find(Boolean);
      const truth = owner?.poses?.[id];
      if (truth) seen.push(Math.hypot(pose[0] - truth[0], pose[1] - truth[1]));
    }
  }
}
seen.sort((p, q) => p - q);
const pctOf = (list, q) => (list.length ? list[Math.min(list.length - 1, Math.floor(q * list.length))] : NaN);
const pct = (q) => (errors.length ? errors[Math.min(errors.length - 1, Math.floor(q * errors.length))] : NaN);

const check = (ok, text) => {
  console.log((ok ? "  ✔ " : "  ✘ ") + text);
  if (!ok) failures.push(text);
};

const states = [...settled.values()];
console.log("\nPlayers (state at t=" + (END - 4) + " s):");
for (const s of states) console.log(`  ${s.name}: ${s.mode} field ${s.field} slot ${s.slot}${s.host ? " host" : ""} · ${s.status}`);

const lobbies = new Map();
for (const s of states) if (s.lobby) lobbies.set(s.lobby, [...(lobbies.get(s.lobby) ?? []), s]);
console.log("\nFields:");
for (const [id, players] of lobbies) console.log(`  ${id}: ${players.map((p) => p.name).join(", ")}`);
console.log("");

console.log("Messages (sent + delivered) per second, per field:");
for (const [id, rate] of fieldRates) console.log(`  ${id}: ${rate.toFixed(1)}/s (${lobbies.get(id)?.length ?? "?"} players)`);
const byEvent = {};
for (const [name, h] of history) {
  const w = inWindow(h);
  if (w.length < 2 || w[0].lobby !== w[w.length - 1].lobby) continue;
  const span = w[w.length - 1].at - w[0].at;
  for (const [k, v] of Object.entries(w[w.length - 1].byEvent ?? {})) byEvent[k] = (byEvent[k] ?? 0) + (v - (w[0].byEvent?.[k] ?? 0)) / span;
}
console.log("  by message (all fields): " + Object.entries(byEvent).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", "));
console.log(`Other players' view of each robot: median ${(pctOf(seen, 0.5) * 100).toFixed(1)} cm, 90% within ${(pctOf(seen, 0.9) * 100).toFixed(1)} cm (${seen.length} samples)`);
console.log(`Host's view of players' robots: median ${(pct(0.5) * 100).toFixed(1)} cm, 90% within ${(pct(0.9) * 100).toFixed(1)} cm (${errors.length} samples)\n`);
const fullRates = [...fieldRates].filter(([id]) => (lobbies.get(id)?.length ?? 0) === 4).map(([, r]) => r);
check(fullRates.length > 0 && fullRates.every((r) => r < 45), `a full field uses under 45 messages/s (the old send-to-everyone design measured 78) [${fullRates.map((r) => r.toFixed(0)).join(", ")}]`);
check(errors.length > 20 && pct(0.9) < 0.3, "the host sees players' robots within 30 cm (90% of the time)");
check(states.length === plan.length, `all ${plan.length} players reported`);
check(states.every((s) => s.mode === "lobby"), "everyone is in an online lobby (none fell back to local)");
check([...lobbies.values()].every((p) => p.length <= 4), "no field has more than 4 players");
check(lobbies.size === 3, `9 players fill 3 fields (got ${lobbies.size})`);
check(states.every((s) => s.slot >= 0), "every player has a robot");
for (const [id, players] of lobbies) {
  const hosts = players.filter((p) => p.host);
  check(hosts.length === 1, `field ${id} has exactly one host (${hosts.map((h) => h.name).join(", ") || "none"})`);
  const seated = players.find((p) => p.host)?.seated ?? [];
  check(seated.length === players.length && seated.length <= 4, `field ${id}: host seats ${seated.length} players, ${players.length} are in it`);
}
const byName = Object.fromEntries(states.map((s) => [s.name, s]));
const field1 = byName.A.lobby;
check(["A", "B", "C", "D"].every((n) => byName[n].lobby === field1), "A-D share the first field");
check(byName.A.host, "A (first in) is still host of the first field");
check(byName.E.lobby !== field1, "E (clock 2 min behind) was sent to another field");
check(!(history.get("A") ?? []).some((h) => h.lobby === field1 && !h.host && h.mode === "lobby" && h.members > 1),
  "A never lost the host role on field 1");
check(["G", "H", "I"].filter((n) => byName[n].lobby === byName.F.lobby).length === 2, "of G, H, I arriving together, exactly 2 joined F's field");
// Absolute numbers depend on what else is online (real players, or lobbies from a run that just ended, which the server
// lists for a few more seconds), so only check that numbers are unique and agreed on. A field's number is the lowest
// free one when it opens, so a slow clock can't change it.
check(new Set([...lobbies.values()].map((p) => p[0].server)).size === 2, "fields are spread over both Supabase projects [" + [...lobbies.values()].map((p) => "field " + p[0].field + " on server " + p[0].server).join(", ") + "]");
check(new Set([...lobbies.values()].map((p) => p[0].field)).size === lobbies.size, "every field has its own number");
check([...lobbies.values()].every((p) => p.every((s) => s.field === p[0].field)), "everyone on a field sees the same number");

console.log(failures.length === 0 ? "\nAll multiplayer checks passed" : `\n${failures.length} check(s) failed`);
process.exit(failures.length === 0 ? 0 : 1);

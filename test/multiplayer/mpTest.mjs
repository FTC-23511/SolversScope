// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

// Matchmaking test against the team's Supabase server: 9 headless players join in waves and must end up on
// fields of at most 4, with full fields sending people to new ones. Run with `npm run test:mp`.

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
check(new Set([...lobbies.values()].map((p) => p[0].field)).size === lobbies.size, "every field has its own number");
check([...lobbies.values()].every((p) => p.every((s) => s.field === p[0].field)), "everyone on a field sees the same number");

console.log(failures.length === 0 ? "\nAll multiplayer checks passed" : `\n${failures.length} check(s) failed`);
process.exit(failures.length === 0 ? 0 : 1);

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

// Checks that an installed SolversScope updates itself: serves a packed update (dist/update) from this computer, opens the
// app, waits for the download, opens it again and looks for the new version and its notice. Leaves the updated app open.
// Usage: node checkUpdate.mjs <app program> <folder with the update> <its user data folder> <port> [--user-data-dir]
import { spawn } from "child_process";
import fs from "fs";
import http from "http";
import path from "path";

const [program, folder, userData, port, ownFolder] = process.argv.slice(2);
const { version } = JSON.parse(
  JSON.parse(fs.readFileSync(path.join(folder, "SolversScope-Update.json"), "utf-8")).manifest
);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = http.createServer((request, response) => {
  const file = path.join(folder, path.basename(request.url));
  if (fs.existsSync(file)) response.end(fs.readFileSync(file));
  else response.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

const open = () =>
  spawn(program, [`--remote-debugging-port=${port}`, ...(ownFolder ? [`--user-data-dir=${userData}`] : [])], {
    env: { ...process.env, SOLVERSSCOPE_UPDATE_URL: `http://127.0.0.1:${server.address().port}/` },
    detached: true,
    stdio: "ignore"
  });
async function until(what, seconds, test) {
  for (let i = 0; i < seconds * 4; i++) {
    const result = await test().catch(() => null);
    if (result) return result;
    await wait(250);
  }
  console.log("FAIL: " + what);
  process.exit(1);
}
const findPage = async () =>
  (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.url.includes("hub.html"));

const first = open();
const before = await until("the app opens", 60, findPage);
if (before.url.includes("/updates/")) throw new Error("It is already updated");
await until("the update is downloaded", 60, async () =>
  fs.existsSync(path.join(userData, "updates", version, "update.json"))
);
console.log("downloaded " + version);
await wait(1000);
first.kill();
await until(
  "the app closes",
  30,
  async () =>
    !(await findPage().then(
      () => true,
      () => false
    ))
);
await wait(2000);

open().unref();
const page = await until("the updated app opens", 60, findPage);
if (!page.url.includes(`/updates/${version}/`)) throw new Error("Still the old version: " + page.url);
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve) => (socket.onopen = resolve));
let text = "";
socket.onmessage = (event) => (text = JSON.parse(event.data).result?.result?.value ?? "");
await until("the notice appears", 30, async () => {
  const expression = `document.querySelector(".app-updated-notice")?.innerText`;
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression } }));
  return text.includes(version);
});
console.log("PASS: " + text);
process.exit(0);

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

// Checks an installed SolversScope started with --remote-debugging-port=<port>: every tab opens without an error, and Ask
// answers a question. Saves a screenshot. Usage: node checkInstalledApp.mjs <port> <screenshot.png>
import fs from "fs";

const [port, screenshot] = process.argv.slice(2);
const LAST_TAB = 21; // TabType.Ask
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let page;
for (let i = 0; i < 60 && page === undefined; i++) {
  await wait(1000);
  try {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    page = pages.find((x) => x.type === "page" && x.url.includes("hub.html"));
  } catch {}
}
if (page === undefined) throw new Error("The app's window never opened");
await wait(5000);

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve) => (socket.onopen = resolve));
const waiting = new Map();
const errors = [];
let next = 0;
socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id !== undefined) waiting.get(message.id)?.(message.result);
  else if (message.method === "Runtime.exceptionThrown") {
    const details = message.params.exceptionDetails;
    errors.push(details.exception?.description ?? details.text);
  }
};
const send = (method, params = {}) =>
  new Promise((resolve) => {
    waiting.set(++next, resolve);
    socket.send(JSON.stringify({ id: next, method, params }));
  });
const run = async (expression) => {
  const result = await send("Runtime.evaluate", { expression });
  if (result.exceptionDetails) errors.push(result.exceptionDetails.exception?.description ?? "error");
  return result.result.value;
};

await send("Runtime.enable");
for (let tab = 1; tab <= LAST_TAB; tab++) {
  await run(`window.tabs.addTab(${tab}); 1`);
  await wait(1500);
}
console.log("Tabs opened, errors:", errors);

const box = `[...document.querySelectorAll("textarea")].find((x) => x.offsetParent)`;
const asked = await run(`(() => {
  const box = ${box};
  if (!box) return false;
  box.value = "What is 7 times 6? Answer with the number.";
  box.dispatchEvent(new Event("input", { bubbles: true }));
  [...document.querySelectorAll("button.ask-send")].find((x) => x.offsetParent).click();
  return true;
})()`);
let answer = "";
for (let i = 0; asked && i < 420 && !/\b42\b/.test(answer); i++) {
  await wait(1000);
  answer = await run(`(() => {
    let e = ${box};
    while (e && !e.innerText.includes("7 times 6")) e = e.parentElement;
    return e ? e.innerText : "";
  })()`);
  if (/The model stopped|[Cc]ouldn't|isn't set up/.test(answer)) break;
}
console.log(asked ? "Ask said:\n" + answer : "No question box: " + (await run("document.body.innerText.slice(-600)")));
const picture = await send("Page.captureScreenshot", { format: "png" });
fs.writeFileSync(screenshot, Buffer.from(picture.data, "base64"));
const ok = errors.length === 0 && /\b42\b/.test(answer);
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);

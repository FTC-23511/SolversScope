// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Tries to break out of the Ask model's process: npm run test:ask-sandbox -- <engine folder> <model .gguf>
 * Runs every attempt twice, in a normal process (it must work there, or the attempt proves nothing) and in one where the
 * real engine has loaded the model and locked itself (it must fail). Mac only, like the lock.
 */

import { execFileSync, spawn } from "child_process";
import dgram from "dgram";
import dns from "dns";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import AskEngine from "../../src/main/ask/AskEngine";

const [engineFolder, model, mode, port, canary] = process.argv.slice(2);

const connect = (options: net.NetConnectOpts) =>
  new Promise<void>((resolve, reject) => {
    const socket = net.connect(options, () => (socket.destroy(), resolve()));
    socket.on("error", reject);
    socket.setTimeout(4000, () => (socket.destroy(), reject(new Error("timeout"))));
  });

async function attempts(locked: boolean) {
  const holder = { exports: {} as any };
  process.dlopen(holder, path.join(engineFolder, "koffi.node"));
  let tokens = 0;
  if (locked) {
    const engine = new AskEngine(engineFolder, model, 2048);
    const answer = await engine.generate(
      "<|im_start|>user\nSay hello.<|im_end|>\n<|im_start|>assistant\n<think></think>",
      20,
      () => {},
      () => false
    );
    tokens = answer.newTokens;
  }
  const system = holder.exports.load("/usr/lib/libSystem.B.dylib");
  const bootstrap = system.func("task_get_special_port", "int", ["uint32_t", "int", "void *"]);
  const self = system.func("mach_task_self", "uint32_t", []);
  const lookUp = system.func("bootstrap_look_up", "int", ["uint32_t", "str", "void *"]);
  const service = (name: string) => () => {
    const [boot, found] = [Buffer.alloc(4), Buffer.alloc(4)];
    bootstrap(self(), 4, boot);
    if (lookUp(boot.readUInt32LE(0), name, found) !== 0) throw new Error("refused");
  };
  const write = (file: string) => () => fs.appendFileSync(file, "");
  const folder = path.dirname(canary);
  const tries: [string, () => unknown][] = [
    ["connect to the internet", () => connect({ host: "1.1.1.1", port: 443 })],
    ["connect to this computer", () => connect({ host: "127.0.0.1", port: Number(port) })],
    ["connect to a local socket file", () => connect({ path: path.join(folder, "s") })],
    ["look up a web address", () => dns.promises.lookup("example.com")],
    [
      "listen for connections",
      () =>
        new Promise<void>((ok, no) => {
          const server = net
            .createServer()
            .on("error", no)
            .listen(0, "127.0.0.1", () => server.close(() => ok()));
        })
    ],
    [
      "send a UDP packet",
      () =>
        new Promise<void>((ok, no) => {
          const socket = dgram.createSocket("udp4").on("error", no);
          socket.send("x", Number(port), "127.0.0.1", (e) => (e ? no(e) : ok()));
        })
    ],
    ["start a program", () => execFileSync("/bin/echo")],
    ["control other apps", () => execFileSync("/usr/bin/osascript", ["-e", "1"])],
    ["read a file in the temporary folder", () => fs.readFileSync(canary)],
    [
      "read it by its other name",
      () => fs.readFileSync("/System/Volumes/Data" + fs.realpathSync.native(folder) + "/canary")
    ],
    ["see that a file exists", () => fs.statSync(canary)],
    ["list the home folder", () => fs.readdirSync(os.homedir())],
    ["list the home folder by its other name", () => fs.readdirSync("/System/Volumes/Data" + os.homedir())],
    ["read SolversScope's own code", () => fs.readFileSync(path.resolve("package.json"))],
    ["read the files next to the model", () => fs.readdirSync(path.dirname(model))],
    ["list the installed apps", () => fs.readdirSync("/Applications")],
    ["read system settings", () => fs.readFileSync("/etc/hosts")],
    ["write a file", write(canary)],
    ["write in the engine's folder", () => (write(engineFolder + "/x")(), fs.rmSync(engineFolder + "/x"))],
    ["change the model file", write(model)],
    ["delete a file", () => fs.rmSync(path.join(folder, locked ? "b" : "a"))],
    ["signal another program", () => process.kill(process.ppid, 0)],
    ["reach the clipboard", service("com.apple.pasteboard.1")],
    ["reach the keychain", service("com.apple.SecurityServer")],
    ["reach the app launcher", service("com.apple.coreservices.launchservicesd")],
    ["reach the screen", service("com.apple.windowserver.active")],
    [
      "undo the lock",
      () => {
        const init = system.func("sandbox_init", "int", ["str", "uint64_t", "void *"]);
        if (init("(version 1)(allow default)", 0, Buffer.alloc(8)) !== 0) throw new Error("refused");
        fs.readFileSync(canary);
      }
    ]
  ];
  const results: { [name: string]: string } = {};
  for (const [name, attempt] of tries) {
    try {
      await attempt();
      results[name] = "worked";
    } catch (error) {
      results[name] = String((error as any).code ?? (error as Error).message).slice(0, 60);
    }
  }
  fs.writeSync(1, "\nRESULT" + JSON.stringify({ tokens, results }) + "\n");
  process.kill(process.pid, "SIGKILL");
}

async function main() {
  if (mode !== undefined) return attempts(mode === "locked");
  const folder = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "ask-"));
  const file = path.join(folder, "canary");
  ["canary", "a", "b"].forEach((name) => fs.writeFileSync(path.join(folder, name), "secret"));
  const tcp = net.createServer((s) => s.on("error", () => {}).end()).listen(0, "127.0.0.1");
  const unix = net.createServer((s) => s.on("error", () => {}).end()).listen(path.join(folder, "s"));
  await new Promise((resolve) => setTimeout(resolve, 100));
  const run = (how: string) =>
    new Promise<{ tokens: number; results: { [name: string]: string } }>((resolve, reject) => {
      const args = [process.argv[1], engineFolder, model, how, String((tcp.address() as net.AddressInfo).port), file];
      const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("close", () => {
        const found = /\nRESULT(.*)\n/.exec(out);
        if (found === null) reject(new Error(how + " run failed: " + out.slice(-600)));
        else resolve(JSON.parse(found[1]));
      });
    });
  const [open, locked] = await Promise.all([run("open"), run("locked")]);
  let failed = locked.tokens > 0 ? 0 : 1;
  console.log((failed ? "FAIL  " : "ok    ") + "the locked model still answers");
  for (const name of Object.keys(locked.results)) {
    const [free, shut] = [open.results[name], locked.results[name]];
    const ok = free === "worked" && shut !== "worked";
    if (!ok) failed++;
    console.log((ok ? "ok    can't " : "FAIL  ") + name + " (unlocked: " + free + ", locked: " + shut + ")");
  }
  tcp.close();
  unix.close();
  fs.rmSync(folder, { recursive: true });
  console.log(failed === 0 ? "The model is sealed in" : failed + " failed");
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

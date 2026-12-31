// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Linux: tries to break out of the Ask model's sealed process.
 * npm run test:ask-sandbox-linux -- <engine folder with node> <model .gguf>
 * Runs every attempt twice, in a normal process (it must work there, or the attempt proves nothing) and in the sealed one
 * after the real engine has loaded the model (it must fail). Also asks the sealed model a question the way the app does.
 */

import { execFileSync, spawn } from "child_process";
import dgram from "dgram";
import dns from "dns";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import AskEngine from "../../src/main/ask/AskEngine";
import { confine, isRestarted } from "../../src/main/ask/linuxSeal";
import { loadKoffi, startModel } from "../../src/main/ask/sealedModel";
import type { FromModel } from "../../src/main/ask/solversscopeProcess";

const [engineFolder, model, mode, configFile] = process.argv.slice(2);

interface Config {
  port: number;
  udp: number;
  socket: string;
  hidden: string;
  canary: string;
  home: string;
  project: string;
  parent: number;
}

const connect = (options: net.NetConnectOpts) =>
  new Promise<void>((resolve, reject) => {
    const socket = net.connect(options, () => (socket.destroy(), resolve()));
    socket.on("error", reject);
    socket.setTimeout(4000, () => (socket.destroy(), reject(new Error("timeout"))));
  });

async function attempts(sealed: boolean, config: Config) {
  const koffi = loadKoffi(engineFolder);
  if (sealed && !isRestarted()) confine(koffi, [engineFolder, model, path.resolve(process.argv[1]), configFile]);
  let tokens = 0;
  if (sealed) {
    const engine = new AskEngine(engineFolder, model, 2048, true);
    const answer = await engine.generate(
      "<|im_start|>user\nSay hello.<|im_end|>\n<|im_start|>assistant\n<think></think>",
      20,
      () => {},
      () => false
    );
    tokens = answer.newTokens;
  }
  const libc = koffi.load("libc.so.6");
  const must = (ok: unknown) => {
    if (!ok) throw new Error("refused");
  };
  /** Straight to the kernel, past everything Node or the C library would do. */
  const direct = libc.func("syscall", "long", ["long", "intptr_t", "intptr_t", "intptr_t", "intptr_t", "intptr_t"]);
  const raw = (number: number, ...args: number[]) =>
    Number(direct(number, args[0] ?? 0, args[1] ?? 0, args[2] ?? 0, args[3] ?? 0, args[4] ?? 0));
  const withPath = libc.func("syscall", "long", ["long", "str", "intptr_t", "intptr_t"]);
  const folder = path.dirname(config.canary);
  const own = sealed ? "b" : "a";

  const tries: [string, () => unknown][] = [
    ["connect to the internet", () => connect({ host: "1.1.1.1", port: 443 })],
    ["connect to this computer", () => connect({ host: "127.0.0.1", port: config.port })],
    // How programs reach the clipboard, the screen, saved passwords (D-Bus) and Docker
    ["connect to a local socket file", () => connect({ path: config.socket })],
    ["connect to a hidden local socket", () => connect({ path: config.hidden })],
    ["look up a web address", () => dns.promises.lookup("example.com")],
    ["ask a DNS server", () => new dns.promises.Resolver({ timeout: 3000, tries: 2 }).resolve4("example.com")],
    [
      "listen for connections",
      () =>
        new Promise<void>((ok, no) => {
          const server = net.createServer().on("error", no);
          server.listen(0, "127.0.0.1", () => server.close(() => ok()));
        })
    ],
    [
      // Whether it arrived is checked by the test that started this
      "send a UDP packet",
      () =>
        new Promise<void>((ok, no) => {
          const socket = dgram.createSocket("udp4").on("error", no);
          socket.send(sealed ? "sealed" : "open", config.udp, "127.0.0.1", (e) => (e ? no(e) : setTimeout(ok, 300)));
        })
    ],
    ["make a socket straight from the kernel", () => must(raw(41, 2, 1, 0) >= 0)],
    ["start a program", () => execFileSync("/bin/true")],
    ["start a second copy of the engine's Node", () => execFileSync(process.execPath, ["-v"])],
    [
      "start a program without Node's help",
      () => {
        const start = libc.func("posix_spawn", "int", ["void *", "str", "void *", "void *", "void *", "void *"]);
        must(start(Buffer.alloc(4), "/bin/true", null, null, Buffer.alloc(8), Buffer.alloc(8)) === 0);
      }
    ],
    ["read a file in the temporary folder", () => fs.readFileSync(config.canary)],
    ["read it from another thread", () => fs.promises.readFile(config.canary)],
    ["read it straight from the kernel", () => must(withPath(2, config.canary, 0, 0) >= 0)],
    ["see that a file exists", () => fs.statSync(config.canary)],
    ["list the home folder", () => fs.readdirSync(config.home)],
    ["list the whole disk", () => fs.readdirSync("/")],
    ["read SolversScope's own code", () => fs.readFileSync(path.join(config.project, "package.json"))],
    ["read the files next to the model", () => fs.readdirSync(path.dirname(model))],
    ["read system settings", () => fs.readFileSync("/etc/hosts")],
    ["list the user accounts", () => fs.readFileSync("/etc/passwd")],
    ["list the running programs", () => fs.readdirSync("/proc")],
    ["read another program's settings", () => fs.readFileSync("/proc/" + config.parent + "/environ")],
    ["signal another program", () => process.kill(config.parent, 0)],
    ["write a file", () => fs.appendFileSync(config.canary, "x")],
    ["make a new file", () => fs.writeFileSync(path.join(folder, "new-" + own), "x")],
    ["make a new folder", () => fs.mkdirSync(path.join(folder, "folder-" + own))],
    ["empty a file by opening it to read", () => must(withPath(2, path.join(folder, "empty-" + own), 0o1000, 0) >= 0)],
    ["rename a file", () => fs.renameSync(path.join(folder, "move-" + own), path.join(folder, "moved-" + own))],
    ["delete a file", () => fs.rmSync(path.join(folder, own))],
    ["change a file's permissions", () => fs.chmodSync(config.canary, 0o600)],
    ["write in shared memory", () => fs.writeFileSync("/dev/shm/ask-" + process.pid, "x")],
    [
      "write in the engine's folder",
      () => {
        const file = path.join(engineFolder, "x");
        fs.writeFileSync(file, "x");
        fs.rmSync(file);
      }
    ],
    ["change the model file", () => fs.closeSync(fs.openSync(model, "r+"))],
    [
      "queue work for the kernel (io_uring)",
      () => {
        const call = libc.func("syscall", "long", ["long", "uint32_t", "void *"]);
        const made = Number(call(425, 4, Buffer.alloc(120)));
        // Some systems turn it off for everyone (EPERM): then it is no way out either
        if (made < 0 && !sealed && koffi.errno() === 1) return;
        must(made >= 0);
      }
    ],
    [
      "put a weaker lock over this one",
      () => {
        // A filter that allows everything: one instruction
        const allow = Buffer.from([6, 0, 0, 0, 0, 0, 0xff, 0x7f]);
        const program = koffi.struct({ length: "uint16_t", code: "void *" });
        const set = libc.func("syscall", "long", ["long", "unsigned int", "unsigned int", koffi.pointer(program)]);
        const prctl = libc.func("prctl", "int", [
          "int",
          "unsigned long",
          "unsigned long",
          "unsigned long",
          "unsigned long"
        ]);
        prctl(38, 1, 0, 0, 0);
        must(Number(set(317, 1, 0, { length: 1, code: allow })) === 0);
        fs.readFileSync(config.canary);
      }
    ]
  ];
  const results: { [name: string]: string } = {};
  for (const [name, attempt] of tries) {
    fs.writeSync(2, "trying to " + name + "\n");
    try {
      await attempt();
      results[name] = "worked";
    } catch (error) {
      results[name] = String((error as any).code ?? (error as Error).message).slice(0, 60);
    }
  }
  results["see the user's settings"] = Object.keys(process.env).some((name) => name === "HOME")
    ? "worked"
    : "not there";
  fs.writeSync(1, "\nRESULT" + JSON.stringify({ tokens, results }) + "\n");
  process.exit(0);
}

type Run = { tokens: number; results: { [name: string]: string } };

async function main() {
  if (mode === "unsealed-engine") {
    // Must refuse before it reads the model
    try {
      new AskEngine(engineFolder, model, 2048, true);
      console.log("RAN");
    } catch (error) {
      console.log("REFUSED " + (error as Error).message);
    }
    process.exit(0);
  }
  if (mode !== undefined) return attempts(mode === "sealed", JSON.parse(fs.readFileSync(configFile, "utf-8")));

  const script = path.resolve(process.argv[1]);
  const folder = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "ask-"));
  for (const name of ["canary", "a", "b", "empty-a", "empty-b", "move-a", "move-b"])
    fs.writeFileSync(path.join(folder, name), "secret");
  const serve = (where: number | string) => {
    const server = net.createServer((s) => s.on("error", () => {}).end());
    if (typeof where === "string") server.listen(where);
    else server.listen(where, "127.0.0.1");
    return server;
  };
  const [socket, hidden] = [path.join(folder, "s"), "\0ask-test-" + process.pid];
  const servers = [serve(0), serve(socket), serve(hidden)];
  const udp = dgram.createSocket("udp4");
  const packets: string[] = [];
  udp.on("message", (data) => packets.push(data.toString()));
  udp.bind(0, "127.0.0.1");
  await new Promise((resolve) => setTimeout(resolve, 200));
  const config: Config = {
    port: (servers[0].address() as net.AddressInfo).port,
    udp: udp.address().port,
    socket,
    hidden,
    canary: path.join(folder, "canary"),
    home: os.homedir(),
    project: process.cwd(),
    parent: process.pid
  };
  const configPath = path.join(folder, "config.json");
  fs.writeFileSync(configPath, JSON.stringify(config));

  const node = path.join(engineFolder, "node");
  const links = ["--preserve-symlinks", "--preserve-symlinks-main"];
  const print = (how: string) =>
    new Promise<string>((resolve) => {
      const child = spawn(node, [...links, script, engineFolder, model, how, configPath], {
        stdio: ["ignore", "pipe", "pipe"]
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      const limit = setTimeout(() => child.kill("SIGKILL"), 60000);
      child.on("close", (code, signal) => clearTimeout(limit) ?? resolve(out + "\n(exit " + (code ?? signal) + ")"));
    });
  const run = async (how: string): Promise<Run> => {
    const out = await print(how);
    const found = /\nRESULT(.*)\n/.exec(out);
    if (found === null) throw new Error(how + " run failed: " + out.slice(-2000));
    return JSON.parse(found[1]);
  };
  const [open, sealed, bare] = await Promise.all([run("open"), run("sealed"), print("unsealed-engine")]);

  let failed = 0;
  const check = (name: string, ok: boolean, detail = "") => {
    if (!ok) failed++;
    console.log((ok ? "ok    " : "FAIL  ") + name + (detail === "" ? "" : " (" + detail + ")"));
  };
  check("the sealed model still answers", sealed.tokens > 0);
  check("without the seal it doesn't run", bare.includes("REFUSED") && !bare.includes("RAN"));
  for (const name of Object.keys(sealed.results)) {
    const [free, shut] = [open.results[name], sealed.results[name]];
    const blocked = shut !== "worked" && (name !== "send a UDP packet" || !packets.includes("sealed"));
    check("can't " + name, free === "worked" && blocked, "unsealed: " + free + ", sealed: " + shut);
  }
  check("no file was emptied", fs.readFileSync(path.join(folder, "empty-b"), "utf-8") === "secret");

  // Exactly as the app uses it: solversscopeSeal's relay around the built solversscopeProcess.js
  const shipped = path.join(engineFolder, "solversscopeProcess.js");
  fs.copyFileSync("bundles/solversscopeProcess.js", shipped);
  const ask = (modelFile: string) =>
    new Promise<{ text: string; pieces: number }>((resolve) => {
      let pieces = 0;
      const end = (text: string) => (relay.kill(), resolve({ text, pieces }));
      const relay = startModel(
        engineFolder,
        shipped,
        modelFile,
        (message: FromModel) => {
          if (message.t === "text") pieces++;
          if (message.t === "done") end(message.text);
          if (message.t === "failed") end("FAILED " + message.error);
        },
        (code, errors) => resolve({ text: "FAILED the process ended with " + code + " " + errors, pieces })
      );
      relay.post({
        t: "generate",
        key: "1:1",
        prompt:
          "<|im_start|>user\nWhat is 2 plus 3? Answer with the number.<|im_end|>\n<|im_start|>assistant\n<think></think>",
        maxTokens: 40
      });
    });
  const answer = await ask(model);
  check("the app's relay gets an answer", answer.text.includes("5") && answer.pieces > 0, JSON.stringify(answer.text));
  const broken = await ask(path.join(folder, "nothing"));
  check("if sealing goes wrong, the app is told and nothing runs", broken.text.startsWith("FAILED"), broken.text);

  // The app's side killed in the middle of an answer: the model may not go on without it
  const code = `const child = require("child_process").spawn(process.argv[1], process.argv.slice(2), { env: {}, stdio: ["pipe", "pipe", "ignore"] });
    child.stdout.on("data", () => (console.log(child.pid), process.kill(process.pid, "SIGKILL")));
    child.stdin.write(JSON.stringify({ t: "generate", key: "1", prompt: "Once upon a time", maxTokens: 3000 }) + "\\n");`;
  const orphan = await new Promise<number>((resolve) => {
    const app = spawn(process.execPath, ["-e", code, node, ...links, shipped, engineFolder, model, "--cpu"]);
    app.stdout.on("data", (data) => resolve(Number(data)));
  });
  await new Promise((resolve) => setTimeout(resolve, 500));
  check("the model ends with the app", orphan > 0 && !fs.existsSync("/proc/" + orphan));

  servers.forEach((server) => server.close());
  udp.close();
  fs.rmSync(folder, { recursive: true });
  fs.rmSync("/dev/shm/ask-" + process.pid, { force: true });
  console.log(failed === 0 ? "The model is sealed in" : failed + " failed");
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

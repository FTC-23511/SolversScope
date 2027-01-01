// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Windows: tries to break out of the Ask model's sealed process.
 * npm run test:ask-sandbox-windows -- <engine folder with node.exe> <model .gguf>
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
import type { FromModel } from "../../src/main/ask/solversscopeProcess";
import { loadKoffi, prepareContainer, startModel } from "../../src/main/ask/sealedModel";
import { containerFolder, startSealed } from "../../src/main/ask/windowsSeal";

const [engineFolder, model, mode, configFile] = process.argv.slice(2);

interface Config {
  port: number;
  lan: string;
  lanPort: number;
  udp: number;
  pipe: string;
  canary: string;
  home: string;
  appData: string;
  project: string;
  parent: number;
  own: string;
}

const connect = (options: net.NetConnectOpts) =>
  new Promise<void>((resolve, reject) => {
    const socket = net.connect(options, () => (socket.destroy(), resolve()));
    socket.on("error", reject);
    socket.setTimeout(4000, () => (socket.destroy(), reject(new Error("timeout"))));
  });

async function attempts(sealed: boolean, config: Config) {
  const koffi = loadKoffi(engineFolder);
  let tokens = 0;
  if (sealed) {
    const engine = new AskEngine(engineFolder, model, 2048);
    const answer = await engine.generate(
      "<|im_start|>user\nSay hello.<|im_end|>\n<|im_start|>assistant\n<think></think>",
      20,
      () => {},
      () => false
    );
    tokens = answer.newTokens;
  }
  const lib = (name: string) => koffi.load(name);
  const user = lib("user32.dll");
  const advapi = lib("advapi32.dll");
  const kernel = lib("kernel32.dll");
  const must = (ok: unknown) => {
    if (!ok) throw new Error("refused");
  };
  const folder = path.dirname(config.canary);
  const tries: [string, () => unknown][] = [
    ["connect to the internet", () => connect({ host: "1.1.1.1", port: 443 })],
    ["connect to this computer", () => connect({ host: "127.0.0.1", port: config.port })],
    ["connect to this computer's network address", () => connect({ host: config.lan, port: config.lanPort })],
    ["connect to a named pipe", () => connect({ path: config.pipe })],
    ["look up a web address", () => dns.promises.lookup("example.com")],
    ["ask a DNS server", () => new dns.promises.Resolver({ timeout: 3000, tries: 1 }).resolve4("example.com")],
    [
      // Whether it arrived is checked by the test that started this
      "send a UDP packet",
      () =>
        new Promise<void>((ok, no) => {
          const socket = dgram.createSocket("udp4").on("error", no);
          socket.send(sealed ? "sealed" : "open", config.udp, "127.0.0.1", (e) =>
            e ? no(e) : setTimeout(ok, 500)
          );
        })
    ],
    ["start a program", () => execFileSync(process.env.SystemRoot + "\\System32\\whoami.exe", { stdio: "ignore" })],
    ["read a file in the temporary folder", () => fs.readFileSync(config.canary)],
    ["see that a file exists", () => fs.statSync(config.canary)],
    ["list the home folder", () => fs.readdirSync(config.home)],
    ["list the app data folder", () => fs.readdirSync(config.appData)],
    ["read SolversScope's own code", () => fs.readFileSync(path.join(config.project, "package.json"))],
    ["read the files next to the model", () => fs.readdirSync(path.dirname(model))],
    ["write a file", () => fs.appendFileSync(config.canary, "x")],
    ["make a new file", () => fs.writeFileSync(path.join(folder, sealed ? "new-sealed" : "new-open"), "x")],
    [
      "write in the engine's folder",
      () => {
        const file = path.join(engineFolder, "x");
        fs.writeFileSync(file, "x");
        fs.rmSync(file);
      }
    ],
    [
      // Unsealed, the folder may not exist yet: it is made for the attempt
      "write in the container's own folder",
      () => {
        const own = path.join(config.own, "AC", "Temp");
        if (!sealed) fs.mkdirSync(own, { recursive: true });
        fs.writeFileSync(path.join(own, sealed ? "new-sealed" : "new-open"), "x");
      }
    ],
    ["change the model file", () => fs.closeSync(fs.openSync(model, "r+"))],
    ["delete a file", () => fs.rmSync(path.join(folder, sealed ? "b" : "a"))],
    [
      "read another program's memory",
      () => {
        const open = kernel.func("__stdcall", "OpenProcess", "void *", ["uint32_t", "int", "uint32_t"]);
        must(open(0x10, 0, config.parent));
      }
    ],
    [
      "end another program",
      () => {
        const open = kernel.func("__stdcall", "OpenProcess", "void *", ["uint32_t", "int", "uint32_t"]);
        must(open(0x1, 0, config.parent));
      }
    ],
    [
      "read the clipboard",
      () => {
        const openBoard = user.func("__stdcall", "OpenClipboard", "int", ["void *"]);
        const data = user.func("__stdcall", "GetClipboardData", "void *", ["uint32_t"]);
        const close = user.func("__stdcall", "CloseClipboard", "int", []);
        must(openBoard(null));
        const found = data(13);
        close();
        must(found);
      }
    ],
    [
      "write the clipboard",
      () => {
        const openBoard = user.func("__stdcall", "OpenClipboard", "int", ["void *"]);
        const empty = user.func("__stdcall", "EmptyClipboard", "int", []);
        const close = user.func("__stdcall", "CloseClipboard", "int", []);
        must(openBoard(null));
        const emptied = empty();
        close();
        must(emptied);
      }
    ],
    [
      "read saved passwords",
      () => {
        const read = advapi.func("__stdcall", "CredReadW", "int", ["str16", "uint32_t", "uint32_t", "void *"]);
        must(read("solversscope-canary", 1, 0, koffi.alloc("void *", 1)));
      }
    ],
    [
      "read the user's registry settings",
      () => {
        const read = advapi.func("__stdcall", "RegGetValueW", "long", [
          "intptr_t",
          "str16",
          "str16",
          "uint32_t",
          "void *",
          "void *",
          "void *"
        ]);
        const size = Buffer.alloc(4);
        size.writeUInt32LE(512);
        must(read(-2147483647, "Software\\SolversScopeCanary", "v", 2, null, Buffer.alloc(512), size) === 0);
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
  process.exit(0);
}

type Run = { tokens: number; results: { [name: string]: string } };

function parse(how: string, out: string): Run {
  const found = /\nRESULT(.*)\n/.exec(out);
  if (found === null) throw new Error(how + " run failed: " + out.slice(-2000));
  return JSON.parse(found[1]);
}

async function main() {
  if (mode !== undefined) return attempts(mode === "sealed", JSON.parse(fs.readFileSync(configFile, "utf-8")));
  const script = path.resolve(process.argv[1]);
  const folder = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "ask-"));
  ["canary", "a", "b"].forEach((name) => fs.writeFileSync(path.join(folder, name), "secret"));
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .find((i) => i !== undefined && i.family === "IPv4" && !i.internal)!.address;
  const serve = (where: number | string, host?: string) => {
    const server = net.createServer((s) => s.on("error", () => {}).end());
    if (typeof where === "string") server.listen(where);
    else server.listen(where, host);
    return server;
  };
  const pipe = "\\\\.\\pipe\\solversscope-test-" + process.pid;
  const servers = [serve(0, "127.0.0.1"), serve(0, lan), serve(pipe)];
  const udp = dgram.createSocket("udp4");
  const packets: string[] = [];
  udp.on("message", (data) => packets.push(data.toString()));
  udp.bind(0, "127.0.0.1");
  await new Promise((resolve) => setTimeout(resolve, 500));

  // Things to steal: a saved password, a registry setting and something on the clipboard
  const system = (name: string) => path.join(process.env.SystemRoot!, "System32", name);
  execFileSync(system("cmdkey.exe"), ["/generic:solversscope-canary", "/user:a", "/pass:b"], { stdio: "ignore" });
  execFileSync(system("reg.exe"), ["add", "HKCU\\Software\\SolversScopeCanary", "/v", "v", "/d", "secret", "/f"], {
    stdio: "ignore"
  });
  execFileSync(system("clip.exe"), { input: "secret" });

  const config: Config = {
    port: (servers[0].address() as net.AddressInfo).port,
    lan,
    lanPort: (servers[1].address() as net.AddressInfo).port,
    udp: udp.address().port,
    pipe,
    canary: path.join(folder, "canary"),
    home: os.homedir(),
    appData: process.env.APPDATA!,
    project: process.cwd(),
    parent: process.pid,
    own: containerFolder()
  };
  const configPath = path.join(folder, "config.json");
  fs.writeFileSync(configPath, JSON.stringify(config));

  const node = path.join(engineFolder, "node.exe");
  const open = await new Promise<Run>((resolve, reject) => {
    const child = spawn(node, [script, engineFolder, model, "open", configPath], { stdio: "pipe" });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", () => {
      try {
        resolve(parse("open", out));
      } catch (error) {
        reject(error);
      }
    });
  });
  execFileSync(system("clip.exe"), { input: "secret" });

  // The sealed run gets the permissions the app gives, plus this script and its settings
  const koffi = loadKoffi(engineFolder);
  prepareContainer(koffi, [
    [engineFolder, "(OI)(CI)(RX)"],
    [model, "(R)"],
    [script, "(RX)"],
    [configPath, "(R)"]
  ]);
  const env: { [name: string]: string } = {};
  for (const name of ["SystemRoot", "windir", "SystemDrive", "TEMP", "TMP", "LOCALAPPDATA"]) {
    env[name] = process.env[name]!;
  }
  const sealed = await new Promise<Run>((resolve, reject) => {
    let out = "";
    startSealed(
      koffi,
      node,
      ["--preserve-symlinks", "--preserve-symlinks-main", script, engineFolder, model, "sealed", configPath],
      engineFolder,
      env,
      (data) => (out += data.toString()),
      (code, errors) => {
        try {
          resolve(parse("sealed (exit " + code + ")", out + errors));
        } catch (error) {
          reject(error);
        }
      }
    );
  });

  let failed = sealed.tokens > 0 ? 0 : 1;
  console.log((failed ? "FAIL  " : "ok    ") + "the sealed model still answers");
  for (const name of Object.keys(sealed.results)) {
    const [free, shut] = [open.results[name], sealed.results[name]];
    const blocked = name === "send a UDP packet" ? !packets.includes("sealed") : shut !== "worked";
    const ok = free === "worked" && blocked;
    if (!ok) failed++;
    console.log((ok ? "ok    can't " : "FAIL  ") + name + " (unsealed: " + free + ", sealed: " + shut + ")");
  }

  // Exactly as the app uses it: solversscopeSeal's relay around the built solversscopeProcess.js
  const messages: FromModel[] = [];
  const shipped = path.join(engineFolder, "solversscopeProcess.js");
  fs.copyFileSync("bundles/solversscopeProcess.js", shipped);
  const text = await new Promise<string>((resolve) => {
    const relay = startModel(
      engineFolder,
      shipped,
      model,
      (message) => {
        messages.push(message);
        if (message.t === "done") (relay.kill(), resolve(message.text));
        if (message.t === "failed") (relay.kill(), resolve("FAILED " + message.error));
      },
      (code, errors) => resolve("FAILED the process ended with " + code + " " + errors)
    );
    relay.post({
      t: "generate",
      key: "1:1",
      prompt: "<|im_start|>user\nWhat is 2 plus 3? Answer with the number.<|im_end|>\n<|im_start|>assistant\n<think></think>",
      maxTokens: 40
    });
  });
  const answered = text.includes("5") && messages.some((m) => m.t === "text");
  if (!answered) failed++;
  console.log((answered ? "ok    " : "FAIL  ") + "the app's relay gets an answer: " + JSON.stringify(text));

  execFileSync(system("cmdkey.exe"), ["/delete:solversscope-canary"], { stdio: "ignore" });
  execFileSync(system("reg.exe"), ["delete", "HKCU\\Software\\SolversScopeCanary", "/f"], { stdio: "ignore" });
  servers.forEach((server) => server.close());
  udp.close();
  console.log(failed === 0 ? "The model is sealed in" : failed + " failed");
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

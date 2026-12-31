// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Main-process side of the Ask tab: setting up the model from a file the user picks, its check, and the model's process,
 * which every window shares and which is closed after a few idle minutes to give its memory back. Nothing here or anywhere
 * else in Ask may contact another computer: there is no download on purpose, and test/ask/askTests.ts checks it.
 */

import { app, BrowserWindow, dialog, shell, UtilityProcess, utilityProcess } from "electron";
import fs from "fs";
import os from "os";
import path from "path";
import { ASK_MODEL, AskReply, AskRequest, AskState, Passage } from "../../shared/ask";
import { cleanModel, copyModel, findPieces, hashFile } from "../ask/modelFile";
import type { FromModel, ToModel } from "../ask/solversscopeProcess";
import Wikipedia, { WIKIPEDIA_FILE } from "../ask/wikipedia";
import { INSTALLED_FILES } from "./ElectronConstants";

type Send = (window: BrowserWindow, name: string, data?: unknown) => boolean;

const IDLE_MS = 5 * 60 * 1000;
const LOW_MEMORY = 7.5e9;

const windows = new Map<number, { window: BrowserWindow; send: Send }>();
let busy: AskState | null = null;
let child: UtilityProcess | null = null;
let idle: NodeJS.Timeout | null = null;
/** Questions being answered, by "<window id>:<question id>". */
const running = new Set<string>();

const folder = () => path.join(app.getPath("userData"), "SolversScope");
/** The Mac app carries the model inside it. (Windows' installer puts it in the user's folder instead.) */
const bundledPath = () => path.join(engineFolder(), ASK_MODEL.file);
const isBundled = () => sizeOf(bundledPath()) === ASK_MODEL.bytes;
const installPath = () => path.join(folder(), ASK_MODEL.file);
const modelPath = () => (isBundled() ? bundledPath() : installPath());
const partPath = () => installPath() + ".part";
const engineFolder = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, "SolversScope")
    : path.join(
        __dirname,
        "../SolversScope",
        (process.platform === "darwin" ? "mac" : process.platform === "win32" ? "win" : "linux") + "-" + process.arch
      );

/** Where versions up to 1.3.1 kept their own model, which this one can't use: 3 GB that would never be freed. */
function removeOldModel() {
  const old = path.join(app.getPath("userData"), "ask");
  try {
    fs.rmSync(path.join(old, "gemma-4-e2b.gguf"), { force: true });
    fs.rmdirSync(old);
  } catch {
    // Not there, or something else is in it
  }
}

/** Opened at the first question that needs it; null when this build doesn't have it. */
let wikipedia: Wikipedia | null | undefined;
function openWikipedia(): Wikipedia | null {
  if (wikipedia === undefined) {
    const inFolder = app.isPackaged ? engineFolder() : path.join(__dirname, "../data");
    const file = path.join(inFolder, WIKIPEDIA_FILE);
    try {
      wikipedia = fs.existsSync(file) ? new Wikipedia(file) : null;
    } catch {
      wikipedia = null;
    }
  }
  return wikipedia;
}

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

const WHERE = "Ask only runs on Macs with Apple chips and on 64-bit Windows and Linux PCs.";

/** Linux can seal the model off (ask/linuxSeal.ts) from version 5.13 on. */
function canSeal(): boolean {
  if (process.platform !== "linux") return process.platform === "darwin" || process.platform === "win32";
  const [major, minor] = os.release().split(".").map(Number);
  return major > 5 || (major === 5 && minor >= 13);
}

function currentState(error?: string): AskState {
  // The model only runs where it can be sealed in: AskEngine.lockDown (macOS), windowsSeal.ts and linuxSeal.ts
  if (!canSeal()) {
    return {
      s: "unsupported",
      why:
        (process.platform === "linux" ? "Ask needs Linux 5.13 or newer. " : WHERE + " ") +
        "SolversScope can't seal the AI model off from the rest of this computer, so it doesn't start it."
    };
  }
  if (!fs.existsSync(path.join(engineFolder(), "koffi.node"))) {
    return {
      s: "unsupported",
      why: app.isPackaged ? WHERE : "The engine isn't here yet. Run: npm run ask:engine"
    };
  }
  if (busy !== null) return busy;
  if (sizeOf(modelPath()) === ASK_MODEL.bytes) return { s: "ready", bundled: isBundled() };
  return { s: "missing", error, lowMemory: os.totalmem() < LOW_MEMORY };
}

function reply(windowId: number, message: AskReply) {
  const target = windows.get(windowId);
  if (target !== undefined && !target.window.isDestroyed()) target.send(target.window, "ask", message);
}

function announce(error?: string) {
  const state = currentState(error);
  windows.forEach((_, id) => reply(id, { t: "state", state }));
}

/** Accepts the file only if it is exactly the one this version of SolversScope expects. */
async function checkAndInstall() {
  busy = { s: "checking" };
  announce();
  const hash = await hashFile(partPath());
  if (hash !== ASK_MODEL.sha256 && hash !== ASK_MODEL.cleanSha256) {
    fs.rmSync(partPath());
    throw new Error("That file isn't the model this version of SolversScope uses, or it is damaged. It was not kept.");
  }
  cleanModel(partPath());
  fs.renameSync(partPath(), installPath());
}

/** Runs one install at a time and reports how it ended. */
async function install(file: string) {
  if (busy !== null) return;
  busy = { s: "checking" };
  announce();
  let error: string | undefined;
  try {
    fs.mkdirSync(folder(), { recursive: true });
    const disk = fs.statfsSync(folder());
    if (disk.bavail * disk.bsize < ASK_MODEL.bytes + 5e8) {
      throw new Error("There isn't enough free disk space. Ask needs about 4 GB.");
    }
    // The size first: copying the wrong file would take a while
    const pieces = findPieces(file, ASK_MODEL.bytes);
    if (pieces === null && sizeOf(file) !== ASK_MODEL.bytes) {
      throw new Error(
        "That file isn't the model this version of SolversScope uses. Choose a SolversScope-Windows-model file or " +
          ASK_MODEL.file +
          "."
      );
    }
    await copyModel(pieces ?? [file], partPath());
    await checkAndInstall();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    fs.rmSync(partPath(), { force: true });
  }
  busy = null;
  announce(error);
}

function ensureProcess(): UtilityProcess {
  if (child !== null) return child;
  // Only what the system libraries need: none of the user's own settings or keys
  const env: { [name: string]: string } = {};
  for (const name of ["TMPDIR", "HOME"]) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  // Always the installer's copy: updates never carry the code that seals the model in
  let script = path.join(INSTALLED_FILES, "bundles/solversscopeProcess.js");
  let args = [engineFolder(), modelPath()];
  if (process.platform === "win32" || process.platform === "linux") {
    // The model runs in a sealed Node outside the app, which this process starts. It can't read inside the app's archive,
    // so the installer keeps a copy of solversscopeProcess.js next to the engine
    // (from source, copy it there now: the installer already has it).
    const sealedScript = path.join(engineFolder(), "solversscopeProcess.js");
    if (!app.isPackaged) fs.copyFileSync(script, sealedScript);
    args = [engineFolder(), sealedScript, modelPath()];
    script = path.join(INSTALLED_FILES, "bundles/solversscopeSeal.js");
    for (const name of ["SystemRoot", "windir", "SystemDrive", "TEMP", "TMP", "LOCALAPPDATA"]) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }
  }
  const started = utilityProcess.fork(script, args, {
    serviceName: "SolversScope",
    env,
    stdio: "ignore"
  });
  child = started;
  started.on("message", (message: FromModel) => {
    const [windowId, id] = message.key.split(":").map(Number);
    if (message.t === "text") {
      reply(windowId, { t: "text", id, text: message.text });
      return;
    }
    running.delete(message.key);
    if (message.t === "done") reply(windowId, { t: "done", id, text: message.text, reason: message.reason });
    else reply(windowId, { t: "failed", id, error: message.error });
    restartIdle();
  });
  started.on("exit", () => {
    if (child !== started) return;
    child = null;
    running.forEach((key) => {
      const [windowId, id] = key.split(":").map(Number);
      reply(windowId, {
        t: "failed",
        id,
        error: "The model stopped. The computer may be out of memory: close some programs and ask again."
      });
    });
    running.clear();
  });
  return started;
}

function restartIdle() {
  if (idle !== null) clearTimeout(idle);
  idle = setTimeout(() => {
    if (running.size === 0) child?.kill();
  }, IDLE_MS);
}

/** Ends the model's process and waits, so Windows lets go of the model file. */
async function stopProcess() {
  const old = child;
  if (old === null) return;
  await new Promise<void>((resolve) => {
    old.once("exit", () => resolve());
    if (!old.kill()) resolve();
  });
}

/**
 * Ends the model's process at once, and with it every chat it still holds in memory. Not a normal exit: the engine aborts
 * while it cleans up, which leaves a macOS crash report each time.
 */
function endModel() {
  if (idle !== null) clearTimeout(idle);
  idle = null;
  const pid = child?.pid;
  child = null;
  running.clear();
  if (pid === undefined) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

app.on("will-quit", endModel);

/** A window closed or reloaded: stop answering it. */
export function stopAsk(windowId: number) {
  running.forEach((key) => {
    if (key.startsWith(windowId + ":")) child?.postMessage({ t: "stop", key } as ToModel);
  });
  windows.delete(windowId);
  if (windows.size === 0) endModel();
}

export async function handleAsk(window: BrowserWindow, message: AskRequest, send: Send) {
  if (windows.size === 0 && app.isPackaged) removeOldModel();
  windows.set(window.id, { window, send });
  switch (message.t) {
    case "state":
      reply(window.id, { t: "state", state: currentState() });
      return;
    case "pickFile": {
      const pick = await dialog.showOpenDialog(window, {
        title: "Choose either SolversScope-Windows-model file, or " + ASK_MODEL.file,
        properties: ["openFile"],
        filters: [{ name: "Model", extensions: ["gguf", "part1", "part2"] }]
      });
      if (pick.canceled || pick.filePaths.length === 0) return;
      await install(pick.filePaths[0]);
      return;
    }
    case "showFile":
      shell.showItemInFolder(modelPath());
      return;
    case "remove": {
      const choice = await dialog.showMessageBox(window, {
        type: "question",
        title: "Remove model",
        message: "Remove the Ask model?",
        detail:
          "This frees about 3 GB. SolversScope can't download it again: to use Ask later you need the two SolversScope-Windows-model files from the Releases page.",
        buttons: ["Remove", "Cancel"],
        defaultId: 1,
        cancelId: 1
      });
      if (choice.response !== 0) return;
      await stopProcess();
      fs.rmSync(installPath(), { force: true });
      announce();
      return;
    }
    case "generate": {
      if (currentState().s !== "ready") {
        reply(window.id, { t: "failed", id: message.id, error: "The model isn't set up." });
        return;
      }
      const key = window.id + ":" + message.id;
      running.add(key);
      ensureProcess().postMessage({
        t: "generate",
        key,
        prompt: message.prompt,
        maxTokens: message.maxTokens
      } as ToModel);
      return;
    }
    case "wikipedia": {
      let passages: Passage[] = [];
      try {
        passages = openWikipedia()?.search(message.question) ?? [];
      } catch {
        // The model can still answer without it
      }
      reply(window.id, { t: "wikipedia", id: message.id, passages });
      return;
    }
    case "forget":
      child?.postMessage({ t: "forget" } as ToModel);
      return;
    case "stop":
      child?.postMessage({ t: "stop", key: window.id + ":" + message.id } as ToModel);
      return;
  }
}

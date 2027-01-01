// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Windows: runs solversscopeProcess.js in a sealed Node (windowsSeal.ts) and passes messages between it and the app. This side is
 * not sealed and never reads the model: it only gives the container permission to read the engine and the model file.
 */

import { execFileSync } from "child_process";
import path from "path";
import type { FromModel, ToModel } from "./solversscopeProcess";
import { Sealed, containerFolder, containerSid, registerContainer, startSealed } from "./windowsSeal";

/** Marks a line of output as a message (anything else the engine prints is ignored). */
export const MESSAGE = "\u0001";

export interface SealedModel {
  post(message: ToModel): void;
  kill(): void;
}

export function loadKoffi(engineFolder: string): any {
  const holder = { exports: {} as any };
  process.dlopen(holder, path.join(engineFolder, "koffi.node"));
  return holder.exports;
}

function icacls(file: string, ...how: string[]) {
  const program = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe");
  try {
    execFileSync(program, [file, ...how, "/q"], { windowsHide: true, stdio: "ignore" });
  } catch {
    // Under Program Files every container can read already; anywhere else the model's process fails to start
  }
}

/** Records the container, lets it read these (and nothing else of the user's), and lets it write nothing. */
export function prepareContainer(koffi: any, readable: [string, string][]): void {
  registerContainer(koffi);
  const who = "*" + containerSid(koffi).text;
  for (const [file, rights] of readable) icacls(file, "/grant", who + ":" + rights);
  // Its own folder, the one place it could have written to: the permissions Windows gave it there are taken away
  icacls(containerFolder(), "/inheritance:d", "/t");
  icacls(containerFolder(), "/remove", who, "/t");
}

/**
 * `engineFolder` holds node.exe, koffi and the engine; `script` is solversscopeProcess.js. If the graphics card's driver brings the
 * model down before it has answered anything, it is started once more on the processor alone.
 */
export function startModel(
  engineFolder: string,
  script: string,
  modelPath: string,
  onMessage: (message: FromModel) => void,
  onExit: (code: number, errors: string) => void
): SealedModel {
  const koffi = loadKoffi(engineFolder);
  prepareContainer(koffi, [
    [engineFolder, "(OI)(CI)(RX)"],
    ...(path.dirname(script) === engineFolder ? [] : ([[script, "(RX)"]] as [string, string][])),
    [modelPath, "(R)"]
  ]);

  const env: { [name: string]: string } = {};
  for (const name of ["SystemRoot", "windir", "SystemDrive", "TEMP", "TMP", "LOCALAPPDATA"]) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  const unanswered = new Map<string, ToModel>();
  let answered = false;
  let onlyProcessor = false;
  let killed = false;
  let child: Sealed;

  const start = () => {
    let pending = "";
    const decoder = new TextDecoder();
    const extra: { [name: string]: string } = onlyProcessor ? { GGML_VK_VISIBLE_DEVICES: "" } : {};
    child = startSealed(
      koffi,
      path.join(engineFolder, "node.exe"),
      [
        // Node would otherwise look up every folder above the script, which the container may not
        "--preserve-symlinks",
        "--preserve-symlinks-main",
        script,
        engineFolder,
        modelPath,
        ...(onlyProcessor ? ["--cpu"] : [])
      ],
      engineFolder,
      { ...env, ...extra },
      (data) => {
        const lines = (pending + decoder.decode(data, { stream: true })).split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          const at = line.indexOf(MESSAGE);
          if (at < 0) continue;
          const message = JSON.parse(line.slice(at + 1)) as FromModel;
          if (message.t !== "failed") answered = true;
          if (message.t !== "text") unanswered.delete(message.key);
          onMessage(message);
        }
      },
      (code, errors) => {
        if (!killed && !answered && !onlyProcessor && unanswered.size > 0) {
          onlyProcessor = true;
          start();
          unanswered.forEach((message) => child.write(JSON.stringify(message) + "\n"));
        } else onExit(code, errors);
      }
    );
  };
  start();

  return {
    post(message) {
      if (message.t === "generate") unanswered.set(message.key, message);
      child.write(JSON.stringify(message) + "\n");
    },
    kill() {
      killed = true;
      child.kill();
    }
  };
}

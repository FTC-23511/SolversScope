// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Main-process side of the Drive Sim tab: one robot process per window, its file dialogs, and CAD part splitting. */

import { app, BrowserWindow, dialog, UtilityProcess, utilityProcess } from "electron";
import fs from "fs";
import path from "path";
import type { FromSim, ToSim } from "../../shared/physics/robotsim/messages";
import { splitRobotCad } from "./cadParts";
import { IS_UPDATED } from "./ElectronConstants";
import { findDefaultRunsFolder } from "./runsFolder";
import { findRobotRepo } from "./simAutos";

type Send = (window: BrowserWindow, name: string, data?: unknown) => boolean;

/** What the tab asks of the main process itself (everything else goes to the robot's process). */
export type RobotSimRequest =
  | { t: "defaultProject" }
  | { t: "pickProject" }
  | { t: "pickConfig" }
  | { t: "openSetup" }
  | { t: "saveFile"; name: string; text: string; kind: "xml" | "json" }
  | { t: "splitCad"; robot: string; path: string; parts: { name: string; nodes: number[] }[] };

const running: { [windowId: number]: UtilityProcess } = {};

function ensure(window: BrowserWindow, send: Send): UtilityProcess {
  const existing = running[window.id];
  if (existing !== undefined) return existing;
  // Updates carry their own copy (Java can't read the one in the installer's archive, so that is beside it)
  const runtime =
    app.isPackaged && !IS_UPDATED
      ? path.join(process.resourcesPath, "simRuntime")
      : path.join(__dirname, "..", "simRuntime");
  const cache = path.join(app.getPath("userData"), "robotSim", window.id.toString());
  const child = utilityProcess.fork(path.join(__dirname, "robotSimProcess.js"), [runtime, cache], {
    serviceName: "SolversScope Drive Sim"
  });
  running[window.id] = child;
  child.on("message", (message: FromSim) => {
    if (!window.isDestroyed()) send(window, "robot-sim", message);
  });
  child.on("exit", (code) => {
    if (running[window.id] === child) delete running[window.id];
    if (code !== 0 && !window.isDestroyed()) {
      send(window, "robot-sim", {
        t: "status",
        s: "error",
        text: "The simulator stopped. Press Build to start it again."
      } as FromSim);
    }
  });
  return child;
}

/** The FTC project worked on last, where Android Studio keeps projects. */
function findStudioProject(): string | null {
  const home = app.getPath("home");
  const found: { folder: string; modified: number }[] = [];
  for (const parent of ["StudioProjects", "AndroidStudioProjects", "Documents/GitHub", "GitHub"]) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(path.join(home, parent));
    } catch {
      continue;
    }
    for (const name of names) {
      const folder = path.join(home, parent, name);
      const source = path.join(folder, "TeamCode", "src", "main");
      if (!fs.existsSync(source) || !fs.existsSync(path.join(folder, "gradlew"))) continue;
      const git = path.join(folder, ".git", "index");
      found.push({ folder, modified: fs.statSync(fs.existsSync(git) ? git : source).mtimeMs });
    }
  }
  found.sort((a, b) => b.modified - a.modified);
  return found[0]?.folder ?? null;
}

/** Ends a window's robot (the window closed or reloaded). Its Java process ends with it: its input closes. */
export function stopRobotSim(windowId: number) {
  running[windowId]?.kill();
  delete running[windowId];
}

export async function handleRobotSim(
  window: BrowserWindow,
  message: ToSim | RobotSimRequest,
  send: Send,
  reloadAssets: () => Promise<void>
) {
  const error = (text: string, detail: unknown) =>
    dialog.showMessageBox(window, {
      type: "error",
      title: "Error",
      message: text,
      detail: detail instanceof Error ? detail.message : String(detail)
    });
  switch (message.t) {
    case "defaultProject": {
      const repo = findRobotRepo(findDefaultRunsFolder()) ?? findStudioProject();
      if (repo !== null) ensure(window, send).postMessage({ t: "project", folder: repo } as ToSim);
      return;
    }
    case "pickProject": {
      const pick = await dialog.showOpenDialog(window, {
        title: "Choose your robot project (the folder with gradlew in it)",
        properties: ["openDirectory"]
      });
      if (!pick.canceled && pick.filePaths.length > 0) {
        ensure(window, send).postMessage({ t: "project", folder: pick.filePaths[0] } as ToSim);
      }
      return;
    }
    case "pickConfig": {
      const pick = await dialog.showOpenDialog(window, {
        title: "Choose a robot configuration file",
        properties: ["openFile"],
        filters: [{ name: "Robot configuration", extensions: ["xml"] }]
      });
      if (!pick.canceled && pick.filePaths.length > 0) {
        ensure(window, send).postMessage({ t: "readConfig", path: pick.filePaths[0] } as ToSim);
      }
      return;
    }
    case "openSetup": {
      const pick = await dialog.showOpenDialog(window, {
        title: "Open a robot setup",
        properties: ["openFile"],
        filters: [{ name: "Robot setup", extensions: ["json"] }]
      });
      if (pick.canceled || pick.filePaths.length === 0) return;
      try {
        send(window, "robot-sim-setup", JSON.parse(fs.readFileSync(pick.filePaths[0], "utf-8")));
      } catch (e) {
        error("Couldn't read that robot setup", e);
      }
      return;
    }
    case "saveFile": {
      const pick = await dialog.showSaveDialog(window, {
        title: "Save",
        defaultPath: message.name,
        filters: [{ name: message.kind.toUpperCase(), extensions: [message.kind] }]
      });
      if (pick.canceled || pick.filePath === undefined || pick.filePath === "") return;
      try {
        fs.writeFileSync(pick.filePath, message.text);
      } catch (e) {
        error("Couldn't save the file", e);
      }
      return;
    }
    case "splitCad":
      try {
        const name = splitRobotCad(message.robot, message.path, message.parts);
        await reloadAssets();
        send(window, "robot-sim-cad", name);
      } catch (e) {
        error("Couldn't make the moving parts", e);
      }
      return;
    default:
      // Nothing to stop or feed yet: don't start a process for it
      if (
        running[window.id] === undefined &&
        (message.t === "run" || message.t === "pad" || message.t === "stop" || message.t === "unload")
      ) {
        if (message.t !== "run" || !message.on) return;
      }
      ensure(window, send).postMessage(message);
  }
}

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

import { app, session, shell } from "electron";
import path from "path";
import { fileURLToPath } from "url";
import { INSTALLED_FILES } from "./ElectronConstants";

/** What SolversScope's own pages may ask Chromium for. Everything else (camera, microphone, location, USB…) is refused. */
const ALLOWED_PERMISSIONS = ["clipboard-sanitized-write", "fullscreen", "pointerLock"];

/** Opens a web page in the user's browser. Other kinds of links could start programs or open files, so they do nothing. */
export function openWebLink(url: unknown) {
  let protocol = "";
  try {
    protocol = new URL(String(url)).protocol;
  } catch {}
  if (protocol === "https:" || protocol === "http:") {
    shell.openExternal(String(url)).catch(() => {});
  } else {
    console.warn("Blocked a link that isn't a web page");
  }
}

/** Whether an address is one of the app's own files: the installer's, or the update's this code came from. */
function isOwnPage(url: string): boolean {
  let file: string;
  try {
    // Throws for other kinds of addresses. A file on another computer gives a path outside the app
    file = fileURLToPath(url);
  } catch {
    return false;
  }
  return [INSTALLED_FILES, path.join(__dirname, "..")].some((folder) => {
    const inside = path.relative(folder, file);
    return inside !== "" && !path.isAbsolute(inside) && inside.split(path.sep)[0] !== "..";
  });
}

/** Keeps every window on SolversScope's own files, whatever a log, robot or other player sends. Call before any window opens. */
export function secureWindows() {
  app.on("web-contents-created", (_, contents) => {
    // Links open in the browser, never in a window that can talk to the app
    contents.setWindowOpenHandler((details) => {
      openWebLink(details.url);
      return { action: "deny" };
    });
    contents.on("will-frame-navigate", (event) => {
      if (isOwnPage(event.url)) return;
      event.preventDefault();
      openWebLink(event.url);
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_, permission, callback) =>
      callback(ALLOWED_PERMISSIONS.includes(permission))
    );
    session.defaultSession.setPermissionCheckHandler((_, permission) => ALLOWED_PERMISSIONS.includes(permission));
  });
}

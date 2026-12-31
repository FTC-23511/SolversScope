// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import { app, session, shell } from "electron";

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

/** Keeps every window on SolversScope's own files, whatever a log, robot or other player sends. Call before any window opens. */
export function secureWindows() {
  app.on("web-contents-created", (_, contents) => {
    // Links open in the browser, never in a window that can talk to the app
    contents.setWindowOpenHandler((details) => {
      openWebLink(details.url);
      return { action: "deny" };
    });
    contents.on("will-frame-navigate", (event) => {
      if (event.url.startsWith("file:")) return;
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

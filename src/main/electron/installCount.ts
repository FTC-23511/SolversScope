// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Counts each new user once. The first time an installed SolversScope opens, it sends the team's Supabase (server 0)
 * one message: a random id made on this computer, mac/windows/linux and the app version. Nothing else (no name, no
 * log data). When the server confirms it, `install.json` in the user data folder is marked counted and it never sends
 * again; offline, it tries again on the next launch. Development runs (`npm start`) are not counted.
 * Server side: `dl_register_install` in supabase/downloads.sql.
 */

import crypto from "crypto";
import { app } from "electron";
import fs from "fs";
import path from "path";
import { SUPABASE_SERVERS } from "../../shared/supabaseServers";

type InstallFile = { id: string; counted: boolean };

export function countInstallOnce() {
  if (!app.isPackaged) return;
  const file = path.join(app.getPath("userData"), "install.json");
  let data: InstallFile | null = null;
  try {
    data = JSON.parse(fs.readFileSync(file, "utf8")) as InstallFile;
  } catch {}
  if (data === null || typeof data.id !== "string") {
    data = { id: crypto.randomUUID(), counted: false };
    try {
      fs.writeFileSync(file, JSON.stringify(data));
    } catch {
      return; // can't remember it, so don't send (it would count again next launch)
    }
  }
  if (data.counted) return;

  const server = SUPABASE_SERVERS[0];
  const platform = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux";
  const body = JSON.stringify({ p_id: data.id, p_platform: platform, p_version: app.getVersion() });
  const install = data;
  fetch(server.url + "/rest/v1/rpc/dl_register_install", {
    method: "POST",
    headers: { apikey: server.anonKey, Authorization: "Bearer " + server.anonKey, "Content-Type": "application/json" },
    body: body,
    signal: AbortSignal.timeout(10000)
  })
    .then((res) => {
      if (!res.ok) return; // e.g. the SQL isn't set up yet: try again next launch
      install.counted = true;
      fs.writeFileSync(file, JSON.stringify(install));
    })
    .catch(() => {}); // offline: try again next launch
}

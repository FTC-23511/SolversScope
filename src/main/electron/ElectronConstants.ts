// Copyright (c) 2021-2026 Littleton Robotics
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import { app } from "electron";
import fs from "fs";
import path from "path";
import { CODE_VERSION } from "../../shared/buildConstants";

// SolversScope: running from source (`npm start`) would otherwise keep its settings in a separate "Electron" folder, so
// your tabs and preferences seemed to vanish. Use the installed app's folder instead (must run before anything reads
// userData, which is why it lives at the top of this module).
// (--user-data-dir gives a dev run its own folder, so a test never touches your saved tabs)
if (!app.isPackaged && !app.commandLine.hasSwitch("user-data-dir"))
  app.setPath("userData", path.join(app.getPath("appData"), "SolversScope"));

/**
 * The tabs file. Installed builds use "state-<version>.json". Running from source shares the installed app's newest one
 * (so both show the same tabs), and only falls back to "state-dev.json" when the app was never installed.
 */
function stateFilename(): string {
  const folder = app.getPath("userData");
  if (app.isPackaged) return path.join(folder, "state-" + app.getVersion().replaceAll(".", "_") + ".json");
  try {
    const installed = fs
      .readdirSync(folder)
      .filter((name) => /^state-\d+_\d+_\d+\.json$/.test(name))
      .map((name) => ({ name, time: fs.statSync(path.join(folder, name)).mtimeMs }))
      .sort((a, b) => b.time - a.time);
    if (installed.length > 0) return path.join(folder, installed[0].name);
  } catch {}
  return path.join(folder, "state-dev.json");
}

// General
export const APP_VERSION = app.isPackaged ? CODE_VERSION : "dev";
/**
 * Where the installer put the files that updates don't carry (models, owlet, icons, docs, Ask's process). After an update
 * the code runs from the user's folder, so `__dirname` only finds bundles/, www/ and simRuntime/ (see update/launcher.ts).
 */
export const INSTALLED_FILES = app.isPackaged ? app.getAppPath() : path.join(__dirname, "..");
/** This code came from an update, not from the installer. */
export const IS_UPDATED = app.isPackaged && path.relative(INSTALLED_FILES, path.join(__dirname, "..")) !== "";
export const PREFS_FILENAME = path.join(app.getPath("userData"), "prefs.json");
export const STATE_FILENAME = stateFilename();
export const TYPE_MEMORY_FILENAME = path.join(app.getPath("userData"), "type-memory.json");
export const RECENT_UNITS_FILENAME = path.join(app.getPath("userData"), "recent-units.json");
export const BUNDLED_ASSETS = path.join(INSTALLED_FILES, "bundledAssets");
/** Official assets fetched by `npm install` for the Lite build (gitignored; packaged into installers via package.json build.files). */
export const DOWNLOADED_LITE_ASSETS = path.join(INSTALLED_FILES, "lite", "static", "bundledAssets");
export const AUTO_ASSETS = path.join(app.getPath("userData"), "autoAssets");
export const DEFAULT_USER_ASSETS = path.join(app.getPath("userData"), "userAssets");
export const AKIT_PATH_OUTPUT = path.join(app.getPath("temp"), "akit-log-path.txt");
/** The robot code's sim writes a new log's path here (RunAutos.java in the robot repo uses the same name). */
export const LOG_PATH_INPUT = path.join(app.getPath("temp"), "solversscope-log-path.txt");
export const LOG_PATH_INPUT_PERIOD = 250;
export const VIDEO_CACHE = path.join(app.getPath("temp"), "solversscope-video-cache");
export const VIDEO_CACHE_FALLBACK = path.join(app.getPath("userData"), "video-cache");
export const WINDOW_ICON =
  process.platform === "darwin" ? undefined : path.join(INSTALLED_FILES, "icons/window-icon.png");
export const HUB_DEFAULT_WIDTH = 1100;
export const HUB_DEFAULT_HEIGHT = 650;
export const SATELLITE_DEFAULT_WIDTH = 900;
export const SATELLITE_DEFAULT_HEIGHT = 500;

// Live RLOG
export const RLOG_CONNECT_TIMEOUT_MS = 3000; // How long to wait when connecting
export const RLOG_DATA_TIMEOUT_MS = 3000; // How long with no data until timeout
export const RLOG_MAX_MESSAGE_BYTES = 256 * 1024 * 1024; // A longer message means it isn't RLOG data
export const RLOG_HEARTBEAT_DELAY_MS = 500; // How long to wait between heartbeats
export const RLOG_HEARTBEAT_DATA = new Uint8Array([6, 3, 2, 8]);

// Download
export const DOWNLOAD_SYSTEMCORE_USERNAME = "systemcore";
export const DOWNLOAD_SYSTEMCORE_PASSWORD = "systemcore";
export const DOWNLOAD_ROBORIO_USERNAME = "lvuser";
export const DOWNLOAD_ROBORIO_PASSWORD = "";
export const DOWNLOAD_CONNECT_TIMEOUT_MS = 3000; // How long to wait when connecting
export const DOWNLOAD_RETRY_DELAY_MS = 1000; // How long to wait between connection attempts
export const DOWNLOAD_REFRESH_INTERVAL_MS = 5000; // How often to refresh file list when connected

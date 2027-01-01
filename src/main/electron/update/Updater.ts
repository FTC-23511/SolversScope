// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Keeps the installed app's code up to date: downloads a newer version in the background when SolversScope opens and
 * every hour after that. launcher.ts runs it the next time SolversScope opens. Updates aren't optional; the only sign of
 * one is the "was updated" message afterwards. Nothing about the user is sent: it only reads two files from the
 * "updates" release on GitHub (published with `npm run update:publish`).
 */

import { app, dialog, net, shell } from "electron";
import path from "path";
import { APP_VERSION, WINDOW_ICON } from "../ElectronConstants";
import { base } from "./base.json";
import { installPackage, isBad, isIntact, isNewer, markStarted, readManifest } from "./updatePackage";

// The test address only changes where the files come from: they must still be signed by the team
const UPDATE_URL =
  process.env.SOLVERSSCOPE_UPDATE_URL ?? "https://github.com/FTC-23511/SolversScope/releases/download/updates/";
const DOWNLOAD_PAGE = "https://github.com/FTC-23511/SolversScope/releases/latest";
const PERIOD_MS = 60 * 60 * 1000;

type Result = "current" | "ready" | "needsInstaller" | "bad" | "offline";

export default class Updater {
  private root = path.join(app.getPath("userData"), "updates");
  private checking: Promise<Result> | null = null;
  private readyVersion: string | null = null;
  private installerVersion: string | null = null;
  private started = false;

  /** @param onNeedsInstaller called when a newer version can't be installed as an update */
  constructor(private onNeedsInstaller: () => void) {}

  start() {
    if (!app.isPackaged) return;
    this.check();
    setInterval(() => this.check(), PERIOD_MS);
  }

  /** An update has been downloaded and runs the next time the app opens. */
  isReady() {
    return this.readyVersion !== null;
  }

  needsInstaller() {
    return this.installerVersion !== null;
  }

  /** Call when a window has opened. Returns the new version the first time after an update, otherwise null. */
  windowOpened(): string | null {
    if (this.started || !app.isPackaged) return null;
    this.started = true;
    return markStarted(this.root, APP_VERSION) ? APP_VERSION : null;
  }

  private check(): Promise<Result> {
    this.checking ??= this.run()
      .catch((error): Result => {
        console.error("Update check failed", error);
        return "offline";
      })
      .finally(() => (this.checking = null));
    return this.checking;
  }

  private async run(): Promise<Result> {
    const response = await net.fetch(UPDATE_URL + "SolversScope-Update.json", {
      cache: "no-store",
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error("GitHub answered " + response.status);
    const text = await response.text();
    const manifest = readManifest(text);
    if (!isNewer(manifest.version, this.readyVersion ?? APP_VERSION)) return this.isReady() ? "ready" : "current";
    if (manifest.base !== base) {
      if (manifest.base < base) return "current";
      this.installerVersion = manifest.version;
      this.onNeedsInstaller();
      return "needsInstaller";
    }
    if (isBad(this.root, manifest.version)) return "bad";
    if (!isIntact(path.join(this.root, manifest.version), base)) {
      const download = await net.fetch(UPDATE_URL + manifest.package.name, { signal: AbortSignal.timeout(10 * 60000) });
      if (!download.ok) throw new Error("GitHub answered " + download.status);
      installPackage(this.root, text, new Uint8Array(await download.arrayBuffer()));
    }
    this.readyVersion = manifest.version;
    return "ready";
  }

  /** Help for the user who asks: "Check for Updates..." and the button shown when a new installer is needed. */
  async showStatus() {
    const result: Result | "source" = app.isPackaged ? await this.check() : "source";
    const [message, detail] = {
      current: ["SolversScope is up to date", "You have version " + APP_VERSION + ". Updates install by themselves."],
      ready: ["Version " + this.readyVersion + " is ready", "It starts the next time you open SolversScope."],
      needsInstaller: [
        "Version " + this.installerVersion + " needs a new installer",
        "This update is too big to install by itself. Download it once from the Releases page. Your settings are kept."
      ],
      bad: [
        "You have version " + APP_VERSION,
        "The newest version didn't start on this computer, so SolversScope went back."
      ],
      offline: ["Couldn't check for updates", "SolversScope tries again by itself when you are online."],
      source: ["Running from source", "Run git pull, then npm run compile, to update."]
    }[result];
    const response = await dialog.showMessageBox({
      type: "info",
      title: "SolversScope",
      message,
      detail,
      buttons: result === "needsInstaller" ? ["Open Releases Page", "Later"] : ["OK"],
      defaultId: 0,
      icon: WINDOW_ICON
    });
    if (result === "needsInstaller" && response.response === 0) shell.openExternal(DOWNLOAD_PAGE);
  }
}

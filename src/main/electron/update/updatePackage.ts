// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * SolversScope's code updates: the signed file format, and choosing which copy of the code runs.
 *
 * An update is the app's own code only (bundles/, www/, simRuntime/), kept in <userData>/updates/<version>/. Everything
 * else (Electron, node_modules, robot and field models, Ask's engine and model) stays in the installer, so an update
 * only runs on installers with the same `base` number (base.json, see tools/update/packUpdate.mjs).
 *
 * update.json is { manifest: "<JSON text>", signature }. The team's private key signs the text; the text holds the
 * SHA-256 of every file. Nothing here uses Electron, so tests can run it.
 */

import { compareVersions } from "compare-versions";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import zlib from "zlib";

/** The private half is on the release computer only: ~/.config/solversscope/update-key.pem (never in git). */
export const UPDATE_PUBLIC_KEY = "MCowBQYDK2VwAyEAF1/Fci78CNq/wxdZhKepgqLjQJC2dybj6YXNMT8ntmc=";
export const MANIFEST_FILE = "update.json";
const STATE_FILE = "state.json";
const MAX_UNPACKED = 200e6;
/** Starts that ended before the window opened, before a version is given up on. */
const MAX_FAILED_STARTS = 2;

export type UpdateManifest = {
  version: string;
  base: number;
  package: { name: string; size: number; sha256: string };
  /** In the order they are stored in the package. */
  files: { path: string; size: number; sha256: string }[];
};

type UpdateState = {
  /** Processes that started this version and haven't opened a window yet. */
  starting?: { version: string; pids: number[] };
  /** Versions that didn't start on this computer. */
  bad?: string[];
  /** The version that last opened a window. */
  last?: string;
};

export const sha256 = (data: Uint8Array) => crypto.createHash("sha256").update(data).digest("hex");
const isVersion = (text: unknown): text is string =>
  typeof text === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(text);
export const isNewer = (a: string, b: string) => compareVersions(a, b) > 0;

/** Only plain paths inside the three code folders: a package can't write anywhere else. */
export function isSafePath(file: unknown): file is string {
  return (
    typeof file === "string" &&
    /^(bundles|www|simRuntime)(\/[A-Za-z0-9_@()+, -][A-Za-z0-9_@()+,. -]*)+$/.test(file) &&
    !/[. ](\/|$)/.test(file)
  );
}

/** Reads update.json. Throws unless the team signed it. */
export function readManifest(text: string, publicKey = UPDATE_PUBLIC_KEY): UpdateManifest {
  const outer = JSON.parse(text) as { manifest: string; signature: string };
  const key = crypto.createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
  if (!crypto.verify(null, Buffer.from(outer.manifest, "utf-8"), key, Buffer.from(outer.signature, "base64"))) {
    throw new Error("The update isn't signed by the team");
  }
  const manifest = JSON.parse(outer.manifest) as UpdateManifest;
  if (
    !isVersion(manifest.version) ||
    !Number.isInteger(manifest.base) ||
    !/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(manifest.package.name) ||
    !manifest.files.every((file) => isSafePath(file.path) && Number.isInteger(file.size) && file.size >= 0)
  ) {
    throw new Error("The update's description is damaged");
  }
  return manifest;
}

/** Unpacks a downloaded package into <root>/<version>. Nothing is left behind if any part of it is wrong. */
export function installPackage(root: string, manifestText: string, data: Uint8Array, publicKey = UPDATE_PUBLIC_KEY) {
  const manifest = readManifest(manifestText, publicKey);
  if (data.length !== manifest.package.size || sha256(data) !== manifest.package.sha256) {
    throw new Error("The update didn't download completely");
  }
  const unpacked = zlib.gunzipSync(data, { maxOutputLength: MAX_UNPACKED });
  fs.mkdirSync(root, { recursive: true });
  const temp = fs.mkdtempSync(path.join(root, "new-"));
  try {
    let offset = 0;
    for (const file of manifest.files) {
      const content = unpacked.subarray(offset, offset + file.size);
      offset += file.size;
      if (content.length !== file.size || sha256(content) !== file.sha256)
        throw new Error("Damaged file: " + file.path);
      const target = path.join(temp, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    fs.writeFileSync(path.join(temp, MANIFEST_FILE), manifestText);
    const final = path.join(root, manifest.version);
    if (isIntact(final, manifest.base, publicKey)) return; // another window's process was faster
    fs.rmSync(final, { recursive: true, force: true });
    fs.renameSync(temp, final);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

/** Whether every file of an installed update is still exactly what the team signed. */
export function isIntact(folder: string, base: number, publicKey = UPDATE_PUBLIC_KEY): boolean {
  try {
    const manifest = readManifest(fs.readFileSync(path.join(folder, MANIFEST_FILE), "utf-8"), publicKey);
    return (
      manifest.version === path.basename(folder) &&
      manifest.base === base &&
      manifest.files.every((file) => sha256(fs.readFileSync(path.join(folder, file.path))) === file.sha256)
    );
  } catch {
    return false;
  }
}

function loadState(root: string): UpdateState {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(root, STATE_FILE), "utf-8"));
    return typeof state === "object" && state !== null ? state : {};
  } catch {
    return {};
  }
}

/** Returns whether it could be saved. */
function saveState(root: string, state: UpdateState): boolean {
  try {
    fs.mkdirSync(root, { recursive: true });
    const temp = path.join(root, STATE_FILE + "." + process.pid);
    fs.writeFileSync(temp, JSON.stringify(state));
    fs.renameSync(temp, path.join(root, STATE_FILE));
    return true;
  } catch {
    return false;
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export const isBad = (root: string, version: string) => (loadState(root).bad ?? []).includes(version);

/** Never run this version again on this computer. Returns whether that could be saved. */
export function markBad(root: string, version: string): boolean {
  const state = loadState(root);
  state.bad = [...(state.bad ?? []).filter((x) => x !== version), version].slice(-20);
  delete state.starting;
  return saveState(root, state);
}

/**
 * The folder of the newest good update, or null to run the code inside the installer. Counts the start as failed until
 * markStarted is called, and deletes versions that are no longer needed (it keeps one older update to go back to).
 */
export function chooseUpdate(
  root: string,
  installed: string,
  base: number,
  publicKey = UPDATE_PUBLIC_KEY
): string | null {
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return null;
  }

  const state = loadState(root);
  if (state.starting !== undefined) {
    // Starts still going on in other processes aren't failures (Windows opens a process per log file)
    const failed = state.starting.pids.filter((pid) => !isRunning(pid)).length;
    if (failed >= MAX_FAILED_STARTS) {
      markBad(root, state.starting.version);
      return chooseUpdate(root, installed, base, publicKey);
    }
  }

  // Left behind if the app was closed while unpacking
  for (const name of names.filter((name) => name.startsWith("new-"))) {
    try {
      const folder = path.join(root, name);
      if (Date.now() - fs.statSync(folder).mtimeMs > 24 * 3600 * 1000) fs.rmSync(folder, { recursive: true });
    } catch {}
  }

  const good: string[] = [];
  for (const version of names.filter(isVersion).sort(compareVersions).reverse()) {
    const folder = path.join(root, version);
    if (
      good.length < 2 &&
      isNewer(version, installed) &&
      !(state.bad ?? []).includes(version) &&
      (good.length === 1 || isIntact(folder, base, publicKey)) // the older one is checked when it is needed
    ) {
      good.push(version);
    } else {
      try {
        fs.rmSync(folder, { recursive: true, force: true });
      } catch {} // still open in another process: next time
    }
  }
  if (good.length === 0) return null;

  const version = good[0];
  const pids = state.starting?.version === version ? state.starting.pids : [];
  state.starting = { version, pids: [...pids, process.pid] };
  // Without a record of the start, a version that can't start would be tried forever
  return saveState(root, state) ? path.join(root, version) : null;
}

/** Call once the window has opened. Returns whether this is the first time since the app was updated. */
export function markStarted(root: string, version: string): boolean {
  const state = loadState(root);
  const updated = isVersion(state.last) && isNewer(version, state.last);
  if (state.starting === undefined && state.last === version) return false;
  delete state.starting;
  state.last = version;
  saveState(root, state);
  return updated;
}

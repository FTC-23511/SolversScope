// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Top-bar "Import Robot CAD": a small dialog with a drop zone (drag your robot's .glb onto it) and a search
 * button. The main process copies the model into the user assets folder as a robot (robotCad.ts) and replies
 * "robot-cad-installed", which shows the result here and puts the robot on the 3D fields.
 */

let dialog: HTMLElement | null = null;
let statusLine: HTMLElement | null = null;
let installed: HTMLElement | null = null;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/** True for the model files this dialog takes. */
export function isCadFile(name: string): boolean {
  return name.toLowerCase().endsWith(".glb");
}

/** Sends a dropped or chosen file to the main process (null opens the system file window). */
export function importCadFile(path: string | null) {
  setStatus(path === null ? "Choose your robot's .glb file…" : "Adding…");
  window.sendMainMessage("import-robot-cad", path === null ? {} : { file: path });
}

function setStatus(text: string, good = false) {
  if (statusLine === null) return;
  statusLine.textContent = text;
  statusLine.classList.toggle("good", good);
}

function close() {
  dialog?.remove();
  dialog = null;
  statusLine = null;
  installed = null;
}

function refreshInstalled() {
  if (installed === null) return;
  const robots = (window.assets?.robots ?? []).filter(
    (robot) => !/Robot_FTCSimpleDriveBase|Robot_FRCKitBot|Robot_BioBuzzHive/.test(robot.path)
  );
  installed.textContent = robots.length === 0 ? "" : "Robots you have: " + robots.map((robot) => robot.name).join(", ");
}

/** Opens the dialog. */
export function openRobotCadImport() {
  if (dialog !== null) return;
  const backdrop = el("div", "cadimport-backdrop");
  const box = el("div", "cadimport");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Import robot CAD");

  const header = el("div", "cadimport-header");
  const titles = el("div", "cadimport-titles");
  titles.append(
    el("div", "cadimport-title", "Import robot CAD"),
    el(
      "div",
      "cadimport-subtitle",
      "Drop your robot's .glb file here, or search for it. It is saved, so you only do this once."
    )
  );
  const closeButton = el("button", "cadimport-close", "✕");
  closeButton.title = "Close";
  closeButton.addEventListener("click", close);
  header.append(titles, closeButton);

  const zone = el("div", "cadimport-zone");
  zone.append(
    el("div", "cadimport-zone-big", "Drag & drop your robot CAD"),
    el("div", "cadimport-zone-small", ".glb file")
  );
  const browse = el("button", "cadimport-browse", "Search for file…");
  zone.append(browse);
  zone.addEventListener("dragover", (event) => {
    event.preventDefault();
    event.stopPropagation();
    zone.classList.add("over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    event.stopPropagation(); // not an "open this log" drop
    zone.classList.remove("over");
    const file = event.dataTransfer?.files[0];
    if (file === undefined) return;
    if (!isCadFile(file.name)) {
      setStatus("That isn't a .glb file. Export your robot as GLB (glTF binary) and try again.");
      return;
    }
    importCadFile(window.electron.getFilePath(file));
  });
  browse.addEventListener("click", () => importCadFile(null));
  zone.addEventListener("click", (event) => {
    if (event.target === zone) importCadFile(null);
  });

  statusLine = el("div", "cadimport-status");
  installed = el("div", "cadimport-installed");
  const hint = el(
    "div",
    "cadimport-hint",
    "Tip: export from Onshape, Fusion or SolidWorks as glTF/GLB. If it sits sideways, edit rotations in its config.json."
  );
  box.append(header, zone, statusLine, installed, hint);
  backdrop.append(box);
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) close();
  });
  backdrop.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
  document.body.append(backdrop);
  dialog = backdrop;
  refreshInstalled();
  browse.focus();
}

/** The main process added a robot: confirm it in the dialog (if open). */
export function robotCadAdded(name: string) {
  setStatus("✓ Added “" + name + "”. It is now your robot on the 3D fields.", true);
  refreshInstalled();
}

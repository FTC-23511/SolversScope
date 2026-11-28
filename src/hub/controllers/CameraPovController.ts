// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
// http://github.com/Mechanical-Advantage
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import TabType from "../../shared/TabType";
import { Field3dRendererCommand_PovCamera } from "../../shared/renderers/Field3dRenderer";
import { CameraPovRendererCommand } from "../../shared/renderers/CameraPovRenderer";
import { clampValue, createUUID } from "../../shared/util";
import Field3dController from "./Field3dController";
import TabController from "./TabController";

const INCH = 0.0254;

/** Camera mount in the robot frame: inches and degrees (what teams measure on the robot). */
export type CameraPovSettings = {
  x: number; // forward
  y: number; // left
  z: number; // up
  yaw: number;
  pitch: number; // positive looks down
  roll: number;
  fov: number; // horizontal
  aspect: string; // key of ASPECTS
};

const ASPECTS: { key: string; label: string; value: number }[] = [
  { key: "4:3", label: "4:3 (webcam)", value: 4 / 3 },
  { key: "16:9", label: "16:9", value: 16 / 9 },
  { key: "1:1", label: "1:1", value: 1 }
];

const DEFAULTS: CameraPovSettings = { x: 8, y: 0, z: 16, yaw: 0, pitch: 20, roll: 0, fov: 70, aspect: "4:3" };

const PRESETS: { name: string; settings: Partial<CameraPovSettings> }[] = [
  { name: "Front (default)", settings: {} },
  { name: "Rear", settings: { x: -6, yaw: 180 } },
  { name: "Left side", settings: { x: 0, y: 7, yaw: 90 } },
  { name: "Right side", settings: { x: 0, y: -7, yaw: -90 } },
  { name: "Low intake view", settings: { x: 8, z: 4, pitch: 25, fov: 90 } },
  { name: "High front (shooter view)", settings: { x: 4, z: 16, pitch: 30, fov: 80 } },
  { name: "Chase (behind & above)", settings: { x: -20, z: 30, pitch: 25, fov: 80 } },
  { name: "Top-down", settings: { x: 0, z: 40, pitch: 90, fov: 90 } }
];

type FieldDef = { key: "x" | "y" | "z" | "yaw" | "pitch" | "roll" | "fov"; label: string; unit: string; min: number; max: number; step: number };
const FIELDS: FieldDef[] = [
  { key: "x", label: "Forward (X)", unit: "in", min: -40, max: 40, step: 0.25 },
  { key: "y", label: "Left (Y)", unit: "in", min: -40, max: 40, step: 0.25 },
  { key: "z", label: "Height (Z)", unit: "in", min: 0, max: 60, step: 0.25 },
  { key: "yaw", label: "Turn left (yaw)", unit: "°", min: -180, max: 180, step: 1 },
  { key: "pitch", label: "Look down (pitch)", unit: "°", min: -90, max: 90, step: 1 },
  { key: "roll", label: "Tilt (roll)", unit: "°", min: -180, max: 180, step: 1 },
  { key: "fov", label: "Field of view", unit: "°", min: 20, max: 140, step: 1 }
];

/**
 * Camera POV tab: the field as seen by a camera mounted on the robot while the auto plays. This tab's
 * controls move the camera (position + angle in robot coordinates). The 3D field underneath (robot,
 * game pieces, HIVEs) is a regular 3D Field controller, filled from the 3D Field tab on first open.
 */
export default class CameraPovController implements TabController {
  UUID = createUUID();

  private settings: CameraPovSettings = { ...DEFAULTS };
  private field: Field3dController;
  private inputs = new Map<string, { number: HTMLInputElement; range: HTMLInputElement }>();
  private aspectSelect: HTMLSelectElement;
  private presetSelect: HTMLSelectElement;
  private sourcesPanel: HTMLElement;
  private sourcesOpen = false;
  private fillAge = Infinity;

  constructor(root: HTMLElement) {
    root.classList.add("camerapov-controls");

    const toolbar = document.createElement("div");
    toolbar.className = "camerapov-toolbar";
    const title = document.createElement("span");
    title.className = "camerapov-title";
    title.textContent = "Camera mount (relative to the robot)";
    this.presetSelect = document.createElement("select");
    this.presetSelect.className = "camerapov-preset";
    this.presetSelect.title = "Start from a common camera position";
    const placeholder = new Option("Presets…", "");
    this.presetSelect.add(placeholder);
    PRESETS.forEach((preset, i) => this.presetSelect.add(new Option(preset.name, String(i))));
    this.presetSelect.addEventListener("change", () => {
      const preset = PRESETS[parseInt(this.presetSelect.value)];
      this.presetSelect.value = "";
      if (preset !== undefined) this.apply({ ...DEFAULTS, ...preset.settings });
    });
    this.aspectSelect = document.createElement("select");
    this.aspectSelect.className = "camerapov-aspect";
    this.aspectSelect.title = "Shape of the camera image";
    ASPECTS.forEach((aspect) => this.aspectSelect.add(new Option(aspect.label, aspect.key)));
    this.aspectSelect.addEventListener("change", () => (this.settings.aspect = this.aspectSelect.value));
    const reset = this.button("Reset", "Put the camera back to its starting spot", () => this.apply({ ...DEFAULTS }));
    const copy = this.button("Copy settings", "Copy the camera numbers (to paste into the robot code)", () =>
      this.copySettings()
    );
    const fill = this.button("Use 3D Field sources", "Copy the robot, field and game pieces from your 3D Field tab", () =>
      this.autoFill()
    );
    const sources = this.button("Sources ▸", "Show what this view draws (robot, game pieces, field)", () =>
      this.setSourcesOpen(!this.sourcesOpen)
    );
    sources.classList.add("camerapov-sources-button");
    toolbar.append(title, this.presetSelect, this.aspectSelect, reset, copy, fill, sources);

    const grid = document.createElement("div");
    grid.className = "camerapov-grid";
    FIELDS.forEach((def) => {
      const row = document.createElement("label");
      row.className = "camerapov-row";
      const label = document.createElement("span");
      label.textContent = def.label;
      const number = document.createElement("input");
      number.type = "number";
      number.step = String(def.step);
      const range = document.createElement("input");
      range.type = "range";
      range.min = String(def.min);
      range.max = String(def.max);
      range.step = String(def.step);
      const unit = document.createElement("span");
      unit.className = "camerapov-unit";
      unit.textContent = def.unit;
      const onInput = (source: HTMLInputElement) => {
        const value = parseFloat(source.value);
        if (!isFinite(value)) return;
        // Typed numbers may go past the slider's range (a camera 50 in away is fine)
        this.settings[def.key] = def.key === "fov" ? clampValue(value, 10, 170) : value;
        this.syncInputs(source);
      };
      number.addEventListener("input", () => onInput(number));
      range.addEventListener("input", () => onInput(range));
      row.append(label, range, number, unit);
      grid.appendChild(row);
      this.inputs.set(def.key, { number, range });
    });

    this.sourcesPanel = document.createElement("div");
    this.sourcesPanel.className = "camerapov-sources";
    const template = document.getElementById("controller3");
    const controls = (template?.cloneNode(true) ?? document.createElement("div")) as HTMLElement;
    controls.removeAttribute("id");
    this.sourcesPanel.appendChild(controls);
    this.field = new Field3dController(controls);

    root.append(toolbar, grid, this.sourcesPanel);
    this.setSourcesOpen(false);
    this.apply({ ...this.settings });
  }

  private button(text: string, title: string, onClick: () => void) {
    const button = document.createElement("button");
    button.className = "multifield-button";
    button.textContent = text;
    button.title = title;
    button.addEventListener("click", onClick);
    return button;
  }

  private setSourcesOpen(open: boolean) {
    this.sourcesOpen = open;
    this.sourcesPanel.hidden = !open;
    const button = this.sourcesPanel.parentElement?.querySelector(".camerapov-sources-button");
    if (button !== null && button !== undefined) button.textContent = open ? "Sources ▾" : "Sources ▸";
    if (open) window.tabs?.ensureControlsHeight(this.UUID, 470);
  }

  /** Writes `settings` into every input (except `skip`, the one being typed in). */
  private syncInputs(skip?: HTMLInputElement) {
    FIELDS.forEach((def) => {
      const pair = this.inputs.get(def.key)!;
      const value = this.settings[def.key];
      const text = String(Math.round(value * 100) / 100);
      if (pair.number !== skip) pair.number.value = text;
      if (pair.range !== skip) pair.range.value = String(value);
    });
    this.aspectSelect.value = this.settings.aspect;
  }

  private apply(settings: CameraPovSettings) {
    this.settings = { ...settings };
    this.syncInputs();
  }

  private copySettings() {
    const s = this.settings;
    const text =
      `position (in): x=${s.x}, y=${s.y}, z=${s.z}\n` +
      `rotation (deg): roll=${s.roll}, pitch=${s.pitch}, yaw=${s.yaw}\n` +
      `horizontal FOV: ${s.fov} deg, aspect ${s.aspect}`;
    navigator.clipboard?.writeText(text).catch(() => {});
  }

  /** Fills an empty view from the first 3D Field tab (so the robot and game pieces are already there). */
  private hasSources(): boolean {
    const sources = (this.field.saveState() as { sources?: unknown[] }).sources;
    return Array.isArray(sources) && sources.length > 0;
  }

  private autoFill() {
    const state = window.tabs?.saveState();
    const source = state?.tabs.find(
      (tab) =>
        tab.type === TabType.Field3d &&
        Array.isArray((tab.controller as { sources?: unknown[] } | null)?.sources) &&
        (tab.controller as { sources: unknown[] }).sources.length > 0
    );
    if (source !== undefined) this.field.restoreState(source.controller);
  }

  saveState(): unknown {
    return { settings: this.settings, field3d: this.field.saveState(), sourcesOpen: this.sourcesOpen };
  }

  restoreState(state: unknown): void {
    const saved = state as { settings?: Partial<CameraPovSettings>; field3d?: unknown; sourcesOpen?: boolean } | null;
    if (saved === null || typeof saved !== "object") return;
    if (saved.settings !== undefined) {
      const merged = { ...DEFAULTS, ...saved.settings };
      if (!ASPECTS.some((aspect) => aspect.key === merged.aspect)) merged.aspect = DEFAULTS.aspect;
      for (const def of FIELDS) if (typeof merged[def.key] !== "number" || !isFinite(merged[def.key])) merged[def.key] = DEFAULTS[def.key];
      this.apply(merged);
    }
    if (saved.field3d !== undefined && saved.field3d !== null) {
      this.field.restoreState(saved.field3d);
    }
    this.setSourcesOpen(saved.sourcesOpen === true);
  }

  refresh(): void {
    // Empty view: keep looking for a 3D Field tab with sources (the sim layout may add one after this tab opens)
    if (++this.fillAge >= 30) {
      this.fillAge = 0;
      if (!this.hasSources()) this.autoFill();
    }
    this.field.refresh();
  }

  newAssets(): void {
    this.field.newAssets();
  }

  getActiveFields(): string[] {
    return this.field.getActiveFields();
  }

  showTimeline(): boolean {
    return true;
  }

  getCommand(): CameraPovRendererCommand {
    const s = this.settings;
    const aspect = ASPECTS.find((a) => a.key === s.aspect)?.value ?? 4 / 3;
    const pov: Field3dRendererCommand_PovCamera = {
      position: [s.x * INCH, s.y * INCH, s.z * INCH],
      roll: s.roll,
      pitch: s.pitch,
      yaw: s.yaw,
      fov: s.fov,
      aspectRatio: aspect
    };
    // No scoreboard overlay: it would cover the camera image
    return { field: { ...this.field.getCommand(), povCamera: pov, liveScore: null } };
  }
}


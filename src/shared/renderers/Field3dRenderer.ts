// Copyright (c) 2021-2026 Littleton Robotics
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import type { LiveScore } from "../../hub/liveScore";
import { CoordinateSystem } from "../SolversScopeAssets";
import { AnnotatedPose3d, ModuleVelocity } from "../geometry";
import { MechanismState } from "../log/LogMechanismState";
import Field3dRendererImpl from "./Field3dRendererImpl";
import TabRenderer from "./TabRenderer";
import type { AllianceTag } from "./field3d/AllianceTags";

export default class Field3dRenderer implements TabRenderer {
  private CANVAS: HTMLCanvasElement;
  private CANVAS_CONTAINER: HTMLElement;
  private ALERT: HTMLElement;
  private SPINNER: HTMLElement;

  private implementation: Field3dRendererImpl | null = null;
  private lastMode: "cinematic" | "standard" | "low-power" | null = null;
  private lastUseAA = true;
  private stateRestoreCache: unknown | null = null;
  private scoreHud: HTMLElement | null = null;
  private scoreToggle: HTMLButtonElement | null = null;
  private scoreClose: HTMLButtonElement | null = null;
  private lastScoreHtml = "";
  /** Only one scoreboard exists at a time (Multi Field panes, extra tabs): the first renderer to draw it keeps it. */
  private static scoreOwner: { renderer: Field3dRenderer; lastSeen: number } | null = null;
  private static scoreCollapsed = false;

  constructor(root: HTMLElement) {
    this.CANVAS = root.getElementsByClassName("field-3d-canvas")[0] as HTMLCanvasElement;
    this.CANVAS_CONTAINER = root.getElementsByClassName("field-3d-canvas-container")[0] as HTMLElement;
    this.ALERT = root.getElementsByClassName("field-3d-alert")[0] as HTMLElement;
    this.SPINNER = root.getElementsByClassName("spinner-cubes-container")[0] as HTMLElement;
    this.updateImplementation();
  }

  saveState(): unknown {
    return this.implementation === null ? null : this.implementation.saveState();
  }

  restoreState(state: unknown): void {
    if (state !== null) {
      if (this.implementation === null) {
        this.stateRestoreCache = state;
      } else {
        this.implementation.restoreState(state);
      }
    }
  }

  /** Switches the selected camera. */
  set3DCamera(index: number) {
    this.implementation?.set3DCamera(index);
  }

  /** Moves the live orbit camera to a cinematic pose (log frame, +X forward). For comparing against offline renders. */
  lookThroughCinematicPose(
    position: [number, number, number],
    rotation: [number, number, number, number],
    fov: number
  ) {
    return this.implementation?.lookThroughCinematicPose(position, rotation, fov);
  }

  debugPrimaryRobot() {
    return this.implementation?.debugPrimaryRobot();
  }

  /** Updates the orbit FOV. */
  setFov(fov: number) {
    this.implementation?.setFov(fov);
  }

  private updateImplementation() {
    // Get current mode
    let mode: "cinematic" | "standard" | "low-power" | null = null;
    if (window.preferences) {
      if (window.isBattery && window.preferences.field3dModeBattery !== "") {
        mode = window.preferences.field3dModeBattery;
      } else {
        mode = window.preferences.field3dModeAc;
      }
    }

    let useAA = true;
    if (window.preferences) {
      useAA = window.preferences.field3dAntialiasing;
    }

    // Recreate visualizer if necessary
    if ((mode !== this.lastMode || useAA != this.lastUseAA) && mode !== null) {
      this.lastMode = mode;
      this.lastUseAA = useAA;
      let state: any = null;
      if (this.implementation !== null) {
        state = this.implementation.saveState();
        this.implementation.stop();
      }
      {
        let newCanvas = document.createElement("canvas");
        this.CANVAS.classList.forEach((className) => {
          newCanvas.classList.add(className);
        });
        newCanvas.id = this.CANVAS.id;
        this.CANVAS.replaceWith(newCanvas);
        this.CANVAS = newCanvas;
      }
      this.implementation = new Field3dRendererImpl(
        mode,
        useAA,
        this.CANVAS,
        this.CANVAS_CONTAINER,
        this.ALERT,
        this.SPINNER
      );
      if (this.stateRestoreCache !== null) {
        this.implementation.restoreState(this.stateRestoreCache);
        this.stateRestoreCache = null;
      } else if (state !== null) {
        this.implementation.restoreState(state);
      }
    }
  }

  getAspectRatio(): number | null {
    return this.implementation === null ? null : this.implementation.getAspectRatio();
  }

  render(command: Field3dRendererCommand): void {
    this.updateImplementation();
    this.implementation?.render(command);
    this.updateScoreHud(command.liveScore ?? null);
  }

  /** Click and drag the scoreboard to move it; it stays inside the field view and keeps its spot while the tab lives. */
  private makeScoreDraggable(hud: HTMLElement) {
    let drag: { dx: number; dy: number } | null = null;
    hud.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const box = hud.getBoundingClientRect();
      const parent = this.CANVAS_CONTAINER.getBoundingClientRect();
      // Switch from the centered default to explicit pixel coordinates
      hud.style.transform = "none";
      hud.style.left = box.left - parent.left + "px";
      hud.style.top = box.top - parent.top + "px";
      drag = { dx: event.clientX - box.left, dy: event.clientY - box.top };
      hud.setPointerCapture(event.pointerId);
      hud.classList.add("dragging");
      event.preventDefault();
      event.stopPropagation();
    });
    hud.addEventListener("pointermove", (event) => {
      if (drag === null) return;
      const parent = this.CANVAS_CONTAINER.getBoundingClientRect();
      const left = event.clientX - drag.dx - parent.left;
      const top = event.clientY - drag.dy - parent.top;
      hud.style.left = Math.max(0, Math.min(parent.width - hud.offsetWidth, left)) + "px";
      hud.style.top = Math.max(0, Math.min(parent.height - hud.offsetHeight, top)) + "px";
    });
    const end = () => {
      drag = null;
      hud.classList.remove("dragging");
    };
    hud.addEventListener("pointerup", end);
    hud.addEventListener("pointercancel", end);
    // Keep the canvas from also orbiting or zooming under the board
    for (const type of ["mousedown", "wheel", "contextmenu"]) {
      hud.addEventListener(type, (event) => event.stopPropagation());
    }
  }

  /** Live scoreboard laid out like the FTC match display: compact board at the top center, blue and red halves fill each side of it, scores and breakdown in the middle. */
  private updateScoreHud(score: LiveScore | null) {
    const owner = Field3dRenderer.scoreOwner;
    const now = performance.now();
    const otherHasIt = owner !== null && owner.renderer !== this && now - owner.lastSeen < 750;
    if (score === null || otherHasIt) {
      if (this.scoreHud !== null) this.scoreHud.hidden = true;
      if (this.scoreToggle !== null) this.scoreToggle.hidden = true;
      return;
    }
    Field3dRenderer.scoreOwner = { renderer: this, lastSeen: now };
    if (this.scoreHud === null || !this.CANVAS_CONTAINER.contains(this.scoreHud)) {
      this.scoreHud = document.createElement("div");
      this.scoreHud.className = "field-3d-score";
      this.CANVAS_CONTAINER.appendChild(this.scoreHud);
      this.scoreToggle = document.createElement("button");
      this.scoreToggle.className = "field-3d-score-toggle";
      this.scoreToggle.textContent = "Hide scoreboard";
      try {
        Field3dRenderer.scoreCollapsed = localStorage.getItem("solversScoreboardHidden") === "1";
      } catch {}
      this.scoreToggle.addEventListener("click", () => this.setScoreCollapsed(!Field3dRenderer.scoreCollapsed));
      // X in the top-left corner, shown on hover
      this.scoreClose = document.createElement("button");
      this.scoreClose.className = "field-3d-score-close";
      this.scoreClose.textContent = "✕";
      this.scoreClose.title = "Hide scoreboard";
      this.scoreClose.addEventListener("pointerdown", (event) => event.stopPropagation());
      this.scoreClose.addEventListener("click", () => this.setScoreCollapsed(true));
      this.CANVAS_CONTAINER.appendChild(this.scoreToggle);
      this.makeScoreDraggable(this.scoreHud);
      this.lastScoreHtml = "";
      // The FIRST and BIOBUZZ artwork is cut from the sign texture (not committed); drawn text is the fallback
      const hud = this.scoreHud;
      const art = new Image();
      art.onload = () => hud.classList.add("has-art");
      art.src = "textures/biobuzz-sign.webp";
    }
    this.scoreHud.hidden = false;
    this.scoreHud.classList.toggle("collapsed", Field3dRenderer.scoreCollapsed);
    if (this.scoreToggle !== null) {
      this.scoreToggle.hidden = false;
      this.scoreToggle.classList.toggle("needs-show", Field3dRenderer.scoreCollapsed);
      this.scoreToggle.textContent = Field3dRenderer.scoreCollapsed ? "Show scoreboard" : "Hide scoreboard";
    }

    const esc = (text: string) =>
      text.replace(
        /[&<>"']/g,
        (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string
      );
    // Our alliance carries the points; the other alliance is zeroed (one robot in the sim)
    const ours = {
      leavePark: (score.leave ? 3 : 0) + (score.park ? 5 : 0),
      hive: score.tipPoints,
      flower: 0,
      garden: 0,
      foul: 0,
      total: score.total
    };
    const zero = { leavePark: 0, hive: 0, flower: 0, garden: 0, foul: 0, total: 0 };
    const board = score.board;
    const red = board !== undefined ? board.red : score.alliance === "red" ? ours : zero;
    const blue = board !== undefined ? board.blue : score.alliance === "blue" ? ours : zero;
    const final = board !== undefined ? board.final : score.final;
    const seconds = Math.ceil(
      Math.max(0, board !== undefined ? board.clockSeconds : Math.min(30, 30 - score.elapsed)) - 1e-9
    );
    const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    const winner = final ? (red.total > blue.total ? "red" : blue.total > red.total ? "blue" : null) : null;
    const row = (label: string, key: keyof typeof ours, i: number) =>
      `<div class="row r${i % 2}"><span class="b">${Number(
        blue[key]
      )}</span><span class="lbl">${label}</span><span class="r">${Number(red[key])}</span></div>`;
    const team = (side: "blue" | "red") => {
      const total = Number(side === "red" ? red.total : blue.total);
      const mark = winner === side ? "↑" : "-";
      if (board !== undefined) {
        return `<div class="teams ${side}">${board.teams[side]
          .map(
            (name) =>
              `<div class="team"><span class="num">${esc(name)}</span><span class="pts">${total} ${mark}</span></div>`
          )
          .join("")}</div>`;
      }
      return score.alliance === side
        ? `<div class="teams ${side}"><div class="team"><span class="num">23511</span><span class="pts">${ours.total} ${mark}</span></div></div>`
        : `<div class="teams ${side}"></div>`;
    };
    const title = board !== undefined ? esc(board.title) : score.final ? "AUTO Complete" : "AUTO";
    const html =
      `<div class="half blue"></div><div class="half red"></div>` +
      `<div class="top"><div class="logo l"><span class="fallback">FIRST<sup>®</sup> TECH CHALLENGE</span><span class="art ftc"></span></div><div class="title">${title} · SolversScope Sim</div>` +
      `<div class="logo r"><span class="fallback"><span class="biobuzz">BIOBUZZ</span><span class="presented">PRESENTED BY <b>RTX</b></span></span><span class="art bb"></span></div></div>` +
      `<div class="blue big"><div class="name">Blue</div><div class="total">${Number(blue.total)}</div></div>` +
      `<div class="red big"><div class="name">Red</div><div class="total">${Number(red.total)}</div></div>` +
      (winner !== null
        ? `<div class="winner ${winner}${winner === "blue" ? " left" : ""}">WINNER 🏆</div>`
        : `<div class="winner empty"></div>`) +
      `<div class="table">` +
      row("LEAVE &amp; PARK", "leavePark", 0) +
      row("HIVE", "hive", 1) +
      row("FLOWER", "flower", 2) +
      row("GARDEN", "garden", 3) +
      row("FOUL", "foul", 4) +
      `</div>` +
      team("blue") +
      team("red") +
      `<div class="qr">Scan for detailed<br>results</div>` +
      `<div class="bottom"><div class="ftc"><span class="fallback">FIRST<br>TECH<br>CHALLENGE</span><span class="art ftc inv"></span></div><div class="clock">${clock}</div><div class="event">SolversScope · Seattle Solvers 23511</div></div>`;
    if (html !== this.lastScoreHtml) {
      this.scoreHud.innerHTML = html;
      this.lastScoreHtml = html;
      if (this.scoreClose !== null) this.scoreHud.appendChild(this.scoreClose);
    }
  }

  private setScoreCollapsed(collapsed: boolean) {
    Field3dRenderer.scoreCollapsed = collapsed;
    this.scoreHud?.classList.toggle("collapsed", collapsed);
    this.scoreToggle?.classList.toggle("needs-show", collapsed);
    if (this.scoreToggle !== null) this.scoreToggle.textContent = collapsed ? "Show scoreboard" : "Hide scoreboard";
    try {
      localStorage.setItem("solversScoreboardHidden", collapsed ? "1" : "0");
    } catch {}
  }
}

// Most poses are still in their original coordinate system
// Heatmap poses are already converted to a center-red coordinate system
export type Field3dRendererCommand = {
  field: string;
  isRedAlliance: boolean;
  coordinateSystem: CoordinateSystem;
  objects: Field3dRendererCommand_AnyObj[];
  cameraOverride: AnnotatedPose3d | null;
  autoDriverStation: number;
  allRobotModels: string[];
  /** Live BioBuzz match score at the playhead (null when the log is not a robot-code sim run). */
  liveScore?: LiveScore | null;
  /** Camera POV tab: a camera mounted on the primary robot (robot frame, +X forward, +Y left, +Z up). */
  povCamera?: Field3dRendererCommand_PovCamera | null;
  /** RED / BLUE tags floating over robots (Drive Competition matches). Log-frame positions. */
  tags?: AllianceTag[];
};

export type Field3dRendererCommand_PovCamera = {
  /** Meters in the robot frame. */
  position: [number, number, number];
  /** Degrees, applied in order roll (X), pitch (Y, positive looks down), yaw (Z, positive turns left). */
  roll: number;
  pitch: number;
  yaw: number;
  /** Horizontal field of view in degrees. */
  fov: number;
  /** Image width / height. */
  aspectRatio: number;
};

export type Field3dRendererCommand_AnyObj =
  | Field3dRendererCommand_RobotObj
  | Field3dRendererCommand_GhostObj
  | Field3dRendererCommand_GamePieceObj
  | Field3dRendererCommand_TrajectoryObj
  | Field3dRendererCommand_HeatmapObj
  | Field3dRendererCommand_AprilTagObj
  | Field3dRendererCommand_AprilTagBuiltInObj
  | Field3dRendererCommand_AxesObj
  | Field3dRendererCommand_ConeObj;

export type Field3dRendererCommand_GenericRobotObj = {
  model: string;
  poses: AnnotatedPose3d[];
  components: AnnotatedPose3d[];
  mechanisms: {
    xz: MechanismState | null;
    yz: MechanismState | null;
  };
  visionTargets: AnnotatedPose3d[];
  swerveModuleVelocities: {
    values: ModuleVelocity[];
    color: string;
  }[];
};

export type Field3dRendererCommand_RobotObj = Field3dRendererCommand_GenericRobotObj & {
  type: "robot";
};

export type Field3dRendererCommand_GhostObj = Field3dRendererCommand_GenericRobotObj & {
  type: "ghost";
  color: string;
};

export type Field3dRendererCommand_GamePieceObj = {
  type: "gamePiece";
  variant: string;
  poses: AnnotatedPose3d[];
  /** Log time (s) these poses are from; lets balls tell free flight from rolling. */
  time?: number | null;
  /** True when slot i of the list is always the same piece (a "...ById" log key). Used by cinematic replay. */
  stableIds?: boolean;
};

export type Field3dRendererCommand_TrajectoryObj = {
  type: "trajectory";
  color: string;
  size: string;
  poses: AnnotatedPose3d[];
};

export type Field3dRendererCommand_HeatmapObj = {
  type: "heatmap";
  poses: AnnotatedPose3d[];
};

export type Field3dRendererCommand_AprilTagVariant = {
  family: "36h11" | "16h5";
  inches: number;
};

export type Field3dRendererCommand_AprilTagObj = {
  type: "aprilTag";
  poses: AnnotatedPose3d[];
  variant: Field3dRendererCommand_AprilTagVariant;
};

export type Field3dRendererCommand_AprilTagBuiltInObj = Omit<Field3dRendererCommand_AprilTagObj, "type"> & {
  type: "aprilTagBuiltIn";
};

export type Field3dRendererCommand_AxesObj = {
  type: "axes";
  poses: AnnotatedPose3d[];
};

export type Field3dRendererCommand_ConeObj = {
  type: "cone";
  color: string;
  position: "center" | "back" | "front";
  poses: AnnotatedPose3d[];
};

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Drive Sim tab: the auto sim's 3D field with the driver station's readouts over it. Drawn for the main and pop-out windows. */

import { GamepadStatus, padIconSvg, padMessage } from "./DriveSimRenderer";
import Field3dRenderer, { Field3dRendererCommand } from "./Field3dRenderer";
import TabRenderer from "./TabRenderer";

export type RobotSimRendererCommand = {
  field3d: Field3dRendererCommand | null;
  pads: { user: 1 | 2; status: GamepadStatus }[];
  /** Covers the field: what has to happen before anything can run (null = nothing in the way). */
  gate: { title: string; detail: string } | null;
  opMode: { name: string; state: "init" | "running" | "stopped"; seconds: number } | null;
  chips: string[];
  warnings: string[];
  telemetry: string[];
};

const esc = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

const NO_PAD: GamepadStatus = {
  connected: false,
  name: "",
  standard: true,
  active: false,
  windowFocused: true,
  sticks: [0, 0, 0, 0],
  buttons: [],
  triggers: [0, 0]
};

export default class RobotSimRenderer implements TabRenderer {
  private stage: HTMLElement;
  private field3d: Field3dRenderer | null = null;
  private hud: HTMLElement;
  private telemetry: HTMLElement;
  private gate: HTMLElement;
  private last = ["", "", ""];
  private savedState: unknown = null;

  constructor(root: HTMLElement) {
    this.stage = root.getElementsByClassName("robotsim-stage")[0] as HTMLElement;
    const add = (className: string) => {
      const element = document.createElement("div");
      element.className = className;
      this.stage.appendChild(element);
      return element;
    };
    this.hud = add("drivesim-hud3d robotsim-hud");
    this.telemetry = add("robotsim-telemetry");
    this.telemetry.hidden = true;
    this.gate = add("robotsim-gate");
    this.gate.hidden = true;
  }

  saveState(): unknown {
    return this.field3d?.saveState() ?? this.savedState;
  }

  restoreState(state: unknown): void {
    if (state === null || state === undefined) return;
    if (this.field3d === null) this.savedState = state;
    else this.field3d.restoreState(state);
  }

  getAspectRatio(): number | null {
    return null;
  }

  private ensureField(): Field3dRenderer | null {
    if (this.field3d !== null) return this.field3d;
    const template = document.getElementById("renderer3");
    if (template === null) return null;
    const view = template.cloneNode(true) as HTMLElement;
    view.removeAttribute("id");
    view.hidden = false;
    view.className = "drivesim-3d";
    this.stage.insertBefore(view, this.stage.firstChild);
    this.field3d = new Field3dRenderer(view);
    if (this.savedState !== null) this.field3d.restoreState(this.savedState);
    return this.field3d;
  }

  render(command: RobotSimRendererCommand): void {
    if (command === null || command === undefined) return;
    if (command.field3d !== null) this.ensureField()?.render(command.field3d);
    const set = (i: number, element: HTMLElement, html: string) => {
      if (this.last[i] === html) return;
      this.last[i] = html;
      element.innerHTML = html;
    };
    const pads = command.pads.length > 0 ? command.pads : [{ user: 1 as const, status: NO_PAD }];
    const op = command.opMode;
    const clock = (s: number) =>
      Math.floor(s / 60) +
      ":" +
      Math.floor(s % 60)
        .toString()
        .padStart(2, "0");
    set(
      0,
      this.hud,
      '<div class="robotsim-pads">' +
        pads
          .map(
            ({ user, status }) =>
              '<div class="pad ' +
              (!status.connected ? "off" : status.active ? "live" : "ready") +
              '">' +
              padIconSvg(status) +
              "<span>" +
              (status.connected ? "<b>gamepad" + user + "</b> " : "") +
              esc(padMessage(status)) +
              "</span></div>"
          )
          .join("") +
        "</div>" +
        '<div class="row chips">' +
        (op === null
          ? "<span>No OpMode</span>"
          : '<span class="op ' +
            op.state +
            '">' +
            esc(op.name) +
            " · " +
            (op.state === "init" ? "INIT" : op.state === "running" ? "RUNNING " + clock(op.seconds) : "STOPPED") +
            "</span>") +
        "</div>" +
        '<div class="row stats">' +
        command.chips.map((c) => "<span>" + esc(c) + "</span>").join("") +
        "</div>" +
        command.warnings.map((w) => '<div class="row notice">' + esc(w) + "</div>").join("")
    );
    // The main window has it in the side panel already
    this.telemetry.hidden = command.telemetry.length === 0 || !this.stage.classList.contains("satellite");
    set(1, this.telemetry, "<b>Telemetry</b><pre>" + esc(command.telemetry.join("\n")) + "</pre>");
    this.gate.hidden = command.gate === null;
    if (command.gate !== null) {
      set(
        2,
        this.gate,
        "<div>" +
          padIconSvg(NO_PAD) +
          '<div class="title">' +
          esc(command.gate.title) +
          '</div><div class="detail">' +
          esc(command.gate.detail) +
          "</div></div>"
      );
    }
  }
}

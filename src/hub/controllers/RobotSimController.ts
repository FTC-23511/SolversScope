// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Drive Sim tab: your robot, driven by your own compiled TeleOp code. The robot project is built and its OpModes run unchanged
 * in a Java process (src/main/robotSim) whose Control Hub is emulated; its motors, servos and sensors are those set up on the
 * Hardware page, in physics (src/shared/physics/robotsim). Nothing about the robot's behavior is in here: a button does only
 * what the code maps it to. Needs a controller. The view is the auto sim's 3D field.
 */

import { BIOBUZZ, simToLogHeading, simToLogTranslation } from "../../shared/physics/GamePresets";
import { robotParts } from "../../shared/physics/RobotModelParts";
import type { FromSim, OpModeInfo, StartPose, ToSim } from "../../shared/physics/robotsim/messages";
import {
  Mechanism,
  RobotSetup,
  emptySetup,
  mergeSetup,
  readRobotConfig,
  writeRobotConfig
} from "../../shared/physics/robotsim/RobotSetup";
import type { RobotSimView } from "../../shared/physics/robotsim/RobotSim";
import { teamRobot } from "../../shared/physics/robotsim/TeamRobot";
import type { GamepadStatus } from "../../shared/renderers/DriveSimRenderer";
import { RobotSimRendererCommand } from "../../shared/renderers/RobotSimRenderer";
import type { Config3dRobot } from "../../shared/SolversScopeAssets";
import { createUUID } from "../../shared/util";
import { openCadPartPicker } from "../cadPartPicker";
import RobotHardwarePanel from "../robotHardware";
import { LayoutTab, chooseRobotModel, loadLayoutField, simFieldState } from "../simField";
import { isHiveModel } from "../simLayout";
import { claimLive, releaseLive, stopOtherSims } from "../simLive";
import DriveSimController from "./DriveSimController";
import Field3dController from "./Field3dController";
import TabController from "./TabController";

export const ROBOT_SIM_LOG_PREFIX = "/SolversSim/RobotSim";
const IN = 0.0254;
/** The robot you set up is kept here too, so closing the tab doesn't lose it. */
const SAVED_KEY = "solversscope.robotSimSetup";
const TEAM_CAD = "BioBuzz CAD";
const TEAM_PARTS = ["Turret", "Hood", "Intake", "Pollinator"];
const NEUTRAL: number[] = Array(23).fill(0);
const TELEOP_SECONDS = 120;

type StartChoice = "blue" | "red" | "custom";
type Config = {
  setup: RobotSetup;
  robotModel: string;
  startAt: StartChoice;
  start: StartPose;
  project: string;
  opMode: string;
  /** Which CAD the mechanisms' part links are for, and the links made for other CADs (by CAD name, then mechanism). */
  riggedFor: string;
  rigs: Record<string, Record<string, Mechanism["cad"]>>;
};

function newConfig(): Config {
  // The auto sim's robot, with the Drive Competition tab's settings
  const config: Config = {
    setup: teamRobot(),
    robotModel: "",
    startAt: "blue",
    start: { x: -1.2, y: -1.2, headingDeg: 0 },
    project: "",
    opMode: "",
    riggedFor: TEAM_CAD,
    rigs: {}
  };
  copyDriveSettings(config);
  return config;
}

function mergeConfig(saved: any): Config {
  const base = newConfig();
  if (typeof saved !== "object" || saved === null) return base;
  return {
    setup: saved.setup !== undefined ? mergeSetup(saved.setup) : base.setup,
    robotModel: typeof saved.robotModel === "string" ? saved.robotModel : base.robotModel,
    startAt: saved.startAt === "red" || saved.startAt === "custom" ? saved.startAt : "blue",
    start: { ...base.start, ...saved.start },
    project: typeof saved.project === "string" ? saved.project : "",
    opMode: typeof saved.opMode === "string" ? saved.opMode : "",
    riggedFor: typeof saved.riggedFor === "string" ? saved.riggedFor : TEAM_CAD,
    rigs: typeof saved.rigs === "object" && saved.rigs !== null ? saved.rigs : {}
  };
}

/** Frame size, wheel spots, battery and robot CAD from the Drive Competition tab (false = none has been opened). */
function copyDriveSettings(config: Config): boolean {
  const drive = DriveSimController.settings();
  if (drive === null) return false;
  const d = drive.drivetrain;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  const { body, battery, mechanisms } = config.setup;
  body.lengthIn = round(d.length / IN);
  body.widthIn = round(d.width / IN);
  body.aheadIn = round((d.frameOffset ?? 0) / IN);
  battery.volts = d.batteryVolts;
  for (const m of mechanisms) {
    if (m.kind !== "wheel") continue;
    for (const w of m.wheels) {
      if (w.x !== 0) w.x = round((Math.sign(w.x) * d.wheelBase) / 2 / IN);
      if (w.y !== 0) w.y = round((Math.sign(w.y) * d.trackWidth) / 2 / IN);
    }
  }
  config.robotModel = drive.robotModel;
  if (drive.startMode === "custom") {
    config.startAt = "custom";
    config.start = { ...drive.start };
  }
  return true;
}

function loadSaved(): Config {
  try {
    const text = window.localStorage.getItem(SAVED_KEY);
    return text === null ? newConfig() : mergeConfig(JSON.parse(text));
  } catch {
    return newConfig();
  }
}

export default class RobotSimController implements TabController {
  UUID = createUUID();
  /** The tab whose robot the simulator process is running (one per window). */
  private static active: RobotSimController | null = null;

  private config = loadSaved();
  private root: HTMLElement;
  private stage: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private hardware: RobotHardwarePanel;
  private field3d: Field3dController;
  private layout: LayoutTab | null | undefined = undefined;
  private notice: string | null = null;
  private page: "drive" | "hardware" | "log" = "drive";

  private status: Extract<FromSim, { t: "status" }> = { t: "status", s: "off", text: "Robot code not loaded" };
  private projectName = "";
  private configs: { name: string; path: string }[] = [];
  private ops: OpModeInfo[] = [];
  /** The hardware the loaded code was given (the code finds its devices when it loads). */
  private loadedHardware = "";
  private opState: { name: string; state: "init" | "running" | "stopped"; error?: string } | null = null;
  private runStart: number | null = null;
  private telemetry: string[] = [];
  private logLines: { text: string; bad: boolean }[] = [];
  private logDirty = false;
  private view: RobotSimView | null = null;

  /** Which gamepad (1 or 2) each controller is, by its browser index. */
  private users = new Map<number, 1 | 2>();
  private pads: { user: 1 | 2; status: GamepadStatus; moved: number }[] = [];
  private lastPad = "";
  private lastPadMs = 0;

  private running = false;
  private live = false;
  private starting = false;
  private lastCommandMs = 0;
  private liveBlocked = false;
  /** The sim's clock starts over with each new robot; the log's must not. */
  private clock = 0;
  private lastViewT = 0;
  private recordStart = 0;
  private lastSidebar = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.stage = root.getElementsByClassName("robotsim-stage")[0] as HTMLElement;
    this.buildSide(root.getElementsByClassName("robotsim-side")[0] as HTMLElement);
    this.hardware = new RobotHardwarePanel(this.el.hardwareForm, {
      setup: () => this.config.setup,
      changed: () => this.edited(),
      jog: (device, value) => this.post({ t: "jog", device, value }),
      parts: () => this.partNames(),
      editParts: () => this.editParts()
    });
    this.hardware.build();

    // The auto sim's own 3D Field controller, kept out of sight: its sources are what the view draws
    const holder = document.createElement("div");
    holder.hidden = true;
    const controls = (document.getElementById("controller3")?.cloneNode(true) ??
      document.createElement("div")) as HTMLElement;
    controls.removeAttribute("id");
    holder.appendChild(controls);
    root.appendChild(holder);
    this.field3d = new Field3dController(controls);
    loadLayoutField().then((layout) => {
      this.layout = layout;
      this.newAssets();
    });

    // Space and the arrows mean nothing here: keep the app's playback shortcuts from moving the clock
    this.stage.addEventListener("keydown", (event) => event.stopPropagation());
    const poll = setInterval(() => {
      if (Date.now() - this.lastCommandMs > 60000 && !this.root.isConnected) {
        clearInterval(poll);
        this.suspend();
        return;
      }
      this.tick();
    }, 10);
  }

  // -------------------------------------------------------------------------------------------- Simulator process

  static receive(message: FromSim) {
    RobotSimController.active?.onSim(message);
  }

  static receiveSetup(saved: unknown) {
    RobotSimController.active?.useSetup(mergeSetup(saved));
  }

  static receiveCad(name: string) {
    const tab = RobotSimController.active;
    if (tab === null) return;
    tab.config.robotModel = name;
    tab.save();
    tab.newAssets();
  }

  private post(message: ToSim | ({ t: string } & Record<string, unknown>)) {
    if (RobotSimController.active === this) window.sendMainMessage("robot-sim", message);
  }

  /** Makes this tab the one the simulator process works for. */
  private takeOver() {
    if (RobotSimController.active === this) return;
    RobotSimController.active?.suspend();
    RobotSimController.active = this;
    this.post({ t: "unload" });
    this.ops = [];
    this.sendSetup();
    if (this.config.project !== "") this.post({ t: "project", folder: this.config.project });
    else this.post({ t: "defaultProject" });
    this.refreshSide();
  }

  private onSim(m: FromSim) {
    switch (m.t) {
      case "view":
        this.onView(m.v);
        return;
      case "project":
        this.projectName = m.name;
        this.configs = m.configs;
        this.config.project = m.folder;
        this.save();
        break;
      case "config": {
        const read = readRobotConfig(m.xml, this.config.setup);
        if (read.devices.length === 0) {
          this.addLog("No devices found in " + m.name + ".xml", true);
          break;
        }
        this.useSetup({ ...this.config.setup, ...read });
        this.addLog("Read " + read.devices.length + " devices from " + m.name + ".xml", false);
        break;
      }
      case "status":
        this.status = m;
        if (m.s === "building" || m.s === "error" || m.s === "off") this.ops = [];
        if (m.s === "error") {
          this.opState = null;
          this.addLog(m.text + (m.detail ? "\n" + m.detail : ""), true);
        }
        break;
      case "ready":
        this.ops = m.ops;
        // The process starts its clock when code loads: hold it if this tab can't run yet
        this.post({ t: "run", on: this.running });
        break;
      case "state":
        if (this.opState?.state !== "running" && m.s === "running") this.runStart = this.clock;
        if (m.s === "init") {
          this.telemetry = [];
          this.runStart = null;
        }
        if (m.name !== "" || this.opState !== null) {
          this.opState = { name: m.name || this.opState?.name || "", state: m.s, error: m.err };
        }
        if (m.err) this.addLog(m.err + (m.stack ? "\n" + m.stack : ""), true);
        break;
      case "tel":
        this.telemetry = m.lines;
        if (this.live) window.log.putString(ROBOT_SIM_LOG_PREFIX + "/Telemetry", this.time(), m.lines.join("\n"));
        this.el.telemetry.textContent = m.lines.join("\n");
        return;
      case "log":
        this.addLog((m.tag === "" ? "" : m.tag + ": ") + m.s, m.lv >= 6);
        return;
    }
    this.refreshSide();
  }

  private addLog(text: string, bad: boolean) {
    this.logLines.push({ text, bad });
    if (this.logLines.length > 400) this.logLines.splice(0, this.logLines.length - 400);
    this.logDirty = true;
  }

  private startPose(): StartPose {
    return this.config.startAt === "custom" ? this.config.start : BIOBUZZ.starts[this.config.startAt];
  }

  private sendSetup() {
    this.post({ t: "setup", setup: this.config.setup, start: this.startPose() });
  }

  private hardwareKey(): string {
    const { sensors, hubs } = this.config.setup;
    const imus = sensors.filter((s) => s.kind === "imu").map((s) => [s.device, s.logo, s.usb]);
    return writeRobotConfig(this.config.setup) + JSON.stringify([hubs, imus]);
  }

  private useSetup(setup: RobotSetup) {
    this.config.setup = setup;
    this.hardware.build();
    this.edited();
  }

  /** The robot changed: save it, and send it once typing pauses. */
  private edited() {
    if (this.saveTimer !== null) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
      this.sendSetup();
      this.refreshSide();
    }, 300);
  }

  private save() {
    try {
      window.localStorage.setItem(SAVED_KEY, JSON.stringify(this.config));
    } catch {
      // storage unavailable: the tab's own saved state still has it
    }
  }

  // -------------------------------------------------------------------------------------------- Controllers

  private tick() {
    const visible = Date.now() - this.lastCommandMs < 2500 && this.root.isConnected;
    if (!visible) {
      if (this.running || this.live) this.suspend();
      return;
    }
    this.readPads();
    const canRun = this.pads.length > 0 && RobotSimController.active === this;
    if (canRun !== this.running) {
      if (!canRun) this.stopOpMode();
      this.running = canRun;
      this.post({ t: "run", on: canRun });
      this.refreshSide();
    }
  }

  private readPads() {
    let found: Gamepad[] = [];
    try {
      found = Array.from(navigator.getGamepads?.() ?? []).filter((g): g is Gamepad => g !== null && g.connected);
    } catch {
      found = [];
    }
    for (const index of [...this.users.keys()]) if (!found.some((g) => g.index === index)) this.users.delete(index);
    const focused = document.hasFocus();
    const states: Record<1 | 2, number[]> = { 1: NEUTRAL, 2: NEUTRAL };
    const pads: typeof this.pads = [];
    for (const g of found) {
      const taken = [...this.users.values()];
      if (!this.users.has(g.index)) {
        if (taken.length >= 2) continue;
        this.users.set(g.index, taken.includes(1) ? 2 : 1);
      }
      const value = (i: number) => g.buttons[i]?.value ?? 0;
      const pressed = (i: number) => Number(g.buttons[i]?.pressed ?? false);
      // Start + A / Start + B choose gamepad1 / gamepad2, as on the Driver Station
      if (pressed(9) && (pressed(0) || pressed(1))) {
        const want = pressed(0) ? 1 : 2;
        const other = [...this.users].find(([index, user]) => index !== g.index && user === want);
        if (other !== undefined) this.users.set(other[0], want === 1 ? 2 : 1);
        this.users.set(g.index, want);
      }
      const user = this.users.get(g.index)!;
      const axis = (i: number) => g.axes[i] ?? 0;
      const sony = Number(/054c|dualshock|dualsense|playstation|wireless controller/i.test(g.id));
      // Browser button numbers, in the order Runner.gamepad reads (see messages.ts)
      const buttons = [0, 1, 2, 3, 4, 5].map(pressed);
      const rest = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map(pressed);
      if (focused) states[user] = [axis(0), axis(1), axis(2), axis(3), ...buttons, value(6), value(7), ...rest, sony];
      const moved = g.axes.some((a) => Math.abs(a) > 0.15) || g.buttons.some((b) => b.pressed || b.value > 0.1);
      const before = this.pads.find((p) => p.user === user)?.moved ?? 0;
      const last = moved ? Date.now() : before;
      pads.push({
        user,
        moved: last,
        status: {
          connected: true,
          name: g.id,
          standard: g.mapping === "standard",
          active: focused && Date.now() - last < 700,
          windowFocused: focused,
          sticks: [axis(0), axis(1), axis(2), axis(3)],
          buttons: g.buttons.map((b) => b.pressed),
          triggers: [value(6), value(7)]
        }
      });
    }
    this.pads = pads.sort((a, b) => a.user - b.user);
    const key = JSON.stringify([states[1], states[2]]);
    const now = Date.now();
    if (key !== this.lastPad || now - this.lastPadMs > 40) {
      this.lastPad = key;
      this.lastPadMs = now;
      if (this.ops.length > 0) this.post({ t: "pad", a: states[1], b: states[2] });
    }
  }

  private opActive(): boolean {
    return this.opState !== null && this.opState.state !== "stopped";
  }

  private stopOpMode() {
    if (!this.opActive()) return;
    this.post({ t: "pad", a: NEUTRAL, b: NEUTRAL });
    this.post({ t: "stop" });
  }

  // -------------------------------------------------------------------------------------------- Live view and log

  private time(): number {
    return Math.max(0, this.clock - this.recordStart);
  }

  /** The tab was hidden or closed: stop the OpMode and the clock. */
  private suspend() {
    this.stopOpMode();
    if (this.running) this.post({ t: "run", on: false });
    this.running = false;
    this.stop3d();
  }

  private start3d() {
    if (this.live || this.starting) return;
    this.starting = true;
    setTimeout(() => {
      this.starting = false;
      if (this.live) return;
      stopOtherSims(this);
      // A real robot is connected: never take the timeline from it
      this.liveBlocked = window.selection.getCurrentLiveTime() !== null;
      if (this.liveBlocked) return;
      window.log.deleteFieldsWithPrefix(ROBOT_SIM_LOG_PREFIX);
      this.recordStart = this.clock;
      this.live = true;
      claimLive(this);
      window.selection.setLiveConnected(() => this.time());
      if (this.view !== null) this.record(this.view);
    }, 0);
  }

  stop3d() {
    if (!this.live) return;
    this.live = false;
    releaseLive(this);
    window.selection.setLiveDisconnected();
  }

  private onView(v: RobotSimView) {
    this.clock += v.t >= this.lastViewT ? v.t - this.lastViewT : 0.015;
    this.lastViewT = v.t;
    this.view = v;
    if (this.live) this.record(v);
  }

  private model(): Config3dRobot | undefined {
    const name = chooseRobotModel(this.config.robotModel, this.layout ?? null);
    return window.assets?.robots.find((r) => r.name === name);
  }

  private partNames(): string[] {
    const robot = this.model();
    if (robot === undefined) return [];
    if (robot.split !== undefined) return robot.split.names;
    return robot.components.map((_, i) => (robot.name === TEAM_CAD ? TEAM_PARTS[i] : undefined) ?? "Part " + (i + 1));
  }

  private record(v: RobotSimView) {
    const t = this.time();
    const log = window.log;
    const P = ROBOT_SIM_LOG_PREFIX;
    const F = P + "/Field/";
    log.putPose(P + "/Pose", t, {
      translation: simToLogTranslation([v.pose[0], v.pose[1]]),
      rotation: simToLogHeading(v.pose[2])
    });

    const robot = this.model();
    const rest = robotParts(0);
    robot?.components.forEach((component, i) => {
      const part = v.parts.find((p) => p.part === i);
      const mechanism = this.config.setup.mechanisms.find((m) => m.cad.part === i);
      let at: [number, number, number];
      let q: [number, number, number, number] = [1, 0, 0, 0];
      if (part === undefined || mechanism === undefined) {
        // Nothing turns it: where the CAD has it
        at =
          robot.split !== undefined
            ? [0, 0, 0]
            : (component.zeroedPosition.map((z, k) => robot.position[k] - z) as typeof at);
        if (robot.name === TEAM_CAD && rest[i] !== undefined) {
          at = rest[i].translation;
          q = rest[i].quaternion;
        }
      } else {
        at = [...part.translation];
        q = [...part.quaternion];
        if (robot.split !== undefined) {
          // Split parts keep the CAD's own origin, so turn them about their pivot
          const [w, x, y, z] = q;
          const [a, b, c] = mechanism.cad.pivot.map((p) => p * IN);
          const tx = 2 * (y * c - z * b);
          const ty = 2 * (z * a - x * c);
          const tz = 2 * (x * b - y * a);
          at[0] -= a + w * tx + y * tz - z * ty;
          at[1] -= b + w * ty + z * tx - x * tz;
          at[2] -= c + w * tz + x * ty - y * tx;
        }
      }
      log.putPose3d(P + "/Components/" + i, t, at, q);
    });

    const points = (list: [number, number, number][]) =>
      list.map((p) => simToLogTranslation(p) as [number, number, number]);
    log.putTranslation3dArray(F + "Pollen", t, points(v.pollen));
    log.putTranslation3dArray(F + "HeldPollen", t, points(v.held));
    log.putTranslation3dArray(F + "NectarRed", t, points(v.nectarRed));
    log.putTranslation3dArray(F + "NectarBlue", t, points(v.nectarBlue));
    log.putTranslation3dArray(F + "LastShot", t, points(v.lastShot));
    v.hives.forEach((h, i) => log.putPose3d(F + (i === 0 ? "HiveRed" : "HiveBlue"), t, h.translation, h.quaternion));

    log.putNumber(P + "/Velocity/Forward", t, v.speed[0]);
    log.putNumber(P + "/Velocity/Left", t, v.speed[1]);
    log.putNumber(P + "/Velocity/TurnRateDegPerSec", t, v.speed[2]);
    log.putNumber(P + "/BatteryVolts", t, v.volts);
    log.putNumber(P + "/BatteryAmps", t, v.amps);
    log.putBoolean(P + "/WheelsSlipping", t, v.slipping);
    log.putNumber(P + "/Balls/Held", t, v.held.length);
    log.putNumber(P + "/Balls/Fired", t, v.fired);
    log.putNumber(P + "/Balls/Scored", t, v.scored);
    log.putNumber(P + "/Balls/ExitSpeed", t, v.exitSpeed);
    for (const m of this.config.setup.mechanisms) {
      const at = v.mech[m.id];
      if (at === undefined) continue;
      log.putNumber(P + "/Mechanisms/" + m.name.replace(/\//g, "-") + "/Position", t, at[0]);
      log.putNumber(P + "/Mechanisms/" + m.name.replace(/\//g, "-") + "/Speed", t, at[1]);
    }
    for (const [name, [power, amps, rpm]] of Object.entries(v.motors)) {
      log.putNumber(P + "/Motors/" + name + "/Power", t, power);
      log.putNumber(P + "/Motors/" + name + "/Amps", t, amps);
      log.putNumber(P + "/Motors/" + name + "/RPM", t, rpm);
    }
    for (const [name, pulse] of Object.entries(v.servos)) log.putNumber(P + "/Servos/" + name + "/PulseUs", t, pulse);
    if (Date.now() - this.lastSidebar > 2000) {
      this.lastSidebar = Date.now();
      window.sidebar.refresh();
    }
  }

  // -------------------------------------------------------------------------------------------- Side panel

  private buildSide(side: HTMLElement) {
    side.innerHTML =
      '<div class="robotsim-pages" role="tablist">' +
      '<button type="button" data-page="drive">Drive</button><button type="button" data-page="hardware">Hardware</button>' +
      '<button type="button" data-page="log">Log</button></div>' +
      '<div data-body="drive">' +
      "<h4>Robot code</h4>" +
      '<div data-el="project" class="robotsim-project"></div>' +
      '<div class="robotsim-buttons"><button type="button" data-el="pick">Choose project…</button>' +
      '<button type="button" data-el="build" class="primary" title="Build your code and load it (press it again after you change your code)">Build</button></div>' +
      '<div data-el="status" class="shotlab-status"></div><pre data-el="detail" class="robotsim-detail" hidden></pre>' +
      "<h4>Driver Station</h4>" +
      '<select data-el="ops" class="robotsim-add" title="OpModes in your code"></select>' +
      '<div class="robotsim-ds"><button type="button" data-el="init">INIT</button><button type="button" data-el="start">▶ START</button>' +
      '<button type="button" data-el="stop">■ STOP</button></div>' +
      '<div data-el="why" class="shotlab-note"></div>' +
      '<pre data-el="telemetry" class="robotsim-detail telemetry" title="Your code\'s telemetry"></pre>' +
      "<h4>Field</h4>" +
      '<div class="robotsim-buttons"><button type="button" data-el="match" title="Restock the field, reload the robot and put it on its start spot">New match</button>' +
      '<button type="button" data-el="place" title="Put the robot back on its start spot (its code isn\'t told, like picking up the real one)">Put robot back</button></div>' +
      '<label class="shotlab-row select"><span>Start spot</span><select data-el="startAt"><option value="blue">Blue alliance</option>' +
      '<option value="red">Red alliance</option><option value="custom">Custom</option></select></label>' +
      '<div data-el="custom"></div>' +
      '<label class="shotlab-row select"><span>Robot CAD</span><select data-el="cad"></select></label>' +
      '<div class="robotsim-buttons"><button type="button" data-el="importCad">Import robot CAD…</button></div>' +
      '<div class="shotlab-note">Two controllers: press Start + A for gamepad1, Start + B for gamepad2.</div>' +
      "</div>" +
      '<div data-body="hardware" hidden>' +
      '<div data-el="locked" class="shotlab-status warn" hidden>Stop the OpMode to change the hardware.</div>' +
      '<fieldset data-el="fieldset"><label class="shotlab-row select"><span>Start from</span><select data-el="from"></select></label>' +
      '<div data-el="copied" class="shotlab-note" hidden></div>' +
      '<div class="robotsim-buttons"><button type="button" data-el="saveXml" title="The configuration file, for your Control Hub or project">Save configuration…</button>' +
      '<button type="button" data-el="saveSetup" title="This whole page, to share with your team">Save setup…</button></div>' +
      '<div data-el="hardwareForm"></div></fieldset>' +
      "</div>" +
      '<div data-body="log" hidden><div class="shotlab-note">Messages and errors from your code.</div><pre data-el="log" class="robotsim-log"></pre></div>';
    side.querySelectorAll<HTMLElement>("[data-el]").forEach((e) => (this.el[e.dataset.el!] = e));
    side.querySelectorAll<HTMLElement>("[data-page]").forEach((b) =>
      b.addEventListener("click", () => {
        this.page = b.dataset.page as typeof this.page;
        this.refreshSide();
      })
    );
    const click = (name: string, action: () => void) => this.el[name].addEventListener("click", action);
    click("pick", () => this.post({ t: "pickProject" }));
    click("build", () => {
      this.stopOpMode();
      this.loadedHardware = this.hardwareKey();
      this.sendSetup();
      this.post({ t: "build" });
    });
    click("init", () => {
      const op = this.ops.find((o) => o.cls === this.config.opMode);
      if (op !== undefined) this.post({ t: "init", cls: op.cls, name: op.name });
      this.stage.focus();
    });
    click("start", () => {
      this.post({ t: "start" });
      this.stage.focus();
    });
    click("stop", () => this.stopOpMode());
    click("match", () => {
      this.post({ t: "newMatch" });
      this.post({ t: "place", start: this.startPose() });
    });
    click("place", () => this.post({ t: "place", start: this.startPose() }));
    click("importCad", () => window.sendMainMessage("import-robot-cad", {}));
    click("saveXml", () =>
      this.post({ t: "saveFile", name: "robot.xml", text: writeRobotConfig(this.config.setup), kind: "xml" })
    );
    click("saveSetup", () =>
      this.post({
        t: "saveFile",
        name: "robot-setup.json",
        text: JSON.stringify(this.config.setup, null, 2),
        kind: "json"
      })
    );
    const pick = (name: string, action: (value: string) => void) =>
      this.el[name].addEventListener("change", () => {
        action((this.el[name] as HTMLSelectElement).value);
        this.save();
        this.refreshSide();
      });
    pick("ops", (value) => (this.config.opMode = value));
    pick("startAt", (value) => {
      this.config.startAt = value as StartChoice;
      this.post({ t: "place", start: this.startPose() });
    });
    pick("cad", (value) => {
      this.config.robotModel = value;
      this.newAssets();
    });
    pick("from", (value) => this.startFrom(value));
    for (const [key, label, unit] of [
      ["x", "X", "m"],
      ["y", "Y", "m"],
      ["headingDeg", "Heading", "deg"]
    ] as const) {
      const row = document.createElement("label");
      row.className = "shotlab-row";
      const input = document.createElement("input");
      input.type = "number";
      input.step = "any";
      input.dataset.key = key;
      input.addEventListener("change", () => {
        const value = Number(input.value);
        if (input.value.trim() !== "" && isFinite(value)) this.config.start[key] = value;
        this.post({ t: "place", start: this.startPose() });
        this.save();
        this.refreshSide();
      });
      const name = document.createElement("span");
      name.textContent = label;
      const u = document.createElement("span");
      u.className = "unit";
      u.textContent = unit;
      row.append(name, input, u);
      this.el.custom.appendChild(row);
    }
  }

  /** The Hardware page's "Start from" list: where to copy the robot's settings from. */
  private startFrom(value: string) {
    (this.el.from as HTMLSelectElement).value = "";
    if (value === "team") {
      this.config.riggedFor = TEAM_CAD;
      this.useSetup(teamRobot());
      this.newAssets(); // links its parts to the CAD in use
    } else if (value === "empty") this.useSetup(emptySetup());
    else if (value === "drive") {
      const copied = copyDriveSettings(this.config);
      this.el.copied.textContent = copied ? "Copied." : "Open the Drive Competition tab once, then copy from it.";
      this.el.copied.hidden = false;
      setTimeout(() => (this.el.copied.hidden = true), 6000);
      if (!copied) return;
      this.newAssets();
      this.useSetup(this.config.setup);
    } else if (value === "xml") this.post({ t: "pickConfig" });
    else if (value === "setup") this.post({ t: "openSetup" });
    else if (value !== "") this.post({ t: "readConfig", path: value });
  }

  /** Remembers the mechanisms' part links for the CAD they were made for. */
  private stashRig() {
    this.config.rigs[this.config.riggedFor] = Object.fromEntries(
      this.config.setup.mechanisms.map((m) => [
        m.id,
        { ...m.cad, pivot: [...m.cad.pivot] as Mechanism["cad"]["pivot"] }
      ])
    );
  }

  /** Another CAD was chosen: its own part links, or none. Part numbers mean nothing in a different CAD. */
  private relink() {
    const name = this.model()?.name;
    if (name === undefined || name === this.config.riggedFor) return;
    this.stashRig();
    const rig = this.config.rigs[name];
    for (const m of this.config.setup.mechanisms) {
      if (rig?.[m.id] !== undefined) m.cad = { ...rig[m.id], pivot: [...rig[m.id].pivot] };
      else m.cad.part = -1;
    }
    this.config.riggedFor = name;
    this.edited();
  }

  private editParts() {
    const robot = this.model();
    if (robot === undefined) return;
    if (robot.split === undefined && robot.components.length > 0) {
      // Its files are already one model per part: cutting model.glb again would throw those away
      window.sendMainMessage("alert", {
        title: "Moving parts",
        content:
          robot.name +
          " already has its moving parts: " +
          this.partNames().join(", ") +
          '. Connect them under each part\'s "In the CAD".'
      });
      return;
    }
    const original = window.assets?.robots.find((r) => r.name === robot.split?.from);
    const start =
      original === undefined ? [] : robot.split!.names.map((name, i) => ({ name, nodes: robot.split!.nodes[i] }));
    const source = original ?? robot;
    openCadPartPicker(source, start, (parts, middles) => {
      // Mechanisms keep their part by name; a part of the same name as a mechanism is connected to it
      const old = this.partNames();
      if (original === undefined) this.stashRig();
      const setup = this.config.setup;
      for (const m of setup.mechanisms) {
        const before = old[m.cad.part];
        const k = parts.findIndex((p) => p.name === before || p.name.toLowerCase() === m.name.toLowerCase());
        const same = original !== undefined && before !== undefined && parts[k]?.name === before;
        m.cad.part = k;
        if (k >= 0 && !same) m.cad.pivot = [...middles[k]];
      }
      // These links are for the new CAD, which comes back in receiveCad
      this.config.riggedFor = source.name + " (moving parts)";
      this.post({ t: "splitCad", robot: source.name, path: source.path, parts });
      this.useSetup(setup);
    });
  }

  private fillSelect(name: string, groups: [label: string, options: [string, string][]][], value: string) {
    const select = this.el[name] as HTMLSelectElement;
    const key = JSON.stringify(groups);
    if (select.dataset.key !== key) {
      select.dataset.key = key;
      select.replaceChildren();
      for (const [label, options] of groups) {
        let parent: HTMLElement = select;
        if (label !== "" && options.length > 0) {
          parent = document.createElement("optgroup");
          (parent as HTMLOptGroupElement).label = label;
          select.appendChild(parent);
        }
        for (const [v, text] of options) parent.appendChild(new Option(text, v));
      }
    }
    select.value = value;
  }

  /** Why INIT can't be pressed right now (null = it can). */
  private blocked(): string | null {
    if (this.pads.length === 0) return "Plug in a controller to drive.";
    if (this.status.s === "building" || this.status.s === "starting") return "Loading your code…";
    if (this.ops.length === 0) return "Choose your robot project and press Build.";
    if (this.loadedHardware !== this.hardwareKey())
      return "The ports changed. Press Build so your code sees the new configuration.";
    if (this.config.opMode === "") return "Choose an OpMode.";
    return null;
  }

  private refreshSide() {
    const side = this.el;
    this.root
      .querySelectorAll<HTMLElement>("[data-page]")
      .forEach((b) => b.classList.toggle("active", b.dataset.page === this.page));
    this.root.querySelectorAll<HTMLElement>("[data-body]").forEach((b) => (b.hidden = b.dataset.body !== this.page));
    side.project.textContent = this.projectName === "" ? "No project chosen" : this.projectName;
    side.project.title = this.config.project;
    side.status.textContent = this.status.text;
    side.status.className =
      "shotlab-status " +
      ({ ready: "ok", error: "warn", building: "busy", starting: "busy", off: "" } as const)[this.status.s];
    const detail = this.opState?.error ?? this.status.detail ?? "";
    side.detail.textContent = detail;
    side.detail.hidden = detail === "";

    if (this.ops.length > 0 && !this.ops.some((o) => o.cls === this.config.opMode)) this.config.opMode = "";
    const list = (auto: boolean) =>
      this.ops
        .filter((o) => o.auto === auto)
        .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name))
        .map((o) => [o.cls, o.name] as [string, string]);
    this.fillSelect(
      "ops",
      [
        ["", [["", "Choose an OpMode…"]]],
        ["TeleOp", list(false)],
        ["Autonomous", list(true)]
      ],
      this.config.opMode
    );
    const active = this.opActive();
    const why = this.blocked();
    const set = (name: string, on: boolean) => ((side[name] as HTMLButtonElement).disabled = !on);
    set("init", why === null && !active);
    set("start", this.opState?.state === "init" && this.running);
    set("stop", active);
    set("build", this.projectName !== "" && this.status.s !== "building");
    (side.ops as HTMLSelectElement).disabled = active;
    side.why.textContent = active ? "" : why ?? "";
    side.why.hidden = side.why.textContent === "";
    (side.fieldset as HTMLFieldSetElement).disabled = active;
    side.locked.hidden = !active;

    this.fillSelect(
      "from",
      [
        ["", [["", "Copy settings…"]]],
        [
          "Transfer",
          [
            ["team", "The auto sim's robot"],
            ["drive", "The Drive Competition tab"]
          ]
        ],
        ["Configurations in your project", this.configs.map((c) => [c.path, c.name] as [string, string])],
        [
          "Files",
          [
            ["xml", "A configuration file (.xml)…"],
            ["setup", "A saved setup (.json)…"]
          ]
        ],
        ["Blank", [["empty", "An empty robot"]]]
      ],
      ""
    );
    (side.startAt as HTMLSelectElement).value = this.config.startAt;
    side.custom.hidden = this.config.startAt !== "custom";
    side.custom.querySelectorAll("input").forEach((input) => {
      if (document.activeElement !== input)
        input.value = String(this.config.start[input.dataset.key as keyof StartPose]);
    });
    const robots = (window.assets?.robots ?? [])
      .filter((r) => !isHiveModel(r.name))
      .sort((a, b) => Number(b.isFTC) - Number(a.isFTC));
    this.fillSelect("cad", [["", robots.map((r) => [r.name, r.name] as [string, string])]], this.model()?.name ?? "");
  }

  private lastSideMs = 0;
  private lastPads = -1;

  // -------------------------------------------------------------------------------------------- Tab

  saveState(): unknown {
    return this.config;
  }

  restoreState(state: unknown): void {
    if (state === null || state === undefined) return;
    this.config = mergeConfig(state);
    this.hardware.build();
    this.newAssets();
    if (RobotSimController.active === this) this.sendSetup();
  }

  refresh(): void {
    this.field3d.refresh();
  }

  newAssets(): void {
    this.field3d.newAssets();
    if (this.layout === undefined) return;
    this.relink();
    const { state, notice } = simFieldState(
      this.layout,
      ROBOT_SIM_LOG_PREFIX,
      chooseRobotModel(this.config.robotModel, this.layout),
      this.model()?.components.length ?? 0
    );
    this.notice = notice;
    this.field3d.restoreState(state);
    this.hardware.build();
    this.refreshSide();
  }

  getActiveFields(): string[] {
    return this.field3d.getActiveFields();
  }

  showTimeline(): boolean {
    return false;
  }

  getCommand(): RobotSimRendererCommand {
    this.lastCommandMs = Date.now();
    this.takeOver();
    this.start3d();
    const v = this.view;
    if (Date.now() - this.lastSideMs > 200) {
      this.lastSideMs = Date.now();
      if (this.lastPads !== this.pads.length) {
        this.lastPads = this.pads.length;
        this.refreshSide();
      }
      if (v !== null && this.page === "hardware") this.hardware.update(v);
      if (this.logDirty && this.page === "log") {
        this.logDirty = false;
        const log = this.el.log;
        const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
        log.replaceChildren(
          ...this.logLines.map((line) => {
            const span = document.createElement("div");
            span.textContent = line.text;
            if (line.bad) span.className = "bad";
            return span;
          })
        );
        if (atEnd) log.scrollTop = log.scrollHeight;
      }
    }

    const chips: string[] = [];
    const warnings: string[] = [];
    if (v !== null) {
      chips.push(Math.hypot(v.speed[0], v.speed[1]).toFixed(2) + " m/s");
      chips.push("Battery " + v.volts.toFixed(1) + " V · " + v.amps.toFixed(0) + " A");
      if (this.config.setup.balls.enabled) {
        chips.push("Holding " + v.held.length);
        chips.push("Scored " + v.scored + " / " + v.fired);
        if (v.exitSpeed > 0) chips.push("Last shot " + v.exitSpeed.toFixed(1) + " m/s");
      }
      chips.push("TIPS red " + v.tips[0] + " · blue " + v.tips[1]);
      if (v.brownout) warnings.push("Brownout: the battery dropped too low and the hub cut its motors.");
      const stalled = Object.entries(v.motors).filter(
        ([, m]) => Math.abs(m[0]) > 0.25 && Math.abs(m[2]) < 3 && m[1] > 2
      );
      if (stalled.length > 0) warnings.push("Stalled: " + stalled.map(([name]) => name).join(", "));
    }
    if (this.notice !== null) warnings.push(this.notice);
    if (this.liveBlocked && !this.live)
      warnings.push("A real robot is connected, so the view is paused. Disconnect it to drive here.");
    if (this.opState?.error) warnings.push("Your code stopped: " + this.opState.error.split("\n")[0]);
    const seconds = this.runStart === null ? 0 : this.clock - this.runStart;
    if (this.opState?.state === "running" && seconds > TELEOP_SECONDS)
      warnings.push("A match's TeleOp would be over (2:00).");

    return {
      field3d: this.live ? this.field3d.getCommand() : null,
      pads: this.pads.map(({ user, status }) => ({ user, status })),
      gate:
        this.pads.length === 0
          ? {
              title: "Plug in a controller",
              detail:
                "The Drive Sim runs your own TeleOp code, so it needs a real gamepad. Plug it in, click this window and press any button on it."
            }
          : null,
      opMode: this.opState === null ? null : { name: this.opState.name, state: this.opState.state, seconds },
      chips,
      warnings,
      telemetry: this.opActive() ? this.telemetry : []
    };
  }
}

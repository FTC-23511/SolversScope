// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

import {
  AimMode,
  DEFAULT_TURRET,
  LiveShot,
  ShootingOptions,
  ShotSolution,
  TURRET_FAST_CLEAR_DEG,
  TURRET_ON_TARGET_DEG,
  TurretCalibration,
  aimYawDeg,
  computeSolution,
  fireShot,
  shotFinalPosition,
  shotPositionAt,
  stepTurret,
  turretCalibrated
} from "../../shared/physics/DriveShooting";
import {
  DEFAULT_DRIVETRAIN,
  DriveInput,
  DriveState,
  DrivetrainConfig,
  advanceDrive,
  makeDriveState
} from "../../shared/physics/DriveSim";
import {
  Alliance,
  GamePreset,
  HiveCell,
  getGamePreset,
  simToLogHeading,
  simToLogTranslation
} from "../../shared/physics/GamePresets";
import { MatchInput, MatchRobot, MatchScore } from "../../shared/physics/MatchWorld";
import { FTC_FIELD } from "../../shared/physics/PhysicsEngine";
import { PartPose, hoodForDistance, robotParts } from "../../shared/physics/RobotModelParts";
import { ShotLabConfig, applyGamePreset } from "../../shared/physics/ShotLab";
import { HOLD_LIMIT, TIP_GRAMS, TeleopWorld } from "../../shared/physics/TeleopWorld";
import { Random } from "../../shared/physics/vector";
import { DriveSimRendererCommand, DriveSimView, GamepadStatus } from "../../shared/renderers/DriveSimRenderer";
import TabType from "../../shared/TabType";
import { createUUID } from "../../shared/util";
import { Leaderboard } from "../leaderboard/Leaderboard";
import type { LiveScore, MatchBoard } from "../liveScore";
import { MultiplayerSession } from "../multiplayer/MultiplayerSession";
import { OnlineService, isCountedOnline, setCountedOnline } from "../multiplayer/Online";
import { PoseSmoother, SmoothPose } from "../multiplayer/PoseSmoother";
import { claimLive, releaseLive, stopOtherSims } from "../simLive";
import { SIM_LAYOUT_URL, TIPPING_FIELD_ID, isHiveModel } from "../simLayout";
import Field3dController from "./Field3dController";
import { FormSection, SimForm, getSharedShotLabConfig } from "./SimForm";
import TabController from "./TabController";

const DEG = Math.PI / 180;

export const DRIVE_SIM_LOG_PREFIX = "/SolversSim/Drive";

export interface DriveSimConfig {
  drivetrain: DrivetrainConfig;
  fieldCentric: boolean;
  /** 3d = the auto sim's own 3D Field view (same field, models, graphics level). 2d = flat top-down. */
  display: "3d" | "2d";
  /** 2D view only. driver = your alliance wall at the bottom (follows the Shot Lab alliance). */
  view: DriveSimView | "driver";
  shooting: ShootingOptions & { shotsPerSecond: number };
  /** alliance = the season preset's legal start for the Shot Lab alliance; custom = `start`. */
  startMode: "alliance" | "custom";
  start: { x: number; y: number; headingDeg: number };
  /** Robot CAD to draw your robot with, by asset name ("" = the team CAD the sim layout names). */
  robotModel: string;
  /** Turret calibration: travel each way and speed. 0 = not calibrated (fixed shooter, aim with the robot). */
  turret: TurretCalibration;
}

function defaultConfig(): DriveSimConfig {
  return {
    drivetrain: { ...DEFAULT_DRIVETRAIN },
    // The team's FullTeleOp drives robot-centric (stick up = toward the intake)
    fieldCentric: false,
    display: "3d",
    view: "driver",
    shooting: { aim: "turret", autoSpeed: true, applyError: true, shotsPerSecond: 3 },
    startMode: "alliance",
    start: { x: -1.2, y: -1.2, headingDeg: 0 },
    robotModel: "",
    turret: { ...DEFAULT_TURRET }
  };
}

function mergeConfig(saved: unknown): DriveSimConfig {
  const base = defaultConfig();
  if (typeof saved !== "object" || saved === null) return base;
  const s = saved as Partial<Record<keyof DriveSimConfig, any>>;
  const drivetrain: DrivetrainConfig = { ...base.drivetrain, ...s.drivetrain };
  // Settings saved before the robot's real size was in (an 18 x 18 in box around the pose point): take the CAD size
  const old = s.drivetrain ?? {};
  const near = (v: unknown, x: number) => typeof v === "number" && Math.abs(v - x) < 1e-4;
  if (old.frameOffset === undefined && near(old.length, 18 * 0.0254) && near(old.width, 18 * 0.0254)) {
    drivetrain.length = base.drivetrain.length;
    drivetrain.width = base.drivetrain.width;
    drivetrain.frameOffset = base.drivetrain.frameOffset;
    if (near(old.trackWidth, 15 * 0.0254)) drivetrain.trackWidth = base.drivetrain.trackWidth;
    if (near(old.wheelBase, 13 * 0.0254)) drivetrain.wheelBase = base.drivetrain.wheelBase;
  }
  return {
    drivetrain,
    fieldCentric: typeof s.fieldCentric === "boolean" ? s.fieldCentric : base.fieldCentric,
    display: s.display === "2d" ? "2d" : "3d",
    view: s.view === "x-right" || s.view === "x-up" ? s.view : "driver",
    shooting: { ...base.shooting, ...s.shooting },
    startMode: s.startMode === "custom" ? "custom" : "alliance",
    start: { ...base.start, ...s.start },
    robotModel: typeof s.robotModel === "string" && !isHiveModel(s.robotModel) ? s.robotModel : "",
    turret: { ...base.turret, ...s.turret }
  };
}

const SECTIONS: FormSection[] = [
  {
    title: "Drivetrain",
    fields: [
      {
        kind: "select",
        path: "drivetrain.type",
        label: "Type",
        options: [
          { value: "mecanum", label: "Mecanum" },
          { value: "swerve", label: "Swerve" },
          { value: "tank", label: "Tank / differential" }
        ]
      },
      {
        kind: "number",
        path: "drivetrain.maxSpeed",
        label: "Top speed",
        unit: "m/s",
        step: 0.1,
        min: 0.1,
        max: 6,
        hint: "Wheel surface top speed at nominal voltage"
      },
      {
        kind: "number",
        path: "drivetrain.maxAccel",
        label: "Acceleration",
        unit: "m/s²",
        step: 0.5,
        min: 0.5,
        max: 20,
        hint: "Traction limit; above this the wheels slip"
      },
      {
        kind: "number",
        path: "drivetrain.brakeDecel",
        label: "Braking",
        unit: "m/s²",
        step: 0.5,
        min: 0.5,
        max: 20,
        hint: "How hard the robot stops when you let go (BRAKE mode) and how hard it resists a shove"
      },
      { kind: "number", path: "drivetrain.maxTurnRateDeg", label: "Turn rate", unit: "°/s", step: 10, min: 10 },
      { kind: "number", path: "drivetrain.maxTurnAccelDeg", label: "Turn accel.", unit: "°/s²", step: 50, min: 50 },
      {
        kind: "number",
        path: "drivetrain.strafeEfficiency",
        label: "Strafe efficiency",
        unit: "×",
        step: 0.05,
        min: 0.3,
        max: 1,
        hint: "Mecanum only: strafe speed as a fraction of forward speed"
      },
      {
        kind: "number",
        path: "drivetrain.batteryVolts",
        label: "Battery (rested)",
        unit: "V",
        step: 0.1,
        min: 9,
        max: 14,
        hint: "Charged-pack voltage at the start; Reset robot puts a fresh pack in"
      },
      {
        kind: "number",
        path: "drivetrain.batterySagVolts",
        label: "Sag at full load",
        unit: "V",
        step: 0.1,
        min: 0,
        max: 4,
        hint: "How far the voltage dips when you floor it (0 = ideal battery)"
      },
      {
        kind: "number",
        path: "drivetrain.batteryDrainVoltsPerMin",
        label: "Drain",
        unit: "V/min",
        step: 0.05,
        min: 0,
        max: 3,
        hint: "Resting voltage lost per minute of hard driving"
      },
      { kind: "number", path: "drivetrain.length", label: "Robot length", unit: "m", step: 0.01, min: 0.15, max: 0.6 },
      { kind: "number", path: "drivetrain.width", label: "Robot width", unit: "m", step: 0.01, min: 0.15, max: 0.6 },
      {
        kind: "number",
        path: "drivetrain.frameOffset",
        label: "Frame ahead of center",
        unit: "m",
        step: 0.005,
        min: -0.2,
        max: 0.2,
        hint: "How far the frame's middle sits ahead of the robot's pose point (the drive axles' midpoint)"
      }
    ]
  },
  {
    title: "Driving",
    fields: [
      {
        kind: "select",
        path: "display",
        label: "Display",
        options: [
          { value: "3d", label: "3D field (same as the auto sim)" },
          { value: "2d", label: "2D top-down" }
        ],
        hint: "3D uses the same field, robot CAD and graphics level as the auto sim's 3D Field tab"
      },
      {
        kind: "checkbox",
        path: "fieldCentric",
        label: "Field-centric (F)",
        hint: "Off = robot-centric like the real TeleOp"
      },
      {
        kind: "select",
        path: "view",
        label: "2D view",
        options: [
          { value: "driver", label: "Driver station (your wall at bottom)" },
          { value: "x-up", label: "+X up the screen" },
          { value: "x-right", label: "+X to the right" }
        ]
      }
    ]
  },
  {
    title: "Shooting",
    fields: [
      {
        kind: "select",
        path: "shooting.aim",
        label: "Aim",
        options: [
          { value: "turret", label: "Turret (auto-aims)" },
          { value: "fixed", label: "Fixed (aim robot)" }
        ]
      },
      {
        kind: "checkbox",
        path: "shooting.autoSpeed",
        label: "Auto exit speed (solves on the move)",
        hint: "Off = always use the exit speed from the Shot Lab tab"
      },
      {
        kind: "checkbox",
        path: "shooting.applyError",
        label: "Apply Shot Lab error sources",
        hint: "Uses the error sources enabled in the Shot Lab tab"
      },
      { kind: "number", path: "shooting.shotsPerSecond", label: "Fire rate", unit: "/s", step: 0.5, min: 0.5, max: 10 }
    ]
  },
  {
    title: "Turret",
    fields: [
      {
        kind: "number",
        path: "turret.rangeDeg",
        label: "Travel each way",
        unit: "°",
        step: 5,
        min: 0,
        max: 180,
        hint: "How far the turret turns from straight ahead (robot repo: 177.5°). 0 = not calibrated: the turret stays straight and you aim with the robot"
      },
      {
        kind: "number",
        path: "turret.speedDegPerSec",
        label: "Turn speed",
        unit: "°/s",
        step: 30,
        min: 0,
        max: 2000,
        hint: "How fast the turret swings (measure it, or RobotConstants.ts MECHANISMS.turret). 0 = not calibrated"
      }
    ]
  },
  {
    title: "Start position",
    collapsed: true,
    fields: [
      {
        kind: "select",
        path: "startMode",
        label: "Start",
        options: [
          { value: "alliance", label: "Alliance start (game preset)" },
          { value: "custom", label: "Custom" }
        ],
        hint: "Alliance start uses the Shot Lab alliance and the season's legal starting position"
      },
      { kind: "number", path: "start.x", label: "X", unit: "m", step: 0.05, min: -1.6, max: 1.6 },
      { kind: "number", path: "start.y", label: "Y", unit: "m", step: 0.05, min: -1.6, max: 1.6 },
      { kind: "number", path: "start.headingDeg", label: "Heading", unit: "°", step: 5 }
    ]
  }
];

const HANDLED_KEYS = new Set([
  "Enter",
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyF",
  "KeyX",
  "KeyR",
  "KeyC",
  "Space",
  "ShiftLeft",
  "ShiftRight",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight"
]);

const DEADBAND = 0.08;
/** POLLEN per second while clearing: a precise clear leaves a ball about every 0.4 s; a fast clear as fast as it can. */
const PRECISE_CLEAR_RATE = 2.5;
const FAST_CLEAR_RATE = 6;

function deadband(v: number): number {
  if (Math.abs(v) < DEADBAND) return 0;
  // Rescale so output starts at 0 just past the deadband, then square for fine control
  const s = (Math.abs(v) - DEADBAND) / (1 - DEADBAND);
  return Math.sign(v) * s * s;
}

export default class DriveSimController implements TabController {
  UUID = createUUID();
  private static latest: DriveSimController | null = null;

  /** The settings of the last Drive Competition tab opened, for the Drive Sim to copy (null = none open yet). */
  static settings(): DriveSimConfig | null {
    return DriveSimController.latest?.config ?? null;
  }


  private CANVAS: HTMLCanvasElement;
  /** The focusable stage around the 2D canvas / 3D view: keys only drive while it has focus. */
  private STAGE: HTMLElement;
  private form: SimForm;
  private recordButton: HTMLButtonElement;

  private config: DriveSimConfig = defaultConfig();
  private state: DriveState;
  private keys: Set<string> = new Set();
  private lastFrameMs: number | null = null;
  /** Other robots are drawn through this, so a network correction glides instead of jumping. */
  private smoother = new PoseSmoother();
  private smoothPoses = new Map<string, SmoothPose>();

  private shotConfig: ShotLabConfig = getSharedShotLabConfig();
  private rng = new Random(Date.now() & 0xffffffff);
  /** The BIOBUZZ field's moving parts: HIVE bars, FLOWER stacks, floor POLLEN, what the robot holds. */
  private world = new TeleopWorld();
  private shots: (LiveShot & { revealed: boolean; cell: HiveCell; alliance: Alliance })[] = [];
  private feed: { text: string; hit: boolean; time: number }[] = [];
  /** Shots whose result is known (scored in the HUD). */
  private shotCount = 0;
  private firedCount = 0;
  private hitCount = 0;
  private nextShotId = 0;
  private lastShotTime = -Infinity;
  private burstIndex = 0;
  private solution: ShotSolution = { valid: false, exitSpeed: 0, turretYawDeg: 0, distance: 0 };
  /** Where the turret points now (deg from straight ahead): it turns toward its aim at its calibrated speed. */
  private turretYaw = 0;
  private lastSolveTime = -Infinity;

  private trail: [number, number][] = [];
  private lastTrailTime = -Infinity;

  /** A clear (LB / Y on the gamepad) fires every held POLLEN, one after another. */
  private clearMode: "none" | "precise" | "fast" = "none";
  private lastIntake = false;
  private lastReverse = false;
  private lastShotCell: HiveCell = "audience";
  private lastShotTrail: [number, number, number][] = [];

  private field3d: Field3dController;
  /** The 3D Field tab from the sim layout, whose sources this tab reuses (so it is the same view). */
  private layoutTab: { controller?: { sources?: Record<string, any>[] } & Record<string, unknown> } | null | undefined =
    undefined;
  private notice: string | null = null;
  /** 3D needs the log + a live clock; false once something else (a robot) owns the live connection. */
  private force2d = false;
  private autoRecording = false;
  private starting3d = false;
  /** When the renderer last asked for a frame: a hidden tab stops the live clock so it never blocks a real connection. */
  private lastCommandMs = 0;
  private watchdog: ReturnType<typeof setInterval> | null = null;

  private inputSource: "keyboard" | "gamepad" | "none" = "none";
  private gamepadConnected = false;
  /** What the HUD's controller light shows (updated every frame in readInput). */
  private padStatus: GamepadStatus = {
    connected: false,
    name: "",
    standard: true,
    active: false,
    windowFocused: true,
    sticks: [0, 0, 0, 0],
    buttons: [],
    triggers: [0, 0]
  };
  private lastPadInputMs = 0;
  private gamepadButtons: boolean[] = [];

  /** Solo = free practice on your own field; multi = a match in a lobby (online, or you and bots). Not saved: always starts solo. */
  private playMode: "solo" | "multi" = "solo";
  private session: MultiplayerSession | null = null;
  /** Steps the match while multiplayer, even when this tab is hidden (others are playing with us). */
  private ticker: ReturnType<typeof setInterval> | null = null;
  private lastEventSeen = -Infinity;
  /** Which extra robots (and their CAD) the 3D view has sources for (rebuilt when the roster changes). */
  private multiSourcesKey = "";
  private playPanel!: HTMLElement;
  private newMatchButton: HTMLButtonElement | null = null;
  private lastPanelHtml = "";
  private lastPanelUpdate = 0;

  private recording = false;
  private live = false;
  private recordStart = 0;
  private lastRecordTime = -Infinity;
  private lastSidebarRefresh = 0;

  constructor(root: HTMLElement) {
    this.CANVAS = root.getElementsByClassName("drivesim-canvas")[0] as HTMLCanvasElement;
    this.STAGE = root.getElementsByClassName("drivesim-stage")[0] as HTMLElement;
    const container = root.getElementsByClassName("drivesim-form")[0] as HTMLElement;
    this.form = new SimForm(
      container,
      SECTIONS,
      () => this.config,
      (spec) => {
        if (spec.path.startsWith("start.")) this.config.startMode = "custom";
        if (spec.path.startsWith("start")) {
          this.form.sync();
          this.resetRobot();
        }
        if (spec.path.startsWith("drivetrain.")) this.state = { ...this.state }; // takes effect next step
        if (spec.path === "display" && this.config.display === "2d") this.stop3d();
        if (spec.path === "display") this.force2d = false;
      }
    );
    this.form.addAction("Drive", "Focus the field so the keyboard drives the robot", true, () => this.STAGE.focus());
    this.recordButton = this.form.addAction(
      "● Record",
      "Write the robot pose, speeds, game pieces and shots to the log under " +
        DRIVE_SIM_LOG_PREFIX +
        " (always on in the 3D display)",
      false,
      () => this.toggleRecording()
    );
    this.form.addAction("Reset robot", "Move the robot back to the start position (R)", false, () => {
      this.resetRobot();
      this.STAGE.focus();
    });
    this.newMatchButton = this.form.addAction(
      "New match",
      "Restock the field (FLOWERs, GARDENs, NECTAR), level the HIVEs and put the robot back on its start with 4 (C)",
      false,
      () => {
        this.newMatch();
        this.STAGE.focus();
      }
    );
    const note = document.createElement("div");
    note.innerText = "Shooter, game piece, target and error settings come from the Shot Lab tab.";
    this.form.addNote(note);
    this.buildPlayPanel();
    this.form.sync();

    // The auto sim's own 3D Field controller, kept out of sight: its sources are what the 3D display draws
    const holder = document.createElement("div");
    holder.hidden = true;
    const template = document.getElementById("controller3");
    const controls = (template?.cloneNode(true) ?? document.createElement("div")) as HTMLElement;
    controls.removeAttribute("id");
    holder.appendChild(controls);
    root.appendChild(holder);
    this.field3d = new Field3dController(controls);
    DriveSimController.latest = this;
    this.loadLayoutTab();

    const start = this.startPose();
    this.state = makeDriveState(start.x, start.y, start.headingDeg);

    // Keyboard only while the field has focus, so typing elsewhere in the app never drives the robot
    this.STAGE.addEventListener("keydown", (event) => {
      if (!HANDLED_KEYS.has(event.code)) return;
      event.preventDefault();
      // Keep driving keys away from the app's global shortcuts (Space = play/pause, arrows = step)
      event.stopPropagation();
      if (event.repeat) return;
      this.keys.add(event.code);
      if (event.code === "KeyF") this.toggleFieldCentric();
      if (event.code === "KeyR" && this.session === null) this.resetRobot();
      if (event.code === "KeyC") this.newMatch();
      if (event.code === "Enter" && this.session !== null) this.session.playAgain();
    });
    this.STAGE.addEventListener("keyup", (event) => {
      if (HANDLED_KEYS.has(event.code)) event.stopPropagation();
      this.keys.delete(event.code);
    });
    this.STAGE.addEventListener("blur", () => this.keys.clear());
    // Capture phase: the 3D view handles its own mouse (orbit), but a click should still focus the stage for driving
    this.STAGE.addEventListener("mousedown", () => this.STAGE.focus(), true);
  }

  // -------------------------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------------------------

  private toggleFieldCentric() {
    this.config.fieldCentric = !this.config.fieldCentric;
    this.form.sync();
  }

  /** Where Reset puts the robot: the game preset's alliance start, or the custom start. */
  private startPose(): { x: number; y: number; headingDeg: number } {
    if (this.config.startMode === "alliance") {
      const shot = getSharedShotLabConfig();
      const preset = getGamePreset(shot.game.preset);
      if (preset !== null) return preset.starts[shot.game.alliance];
    }
    return this.config.start;
  }

  private resetRobot() {
    const start = this.startPose();
    this.state = {
      ...makeDriveState(start.x, start.y, start.headingDeg),
      time: this.state?.time ?? 0
    };
    this.trail = [];
  }

  /** New match (button, C, Start). Solo: restock the field. Multiplayer: the session's New match (Play again after a
   *  match, or back to the lobby wait when it's only you and bots). */
  private newMatch() {
    if (this.session === null) {
      this.clearShots();
      this.resetRobot();
    } else {
      this.session.newMatch();
      this.updatePlayPanel();
    }
  }

  /** New match: restocks the field, levels the HIVEs, reloads the robot. */
  private clearShots() {
    this.shots = [];
    this.feed = [];
    this.shotCount = 0;
    this.firedCount = 0;
    this.hitCount = 0;
    this.clearMode = "none";
    this.lastShotTrail = [];
    this.world.reset();
  }

  /** Intake: floor POLLEN under the intake mouth, FLOWER POLLEN under the pollinator wedge (see TeleopWorld). */
  private runIntake(input: { intake: boolean; reverse: boolean }) {
    const t = this.state.time;
    // POLLEN never leave the robot except by being shot: there is no reverse / eject
    if (!input.intake) return;
    const result = this.world.intake(this.state, t);
    if (result.floor === 0 && result.flower < 0) return;
    this.feed.unshift({
      text: (result.flower >= 0 ? "FLOWER pickup" : "Picked up") + " · holding " + this.world.held + " / " + HOLD_LIMIT,
      hit: true,
      time: t
    });
    this.feed = this.feed.slice(0, 5);
  }

  // -------------------------------------------------------------------------------------------
  // 3D display: the auto sim's own 3D Field, drawing this sim's log
  // -------------------------------------------------------------------------------------------

  private display3d(): boolean {
    return this.config.display === "3d" && !this.force2d;
  }

  /** The sim layout's 3D Field tab: the same sources (robot CAD, HIVE models, POLLEN, NECTAR, shot arc) as the auto sim. */
  private async loadLayoutTab() {
    try {
      const layout = await (await fetch(SIM_LAYOUT_URL)).json();
      const tabs = layout.hubs?.[0]?.state?.tabs?.tabs as { type: number; controller?: unknown }[] | undefined;
      this.layoutTab = (tabs?.find((tab) => tab.type === TabType.Field3d) as typeof this.layoutTab) ?? null;
    } catch (error) {
      console.error("Drive Competition: could not load the sim layout", error);
      this.layoutTab = null;
    }
    this.applyFieldState();
  }

  /** Points the layout's 3D sources at this sim's own log keys and picks the same field the auto sim uses. */
  private applyFieldState() {
    if (this.layoutTab === undefined) return; // layout still loading
    const P = DRIVE_SIM_LOG_PREFIX;
    const F = P + "/Field/";
    const keyMap: Record<string, string> = {
      "RealOutputs/Field/Robot": P + "/Pose",
      "RealOutputs/Field/Pollen": F + "Pollen",
      "RealOutputs/Field/HeldPollen": F + "HeldPollen",
      "RealOutputs/Field/NectarRed": F + "NectarRed",
      "RealOutputs/Field/NectarBlue": F + "NectarBlue",
      "RealOutputs/Field/HiveRed": F + "HiveRed",
      "RealOutputs/Field/HiveBlue": F + "HiveBlue",
      "RealOutputs/Field/LastShot": F + "LastShot"
    };
    const hiveKeys = [keyMap["RealOutputs/Field/HiveRed"], keyMap["RealOutputs/Field/HiveBlue"]];
    const fields = window.assets?.field3ds ?? [];
    const tipping = fields.some((field) => field.id === TIPPING_FIELD_ID);
    const robots = window.assets?.robots ?? [];

    const base = (this.layoutTab?.controller ?? {}) as { sources?: Record<string, any>[] };
    type SourceState = { logKey: string; options?: Record<string, string> } & Record<string, unknown>;
    let sources: SourceState[] = (base.sources ?? [])
      .filter((source) => keyMap[source.logKey as string] !== undefined)
      .map((source) => ({ ...source, logKey: keyMap[source.logKey as string] }) as SourceState);
    if (!tipping) sources = sources.filter((source) => !hiveKeys.includes(source.logKey));
    // Your robot in the CAD you picked (if it's installed); otherwise the layout's team CAD
    const layoutRobot = sources.find((source) => source.logKey === P + "/Pose");
    const installed = (name: string) =>
      name !== "" && !isHiveModel(name) && robots.some((robot) => robot.name === name);
    const teamOptions = { ...(layoutRobot?.options ?? {}) };
    if (layoutRobot !== undefined && installed(this.config.robotModel)) {
      layoutRobot.options = { ...layoutRobot.options, model: this.config.robotModel };
    }
    // Multiplayer: the other robots, each in its player's CAD where we have it (RED / BLUE tags float over them)
    if (this.session !== null) {
      const others = this.otherRobots();
      const mine = this.myRobot();
      others.forEach((robot, k) => {
        sources.push({
          ...(layoutRobot ?? { type: "robot", logType: "Pose2d", visible: true }),
          logKey: P + "/Robots/" + k + "/Pose",
          options: installed(robot.model) ? { ...teamOptions, model: robot.model } : { ...teamOptions }
        } as SourceState);
      });
    }
    // The robot model's turret, hood, intake and pollinator follow each robot (Component sources sit right after their robot)
    const withParts: SourceState[] = [];
    for (const source of sources) {
      withParts.push(source);
      const m = source.logKey === P + "/Pose" ? P : /^(.*\/Robots\/\d+)\/Pose$/.exec(source.logKey)?.[1];
      if (source.type === "robot" && m !== undefined) {
        for (let i = 0; i < 4; i++) {
          withParts.push({
            type: "component",
            logKey: m + "/Components/" + i,
            logType: "Pose3d",
            visible: true,
            options: {}
          } as unknown as SourceState);
        }
      }
    }
    sources = withParts;
    // The layout names the team CAD; if that isn't installed use an FTC robot so something is drawn.
    // Never a HIVE model (they are robot assets too, and "BioBuzz HIVE Blue" sorts first): prefer a CAD the
    // user imported, then the stock FTC drive base.
    const robotChoices = robots.filter((robot) => robot.isFTC && !isHiveModel(robot.name));
    const fallback = (
      robotChoices.find((robot) => !/[\\/]lite[\\/]static[\\/]bundledAssets[\\/]/.test(robot.path)) ??
      robotChoices.find((robot) => robot.name === "Drive Base") ??
      robotChoices[0]
    )?.name;
    for (const robotSource of sources.filter(
      (source) => source.logKey === P + "/Pose" || /\/Robots\/\d+\/Pose$/.test(source.logKey)
    )) {
      const wantedModel = robotSource.options?.model;
      if (
        wantedModel !== undefined &&
        robots.length > 0 &&
        !robots.some((robot) => robot.name === wantedModel) &&
        fallback !== undefined
      ) {
        robotSource.options = { ...robotSource.options, model: fallback };
      }
    }

    let game: string | undefined = tipping ? TIPPING_FIELD_ID : undefined;
    if (game === undefined) {
      const year = (id: string) => Number(/(20\d{2})/.exec(id)?.[1] ?? -1);
      game = fields
        .filter((field) => field.isFTC && field.id !== TIPPING_FIELD_ID)
        .reduce<string | undefined>(
          (best, field) => (best === undefined || year(field.id) > year(best) ? field.id : best),
          undefined
        );
    }
    this.notice =
      tipping || fields.length === 0
        ? null
        : "Tipping field not installed: HIVEs won't tip on screen (the sim still weighs them) and the stock field's own pieces stay put.";
    this.field3d.restoreState({ ...base, sources, ...(game !== undefined ? { game } : {}) });
  }

  /** Starts the live clock + log recording the 3D view reads from (once; deferred out of the render loop). */
  private start3d() {
    if (this.live || this.starting3d || !this.display3d()) return;
    this.starting3d = true;
    setTimeout(() => {
      this.starting3d = false;
      if (this.live || !this.display3d()) return;
      // Another driving tab may hold the live clock (a saved tab that was hidden a moment ago): this one takes over
      stopOtherSims(this);
      if (window.selection.getCurrentLiveTime() !== null) {
        // A robot / live source owns the timeline: fall back to the flat view instead of fighting it
        this.force2d = true;
        this.notice = "A live source is connected, so the 3D display is off. Disconnect it to drive in 3D.";
        return;
      }
      if (!this.recording) {
        this.setRecording(true);
        this.autoRecording = true;
      }
      this.live = true;
      claimLive(this);
      window.selection.setLiveConnected(() => Math.max(0, this.state.time - this.recordStart));
      this.watchdog = setInterval(() => {
        if (Date.now() - this.lastCommandMs > 2500) this.stop3d();
      }, 1000);
    }, 0);
  }

  stop3d() {
    if (this.watchdog !== null) clearInterval(this.watchdog);
    this.watchdog = null;
    this.stopLive();
    if (this.autoRecording && this.recording) this.setRecording(false);
    this.autoRecording = false;
  }

  private stopLive() {
    if (!this.live) return;
    this.live = false;
    releaseLive(this);
    window.selection.setLiveDisconnected();
  }

  private toggleRecording() {
    if (this.recording && this.display3d() && this.live) return; // the 3D view needs the log
    this.autoRecording = false;
    this.setRecording(!this.recording);
    this.STAGE.focus();
  }

  private setRecording(on: boolean) {
    this.recording = on;
    if (!on) this.stopLive();
    if (on) {
      window.log.deleteFieldsWithPrefix(DRIVE_SIM_LOG_PREFIX);
      this.recordStart = this.state.time;
      this.lastRecordTime = -Infinity;
      this.recordButton.innerText = "■ Stop recording";
      this.recordButton.classList.add("recording");
    } else {
      this.recordButton.innerText = "● Record";
      this.recordButton.classList.remove("recording");
    }
    window.sidebar.refresh();
    window.tabs.refresh();
  }

  // -------------------------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------------------------

  /**
   * Stick input in screen terms (up/left) + turn, intake, reverse and shooting, from the keyboard or the first active
   * gamepad. The gamepad follows the team's FullTeleOp (driver gamepad): left stick drives, right stick X turns, RB =
   * shoot, X = intake, always full speed, right trigger = reverse intake, LB = precise clear,
   * Y / triangle = fast clear, PS / touchpad = cancel.
   */
  private readInput(): {
    up: number;
    left: number;
    turn: number;
    shoot: boolean;
    intake: boolean;
    reverse: boolean;
    speed: number;
  } {
    const k = (code: string) => (this.keys.has(code) ? 1 : 0);
    const keyboard = {
      up: k("KeyW") + k("ArrowUp") - k("KeyS") - k("ArrowDown"),
      left: k("KeyA") - k("KeyD"),
      turn: k("ArrowLeft") - k("ArrowRight"),
      shoot: this.keys.has("Space"),
      intake: this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.keys.has("KeyX"),
      reverse: false,
      speed: 1
    };
    const keyboardActive =
      keyboard.up !== 0 ||
      keyboard.left !== 0 ||
      keyboard.turn !== 0 ||
      keyboard.shoot ||
      keyboard.intake ||
      keyboard.reverse;

    let pad: Gamepad | null = null;
    try {
      pad = Array.from(navigator.getGamepads?.() ?? []).find((g) => g !== null && g.connected) ?? null;
    } catch {
      pad = null;
    }
    this.gamepadConnected = pad !== null;
    this.updatePadStatus(pad);
    if (pad !== null) {
      const axis = (i: number) => (pad!.axes.length > i ? pad!.axes[i] : 0);
      const pressed = (i: number) => pad!.buttons.length > i && pad!.buttons[i].pressed;
      const value = (i: number) => (pad!.buttons.length > i ? pad!.buttons[i].value : 0);
      const gp = {
        up: -deadband(axis(1)),
        left: -deadband(axis(0)),
        turn: -deadband(axis(2)),
        shoot: pressed(5), // RB / right bumper
        intake: pressed(2), // X / square
        reverse: false, // no reverse: POLLEN never get ejected
        speed: 1
      };
      // Edge-triggered buttons
      const buttons = pad.buttons.map((b) => b.pressed);
      const edge = (i: number) => buttons[i] === true && !this.gamepadButtons[i];
      if (edge(4)) this.clearMode = "precise"; // LB
      if (edge(3)) this.clearMode = "fast"; // Y / triangle
      if (edge(16) || edge(17)) this.clearMode = "none"; // PS / touchpad cancel
      if (edge(8) && this.session === null) this.resetRobot(); // Back / share
      if (edge(9)) this.newMatch(); // Start / options: new match (in multiplayer: another round, see newMatch)
      this.gamepadButtons = buttons;
      const gamepadActive = gp.up !== 0 || gp.left !== 0 || gp.turn !== 0 || gp.shoot || gp.intake || gp.reverse;
      if (gamepadActive && !keyboardActive) {
        this.inputSource = "gamepad";
        return gp;
      }
    }
    if (keyboardActive || this.inputSource !== "gamepad") {
      this.inputSource =
        document.activeElement === this.STAGE ? "keyboard" : this.gamepadConnected ? "gamepad" : "none";
    }
    return keyboard;
  }

  /** Fills the controller light's data from the browser's gamepad (or marks it absent). */
  private updatePadStatus(pad: Gamepad | null) {
    const windowFocused = document.hasFocus();
    if (pad === null) {
      this.padStatus = { ...this.padStatus, connected: false, active: false, windowFocused, name: "", buttons: [] };
      return;
    }
    const axis = (i: number) => (pad.axes.length > i ? pad.axes[i] : 0);
    const buttons = pad.buttons.map((b) => b.pressed);
    const triggers: [number, number] = [pad.buttons[6]?.value ?? 0, pad.buttons[7]?.value ?? 0];
    const moved =
      pad.axes.some((a) => Math.abs(a) > 0.15) || buttons.some((b) => b) || triggers[0] > 0.1 || triggers[1] > 0.1;
    if (moved) this.lastPadInputMs = Date.now();
    this.padStatus = {
      connected: true,
      name: pad.id,
      standard: pad.mapping === "standard",
      active: Date.now() - this.lastPadInputMs < 700,
      windowFocused,
      sticks: [axis(0), axis(1), axis(2), axis(3)],
      buttons,
      triggers
    };
  }

  /** Driver-station view puts your own alliance wall at the bottom of the screen (2D view only). */
  private screenView(): DriveSimView {
    if (this.config.view !== "driver") return this.config.view;
    return this.myAlliance() === "blue" ? "x-down" : "x-up";
  }

  /** The alliance you drive for: the Shot Lab alliance solo, the one the lobby gave you in a match. */
  private myAlliance(): Alliance {
    const mine = this.myRobot();
    return mine !== undefined ? mine.alliance : this.shotConfig.game.alliance;
  }

  private myRobot(): MatchRobot | undefined {
    const session = this.session;
    return session === null ? undefined : session.match.robot(session.mySlot);
  }

  /**
   * Converts the sticks to the drive's (x, y) input. Robot-centric: up = toward the intake. Field-centric: up is the way
   * the screen's top points, which only means something in the 2D view (the 3D camera can orbit), so the 3D display
   * uses the alliance's driver-station direction.
   */
  private toDriveInput(up: number, left: number, turn: number, scale: number): DriveInput {
    let x = up;
    let y = left;
    if (this.config.fieldCentric) {
      const view = this.display3d() ? (this.myAlliance() === "blue" ? "x-down" : "x-up") : this.screenView();
      if (view === "x-right") {
        // Screen up = +Y, screen left = -X
        x = -left;
        y = up;
      } else if (view === "x-down") {
        // Screen up = -X, screen left = -Y
        x = -up;
        y = -left;
      }
    }
    return { x: x * scale, y: y * scale, turn: turn * scale };
  }

  // -------------------------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------------------------

  /** Shot Lab's setup with the target on the CELL that is facing up on your alliance's HIVE right now. */
  private refreshShotConfig() {
    const config = getSharedShotLabConfig();
    config.game.upCell = this.world.upCell(config.game.alliance);
    this.shotConfig = applyGamePreset(config);
  }

  private fire(t: number) {
    // Back-to-back shots drain the flywheel (shotIndex feeds the flywheel recovery error source)
    this.burstIndex = t - this.lastShotTime < 1.0 ? this.burstIndex + 1 : 0;
    const solution = computeSolution(this.shotConfig, this.state, this.shootingOptions());
    this.solution = solution;
    const alliance = this.shotConfig.game.alliance;
    const cell = this.world.upCell(alliance);
    const shot = fireShot(
      // The ball flies against the HIVE bars where they are now
      { ...this.shotConfig, game: { ...this.shotConfig.game, hiveAngles: this.world.hiveAngles() } },
      this.state,
      this.shootingOptions(),
      // The ball leaves where the turret really points
      turretCalibrated(this.config.turret) && this.config.shooting.aim === "turret"
        ? { ...solution, turretYawDeg: this.turretYaw }
        : solution,
      this.rng,
      this.nextShotId++,
      this.burstIndex
    );
    this.shots.push({ ...shot, revealed: false, cell, alliance });
    this.firedCount++;
    this.world.held--;
    this.lastShotTime = t;
    this.lastShotCell = cell;
    // The arc up to where it reached the CELL (or the floor), for the 3D view's yellow shot line
    const samples = shot.trajectory.samples;
    const end = (shot.trajectory.target?.time ?? shot.trajectory.landing?.time ?? 2) + 0.05;
    this.lastShotTrail = samples
      .filter((sample, i) => sample.time <= end && i % 5 === 0)
      .map((sample) => simToLogTranslation([sample.position[0], sample.position[1], sample.position[2]]));
    if (this.recording) this.recordShot(shot);
  }

  private step() {
    if (this.session !== null) return; // the match ticker steps it (see tickMulti)
    const now = performance.now();
    const dt = this.lastFrameMs === null ? 0 : Math.min(0.05, Math.max(0, (now - this.lastFrameMs) / 1000));
    this.lastFrameMs = now;
    this.refreshShotConfig();

    const input = this.readInput();
    if (dt > 0) {
      this.state = advanceDrive(
        this.state,
        this.toDriveInput(input.up, input.left, input.turn, input.speed),
        this.config.drivetrain,
        this.config.fieldCentric,
        dt,
        this.preset()?.obstacles ?? []
      );
    }
    const t = this.state.time;

    // The field's moving parts: HIVE bars tip under the weight in their CELLs; the intake takes POLLEN
    const tipsBefore = this.world.hives[0].tips + this.world.hives[1].tips;
    // The robot's body shoves loose balls; while the intake is on (and has room) balls ride over the wedges into the mouth
    this.world.update(dt, this.state, input.intake && !input.reverse);
    const tipsAfter = this.world.hives[0].tips + this.world.hives[1].tips;
    if (tipsAfter > tipsBefore) {
      const hive = this.world.hives.find((h) => h.alliance === this.shotConfig.game.alliance) ?? this.world.hives[0];
      this.feed.unshift({ text: "HIVE TIP · " + hive.alliance + " " + hive.tips + " total", hit: true, time: t });
      this.feed = this.feed.slice(0, 5);
    }
    // Squeezing either trigger (or Shift) interrupts a clear, like the real TeleOp
    if (input.intake || input.reverse) this.clearMode = "none";
    this.lastIntake = input.intake && !input.reverse;
    this.lastReverse = input.reverse;
    this.runIntake(input);

    // Shot solution for the HUD/aim line (cheap enough at ~8 Hz)
    if (t - this.lastSolveTime > 0.12 || dt === 0) {
      this.solution = computeSolution(this.shotConfig, this.state, this.shootingOptions());
      this.lastSolveTime = t;
    }

    // The turret always turns toward its aim (when calibrated and in turret mode)
    this.turretYaw =
      this.shootingOptions().aim === "turret"
        ? stepTurret(this.turretYaw, aimYawDeg(this.shotConfig, this.state, this.solution), this.config.turret, dt)
        : 0;

    // Fire: Space fires while held; a clear (LB / Y) empties the robot. A precise clear waits until the shot will score.
    const clearing = this.clearMode !== "none";
    const rate =
      this.clearMode === "fast"
        ? FAST_CLEAR_RATE
        : this.clearMode === "precise"
        ? PRECISE_CLEAR_RATE
        : this.config.shooting.shotsPerSecond;
    if ((input.shoot || clearing) && this.world.held > 0 && t - this.lastShotTime >= 1 / Math.max(0.1, rate)) {
      // A turret fires once it has swung onto its aim (a fast clear doesn't wait as long)
      const tolerance = this.clearMode === "fast" ? TURRET_FAST_CLEAR_DEG : TURRET_ON_TARGET_DEG;
      const onTarget =
        this.shootingOptions().aim !== "turret" ||
        Math.abs(this.turretYaw - aimYawDeg(this.shotConfig, this.state, this.solution)) <= tolerance;
      if ((this.clearMode !== "precise" || this.solution.valid) && onTarget) this.fire(t);
    }
    if (this.clearMode !== "none" && this.world.held === 0) this.clearMode = "none";

    // Pieces in flight: reveal the result when the piece gets there. A hit goes into the CELL (and its weight on the bar)
    for (const shot of this.shots) {
      const age = t - shot.fireTime;
      const revealTime = shot.trajectory.target?.time ?? shot.trajectory.landing?.time ?? Infinity;
      if (!shot.revealed && (age >= revealTime || shotPositionAt(shot, age) === null)) {
        shot.revealed = true;
        this.shotCount++;
        if (shot.hit) {
          this.hitCount++;
          // The ball glides in from where it crossed the mouth (not a pop into its spot)
          const crossing = shotPositionAt(shot, age) ?? shotPositionAt(shot, Math.max(0, age - 0.02));
          this.world.addToCell(shot.alliance, shot.cell, "pollen", crossing ?? undefined);
        }
        this.feed.unshift({
          text:
            (shot.hit ? "Hit" : "Miss") +
            " · " +
            shot.exitSpeed.toFixed(2) +
            " m/s" +
            (shot.robotSpeed > 0.1 ? " · moving " + shot.robotSpeed.toFixed(1) + " m/s" : "") +
            (shot.bumped ? " · bumped" : ""),
          hit: shot.hit,
          time: t
        });
        this.feed = this.feed.slice(0, 5);
      }
    }
    this.shots = this.shots.filter((shot) => !(shot.revealed && shot.hit));
    const finished = this.shots.filter((s) => s.revealed && shotPositionAt(s, t - s.fireTime) === null);
    for (const s of finished) {
      const p = shotFinalPosition(s);
      if (Math.abs(p[0]) <= FTC_FIELD.halfX && Math.abs(p[1]) <= FTC_FIELD.halfY) {
        this.world.addFloorPiece(p[0], p[1]);
      }
    }
    this.shots = this.shots.filter((s) => !finished.includes(s));
    if (this.world.free.length > 90) this.world.free = this.world.free.slice(-90);

    // Trail
    if (t - this.lastTrailTime > 0.05) {
      this.trail.push([this.state.x, this.state.y]);
      this.trail = this.trail.slice(-80);
      this.lastTrailTime = t;
    }

    if (this.recording) this.record();
  }

  /** POLLEN in flight, as sim-frame points. */
  private flightPositions(): [number, number, number][] {
    return this.shots
      .map((shot) => shotPositionAt(shot, this.state.time - shot.fireTime))
      .filter((p): p is [number, number, number] => p !== null);
  }

  // -------------------------------------------------------------------------------------------
  // Recording into the log
  // -------------------------------------------------------------------------------------------

  private record() {
    const t = this.state.time - this.recordStart;
    if (t - this.lastRecordTime < 0.02) return;
    this.lastRecordTime = t;
    const P = DRIVE_SIM_LOG_PREFIX;
    const log = window.log;
    const s = this.state;
    // Field positions in the FTC log frame so they line up on the 2026-2027 field (see GamePresets)
    log.putPose(P + "/Pose", t, {
      translation: simToLogTranslation([s.x, s.y]),
      rotation: simToLogHeading(s.heading)
    });
    // Robot-relative speeds are what a real robot logs from its kinematics
    const c = Math.cos(s.heading);
    const sn = Math.sin(s.heading);
    log.putNumber(P + "/Velocity/Forward", t, s.vx * c + s.vy * sn);
    log.putNumber(P + "/Velocity/Left", t, -s.vx * sn + s.vy * c);
    log.putNumber(P + "/Velocity/TurnRateDegPerSec", t, s.omega / DEG);
    log.putNumber(P + "/Speed", t, Math.hypot(s.vx, s.vy));
    log.putNumber(P + "/WheelLoad", t, s.wheelLoad);
    log.putNumber(
      P + "/BatteryVolts",
      t,
      isFinite(s.batteryVolts) ? s.batteryVolts : this.config.drivetrain.batteryVolts
    );
    log.putNumber(
      P + "/BatteryRestVolts",
      t,
      isFinite(s.batteryRest) ? s.batteryRest : this.config.drivetrain.batteryVolts
    );
    log.putBoolean(P + "/WallContact", t, s.wallContact);
    log.putBoolean(P + "/ShotSolutionValid", t, this.solution.valid);
    log.putNumber(P + "/TargetDistance", t, this.solution.distance);
    log.putNumber(P + "/TurretYawDeg", t, this.turretYaw);
    this.putParts(P + "/Components", t, this.turretYaw, this.solution.distance);
    log.putNumber(P + "/Shots/Fired", t, this.firedCount);
    log.putNumber(P + "/Held", t, this.world.held);
    log.putNumber(P + "/Shots/Hits", t, this.hitCount);
    log.putBoolean(P + "/Intake", t, this.lastIntake);
    log.putNumber(P + "/Hive/redTips", t, this.world.hives[0].tips);
    log.putNumber(P + "/Hive/blueTips", t, this.world.hives[1].tips);
    const flight = this.flightPositions();
    log.putTranslation3dArray(
      P + "/GamePieces",
      t,
      flight.map((p) => simToLogTranslation(p))
    );

    // The same tracks the auto sim writes (RealOutputs/Field/*), so the 3D view is the auto sim's view
    const F = P + "/Field/";
    log.putTranslation3dArray(F + "Pollen", t, [
      ...this.world.pollenLog(),
      ...flight.map((p) => simToLogTranslation(p))
    ]);
    log.putTranslation3dArray(F + "HeldPollen", t, this.world.heldLog(s));
    log.putTranslation3dArray(F + "NectarRed", t, this.world.nectarLog("red"));
    log.putTranslation3dArray(F + "NectarBlue", t, this.world.nectarLog("blue"));
    for (const alliance of ["red", "blue"] as const) {
      const pose = this.world.hivePose(alliance);
      log.putPose3d(F + (alliance === "red" ? "HiveRed" : "HiveBlue"), t, pose.translation, pose.quaternion);
    }
    log.putTranslation3dArray(F + "LastShot", t, this.lastShotTrail);

    const nowMs = Date.now();
    if (nowMs - this.lastSidebarRefresh > 1000) {
      this.lastSidebarRefresh = nowMs;
      window.sidebar.refresh();
    }
  }

  private recordShot(shot: LiveShot) {
    const t = this.state.time - this.recordStart;
    const P = DRIVE_SIM_LOG_PREFIX + "/Shots";
    window.log.putNumber(P + "/ExitSpeed", t, shot.exitSpeed);
    window.log.putNumber(P + "/RobotSpeedAtShot", t, shot.robotSpeed);
    window.log.putBoolean(P + "/Hit", t, shot.hit);
  }

  // -------------------------------------------------------------------------------------------
  // Multiplayer (Play panel, the match ticker, drawing and recording a match)
  // -------------------------------------------------------------------------------------------

  /** Turret only when it's calibrated and the Shooting aim is "Turret"; otherwise a fixed shooter you aim with the robot. */
  private shootingOptions() {
    const turret = this.config.shooting.aim === "turret" && turretCalibrated(this.config.turret);
    return { ...this.config.shooting, aim: (turret ? "turret" : "fixed") as AimMode };
  }

  /** The robot model's moving parts (turret, hood, intake, pollinator) for its "Component" sources. */
  private putParts(prefix: string, t: number, turretYawDeg: number, distance: number) {
    robotParts(turretYawDeg, hoodForDistance(distance)).forEach((part: PartPose, i) =>
      window.log.putPose3d(prefix + "/" + i, t, part.translation, part.quaternion)
    );
  }

  private buildPlayPanel() {
    const panel = document.createElement("div");
    panel.className = "drivesim-play";
    panel.innerHTML =
      '<div class="play-mode" role="group" aria-label="Play mode">' +
      '<button type="button" data-mode="solo" title="Drive on your own field (free practice)">Solo</button>' +
      '<button type="button" data-mode="multi" title="Play a match with others online; AI bots fill empty spots">Multiplayer</button>' +
      "</div>" +
      '<div class="play-online"></div>' +
      '<div class="play-lobby"></div>' +
      '<div class="play-buttons">' +
      '<button type="button" class="play-again primary" title="Play another round (it starts once every player has pressed it) · Enter / Start">Play again</button>' +
      '<button type="button" class="play-start" title="Fill the empty spots with bots and start now">Start now with bots</button>' +
      '<button type="button" class="play-leave" title="Leave the lobby and go back to solo practice">Leave</button>' +
      '<button type="button" class="play-leaderboard" title="Your stats and the leaderboards (every multiplayer match you finish counts) · Alt+R">🏆 Leaderboard</button>' +
      "</div>" +
      '<details class="play-server"><summary>Robot &amp; online</summary>' +
      '<label title="Your robot in Solo and in matches. Others see it if they have the same robot installed (else the team CAD).">Your robot CAD <select class="play-cad"></select></label>' +
      '<label class="check"><input type="checkbox" class="play-counted" /> Count me as online</label>' +
      '<div class="play-server-note">Matches run only on the Seattle Solvers server, up to 4 players per field. When a field is full, the next players get a new one.</div>' +
      "</details>";
    this.form.addNote(panel);
    this.playPanel = panel;
    const q = <T extends HTMLElement>(selector: string) => panel.querySelector(selector) as T;
    panel
      .querySelectorAll<HTMLButtonElement>(".play-mode button")
      .forEach((button) =>
        button.addEventListener("click", () => this.setPlayMode(button.dataset.mode === "multi" ? "multi" : "solo"))
      );
    q<HTMLButtonElement>(".play-start").addEventListener("click", () => {
      this.session?.startNow();
      this.STAGE.focus();
    });
    q<HTMLButtonElement>(".play-leave").addEventListener("click", () => this.setPlayMode("solo"));
    q<HTMLButtonElement>(".play-leaderboard").addEventListener("click", () =>
      window.tabs.openOrSelect(TabType.Leaderboard)
    );
    q<HTMLButtonElement>(".play-again").addEventListener("click", () => {
      this.session?.playAgain();
      this.updatePlayPanel();
      this.STAGE.focus();
    });
    q<HTMLInputElement>(".play-counted").checked = isCountedOnline();
    q<HTMLSelectElement>(".play-cad").addEventListener("change", () => {
      this.config.robotModel = q<HTMLSelectElement>(".play-cad").value;
      this.applyFieldState();
    });
    q<HTMLInputElement>(".play-counted").addEventListener("change", () => {
      setCountedOnline(q<HTMLInputElement>(".play-counted").checked);
      this.updatePlayPanel();
    });
    OnlineService.get().onChange(() => this.updatePlayPanel());
    OnlineService.get().start();
    this.updatePlayPanel();
  }

  /** Fills the robot CAD list from the installed robots (FTC ones first), keeping the current pick. */
  private fillCadSelect() {
    const select = this.playPanel?.querySelector(".play-cad") as HTMLSelectElement | null;
    if (select === null || select === undefined) return;
    const robots = [...(window.assets?.robots ?? [])]
      .filter((r) => !isHiveModel(r.name))
      .sort((a, b) => Number(b.isFTC) - Number(a.isFTC));
    const key = robots.map((r) => r.name).join("|") + "#" + this.config.robotModel;
    if (select.dataset.key === key) return;
    select.dataset.key = key;
    select.replaceChildren();
    const team = document.createElement("option");
    team.value = "";
    team.innerText = "Team CAD (default)";
    select.appendChild(team);
    for (const robot of robots) {
      const option = document.createElement("option");
      option.value = robot.name;
      option.innerText = robot.name;
      select.appendChild(option);
    }
    if (this.config.robotModel !== "" && !robots.some((r) => r.name === this.config.robotModel)) {
      // Picked earlier but not installed now: keep the choice, say so
      const missing = document.createElement("option");
      missing.value = this.config.robotModel;
      missing.innerText = this.config.robotModel + " (not installed)";
      select.appendChild(missing);
    }
    select.value = this.config.robotModel;
  }

  private updatePlayPanel() {
    this.lastPanelUpdate = Date.now();
    const panel = this.playPanel;
    if (panel === undefined) return;
    this.fillCadSelect();
    const online = OnlineService.get();
    const esc = (text: string) =>
      text.replace(
        /[&<>"']/g,
        (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string
      );
    panel
      .querySelectorAll<HTMLButtonElement>(".play-mode button")
      .forEach((button) => button.classList.toggle("active", button.dataset.mode === this.playMode));
    const onlineText =
      online.status === "online" && online.count !== null
        ? '<span class="dot on"></span>' + online.count + " online in SolversScope"
        : online.status === "connecting"
        ? '<span class="dot wait"></span>Connecting…'
        : online.status === "error"
        ? '<span class="dot bad"></span>Can\'t reach the server'
        : '<span class="dot"></span>Not counted as online';
    let lobbyHtml = "";
    const session = this.session;
    if (session !== null) {
      const view = session.view();
      lobbyHtml =
        '<div class="status">' +
        esc(view.status) +
        "</div>" +
        (session.note !== null && view.mode === "local" ? '<div class="note">' + esc(session.note) + "</div>" : "") +
        '<ul class="roster">' +
        view.roster
          .map(
            (r) =>
              '<li class="' +
              r.alliance +
              (r.me ? " me" : "") +
              '"><span class="swatch"></span>' +
              esc(r.name) +
              (r.bot ? ' <span class="tag">BOT</span>' : "") +
              (r.me ? ' <span class="tag">YOU</span>' : "") +
              "</li>"
          )
          .join("") +
        "</ul>";
    }
    const html = onlineText + "|" + lobbyHtml;
    if (html !== this.lastPanelHtml) {
      this.lastPanelHtml = html;
      (panel.querySelector(".play-online") as HTMLElement).innerHTML = onlineText;
      (panel.querySelector(".play-lobby") as HTMLElement).innerHTML = lobbyHtml;
    }
    const view = session?.view();
    (panel.querySelector(".play-start") as HTMLElement).hidden = !(view?.canStartNow ?? false);
    (panel.querySelector(".play-again") as HTMLElement).hidden = !(view?.canPlayAgain ?? false);
    (panel.querySelector(".play-leave") as HTMLElement).hidden = session === null;
    // New match in multiplayer: only when it can do something (it can't restart other people's match)
    if (this.newMatchButton !== null) {
      this.newMatchButton.disabled = view !== undefined && !view.canNewMatch;
      this.newMatchButton.title =
        view === undefined
          ? "Restock the field (FLOWERs, GARDENs, NECTAR), level the HIVEs and reload the robot with 4 (C)"
          : view.canNewMatch
          ? this.session?.match.phase === "post"
            ? "Play again: back to the lobby for the next match (C / Start)"
            : "End this match and go back to the lobby for a new one (C / Start)"
          : this.session?.match.phase === "pregame"
          ? "Waiting for the match to start"
          : "Others are playing this match: New match works when it ends";
    }
  }

  private setPlayMode(mode: "solo" | "multi") {
    if (mode === this.playMode) return;
    this.playMode = mode;
    if (mode === "multi") {
      this.session = new MultiplayerSession(
        getSharedShotLabConfig(),
        () => this.config.drivetrain,
        () => this.config.robotModel,
        // A "Fixed" shooter aim counts as no turret
        () => (this.config.shooting.aim === "turret" ? this.config.turret : { rangeDeg: 0, speedDegPerSec: 0 })
      );
      // Every match played start to finish goes to the leaderboard (Leaderboard tab)
      this.session.onMatchResult = (result) => Leaderboard.get().recordMatch(result);
      this.lastEventSeen = -Infinity;
      this.lastFrameMs = null;
      this.smoother.clear();
      this.ticker = setInterval(() => this.tickMulti(), 1000 / 60);
    } else {
      if (this.ticker !== null) clearInterval(this.ticker);
      this.ticker = null;
      void this.session?.close();
      this.session = null;
      this.lastFrameMs = null;
      this.smoother.clear();
      this.resetRobot();
    }
    this.feed = [];
    this.trail = [];
    this.multiSourcesKey = "";
    this.applyFieldState();
    // Start the log over so the other robots' tracks don't linger
    if (this.recording) {
      const auto = this.autoRecording;
      this.setRecording(false);
      this.setRecording(true);
      this.autoRecording = auto;
      if (this.live || this.display3d()) {
        this.live = false;
        this.start3d();
      }
    }
    this.updatePlayPanel();
    this.STAGE.focus();
  }

  /** The other robots in the match, in slot order (index k draws as /Robots/k). */
  private otherRobots(): MatchRobot[] {
    const session = this.session;
    if (session === null) return [];
    return session.match.robots.filter((r) => r.slot !== session.mySlot);
  }

  /** Where to draw another robot: its sim state with any network correction still fading out. */
  private drawState(robot: MatchRobot): MatchRobot["state"] {
    const pose = this.smoothPoses.get(robot.id + "#" + robot.slot);
    return pose === undefined ? robot.state : { ...robot.state, x: pose.x, y: pose.y, heading: pose.heading };
  }

  /** One frame of the match: this player's sticks to their robot, the session talks to the lobby. */
  private tickMulti() {
    const session = this.session;
    if (session === null) return;
    // The tab was closed: leave the lobby
    if (!this.STAGE.isConnected) {
      this.setPlayMode("solo");
      return;
    }
    const now = performance.now();
    // Background windows tick slowly: catch up in steps of at most 50 ms (and never more than 0.25 s at once)
    let dt = this.lastFrameMs === null ? 0 : Math.min(0.25, Math.max(0, (now - this.lastFrameMs) / 1000));
    this.lastFrameMs = now;
    // Shot Lab edits (shooter, error sources) reach the match every couple of seconds
    if (now - this.lastShotConfigMs > 2000) {
      this.lastShotConfigMs = now;
      session.match.setShotConfig(getSharedShotLabConfig());
    }

    const input = this.readInput();
    const mine = this.myRobot();
    const drive = this.toDriveInput(input.up, input.left, input.turn, input.speed);
    const matchInput: MatchInput = {
      ...drive,
      fieldCentric: this.config.fieldCentric,
      intake: input.intake && !input.reverse,
      reverse: input.reverse,
      shoot: input.shoot,
      clear: this.clearMode
    };
    // A clear is a button press: pass it once, the robot keeps clearing until empty
    this.clearMode = "none";
    this.lastIntake = matchInput.intake;
    this.lastReverse = input.reverse;
    while (dt > 1e-6) {
      const h = Math.min(0.05, dt);
      session.tick(h, matchInput);
      dt -= h;
    }
    // Your robot drives the camera / HUD / log like the solo robot does. Its time is this window's own clock, so the log
    // stays monotonic (the match clock can jump to the host's)
    const after = this.myRobot() ?? mine;
    const prevTime = this.state.time;
    const frame = (now - (this.lastTickMs ?? now)) / 1000;
    this.lastTickMs = now;
    this.smoothPoses = this.smoother.update(
      new Map(this.otherRobots().map((robot) => [robot.id + "#" + robot.slot, robot.state])),
      Math.max(0, Math.min(0.25, frame))
    );
    if (after !== undefined) this.state = { ...after.state, time: prevTime + Math.max(0, Math.min(0.25, frame)) };
    else this.state = { ...this.state, time: prevTime + Math.max(0, Math.min(0.25, frame)) };

    // Feed: your robot's events and the whole field's (TIPs, periods)
    for (const event of session.match.events) {
      if (event.time <= this.lastEventSeen) continue;
      if (event.slot === -1 || event.slot === session.mySlot) {
        this.feed.unshift({ text: event.text, hit: event.good, time: this.state.time });
      }
    }
    const lastEvent = session.match.events[session.match.events.length - 1];
    if (lastEvent !== undefined) this.lastEventSeen = Math.max(this.lastEventSeen, lastEvent.time);
    // The host's clock can jump back (a new host, a new match): don't let old events reappear
    if (lastEvent !== undefined && lastEvent.time < this.lastEventSeen - 5) this.lastEventSeen = lastEvent.time;
    this.feed = this.feed.slice(0, 5);

    if (this.state.time - this.lastTrailTime > 0.05) {
      this.trail.push([this.state.x, this.state.y]);
      this.trail = this.trail.slice(-80);
      this.lastTrailTime = this.state.time;
    }

    // Roster changed: the 3D view needs sources for the other robots and the alliance rings
    const key =
      (this.myRobot()?.alliance ?? "-") +
      ":" +
      this.otherRobots()
        .map((r) => r.alliance[0] + r.model)
        .join("|");
    if (key !== this.multiSourcesKey) {
      this.multiSourcesKey = key;
      this.applyFieldState();
    }
    if (this.recording) this.recordMulti();
  }

  private lastTickMs: number | null = null;
  private lastShotConfigMs = 0;

  /** The match display's numbers for the scoreboard. */
  private makeBoard(score: MatchScore): MatchBoard {
    const session = this.session!;
    const titles: Record<string, string> = {
      pregame: "Waiting for players",
      auto: "AUTO",
      transition: "AUTO Complete",
      teleop: "TELEOP",
      post: "Match Complete"
    };
    const names = (alliance: Alliance) =>
      session.match.robots.filter((r) => r.alliance === alliance).map((r) => (r.bot ? "🤖 " : "") + r.name);
    const side = (a: MatchScore["red"]) => ({
      leavePark: a.leavePark,
      hive: a.hive,
      flower: a.flower,
      garden: a.garden,
      foul: a.foul,
      total: a.total
    });
    const wait = session.view().waitLeft;
    return {
      title: titles[score.phase] ?? "",
      clockSeconds: score.phase === "pregame" ? wait ?? 0 : score.clock,
      final: score.final,
      red: side(score.red),
      blue: side(score.blue),
      teams: { red: names("red"), blue: names("blue") }
    };
  }

  private recordMulti() {
    const session = this.session;
    if (session === null) return;
    const t = this.state.time - this.recordStart;
    if (t - this.lastRecordTime < 0.02) return;
    this.lastRecordTime = t;
    const P = DRIVE_SIM_LOG_PREFIX;
    const F = P + "/Field/";
    const log = window.log;
    const match = session.match;
    const world = match.world;
    const mine = this.myRobot();
    const s = this.state;
    log.putPose(P + "/Pose", t, { translation: simToLogTranslation([s.x, s.y]), rotation: simToLogHeading(s.heading) });
    this.putParts(P + "/Components", t, mine?.turretYaw ?? 0, mine?.solution.distance ?? 0);
    log.putNumber(P + "/Speed", t, Math.hypot(s.vx, s.vy));
    log.putNumber(P + "/Held", t, mine?.held ?? 0);
    log.putBoolean(P + "/Intake", t, this.lastIntake);
    if (mine !== undefined) {
      log.putBoolean(P + "/ShotSolutionValid", t, mine.solution.valid);
      log.putNumber(P + "/TargetDistance", t, mine.solution.distance);
      log.putNumber(P + "/Shots/Fired", t, mine.shots);
      log.putNumber(P + "/Shots/Hits", t, mine.hits);
    }
    this.otherRobots().forEach((robot, k) => {
      const r = this.drawState(robot);
      this.putParts(P + "/Robots/" + k + "/Components", t, robot.turretYaw, robot.solution.distance);
      log.putPose(P + "/Robots/" + k + "/Pose", t, {
        translation: simToLogTranslation([r.x, r.y]),
        rotation: simToLogHeading(r.heading)
      });
    });
    log.putNumber(P + "/Hive/redTips", t, world.hives[0].tips);
    log.putNumber(P + "/Hive/blueTips", t, world.hives[1].tips);
    const score = match.score();
    log.putNumber(P + "/Match/RedScore", t, score.red.total);
    log.putNumber(P + "/Match/BlueScore", t, score.blue.total);
    log.putString(P + "/Match/Phase", t, score.phase);
    const flight = match.flightPositions().map((p) => simToLogTranslation(p));
    log.putTranslation3dArray(P + "/GamePieces", t, flight);
    log.putTranslation3dArray(F + "Pollen", t, [...world.pollenLog(), ...flight]);
    log.putTranslation3dArray(
      F + "HeldPollen",
      t,
      match.robots.flatMap((robot) =>
        world.heldLog(robot.slot === session.mySlot ? s : this.drawState(robot), robot.held)
      )
    );
    log.putTranslation3dArray(F + "NectarRed", t, world.nectarLog("red"));
    log.putTranslation3dArray(F + "NectarBlue", t, world.nectarLog("blue"));
    for (const alliance of ["red", "blue"] as const) {
      const pose = world.hivePose(alliance);
      log.putPose3d(F + (alliance === "red" ? "HiveRed" : "HiveBlue"), t, pose.translation, pose.quaternion);
    }
    log.putTranslation3dArray(F + "LastShot", t, mine?.lastShotTrail ?? []);
    const nowMs = Date.now();
    if (nowMs - this.lastSidebarRefresh > 1000) {
      this.lastSidebarRefresh = nowMs;
      window.sidebar.refresh();
    }
  }

  /** The renderer command while in a match. */
  private multiCommand(): DriveSimRendererCommand {
    const session = this.session!;
    const match = session.match;
    const mine = this.myRobot();
    const s = this.state;
    const d = this.config.drivetrain;
    const alliance = this.myAlliance();
    const config = match.shotConfig(alliance);
    const solution = mine?.solution ?? { valid: false, exitSpeed: 0, turretYawDeg: 0, distance: 0 };
    const score = match.score();
    const board = this.makeBoard(score);
    const radius = config.piece.diameterM / 2;
    let field3d = this.display3d() ? this.field3d.getCommand() : null;
    if (field3d !== null) {
      const liveScore: LiveScore = {
        board,
        elapsed: match.elapsed(),
        tips: 0,
        tipPoints: 0,
        leave: false,
        park: false,
        final: score.final,
        total: 0,
        cellBalls: 0,
        shots: 0,
        alliance
      };
      // RED / BLUE over every robot instead of names
      const tags = [
        ...(mine !== undefined
          ? [{ translation: simToLogTranslation([s.x, s.y, 0]) as [number, number, number], alliance, me: true }]
          : []),
        ...this.otherRobots().map((r) => ({
          translation: simToLogTranslation([r.state.x, r.state.y, 0]) as [number, number, number],
          alliance: r.alliance,
          me: false
        }))
      ];
      field3d = { ...field3d, liveScore, tags };
    }
    const view = session.view();
    return {
      view: this.screenView(),
      field: { halfX: FTC_FIELD.halfX, halfY: FTC_FIELD.halfY },
      robot: {
        x: s.x,
        y: s.y,
        heading: s.heading,
        length: d.length,
        width: d.width,
        frameOffset: d.frameOffset ?? 0,
        vx: s.vx,
        vy: s.vy,
        drivetrain: d.type,
        turretYaw: (mine?.turretYaw ?? 0) * DEG,
        shooterOffset: config.shooter.offsetX,
        wallContact: mine?.touching ?? false
      },
      others: this.otherRobots().map((r) => ({
        x: this.drawState(r).x,
        y: this.drawState(r).y,
        heading: this.drawState(r).heading,
        alliance: r.alliance,
        name: r.name,
        bot: r.bot,
        held: r.held,
        length: r.drivetrain.length,
        width: r.drivetrain.width,
        frameOffset: r.drivetrain.frameOffset ?? 0
      })),
      match: {
        status: view.status,
        phase: score.phase,
        board,
        me: alliance,
        roster: view.roster
      },
      trail: this.trail,
      balls: match.flightPositions().map((p) => ({ x: p[0], y: p[1], z: p[2], radius })),
      rests: match.world.free.filter((p) => p.nectar === undefined).map((p) => ({ x: p.x, y: p.y, hit: false })),
      target: {
        x: config.target.x,
        y: config.target.y,
        sizeX: config.target.sizeX,
        sizeY: config.target.sizeY,
        z: config.target.z
      },
      game: this.gameLayer(match.world, alliance),
      hud: {
        speed: Math.hypot(s.vx, s.vy),
        headingDeg: s.heading / DEG,
        fieldCentric: this.config.fieldCentric,
        intake: this.lastIntake,
        reverse: this.lastReverse,
        input: this.inputSource,
        shots: mine?.shots ?? 0,
        hits: mine?.hits ?? 0,
        held: mine?.held ?? 0,
        capacity: HOLD_LIMIT,
        solution: { valid: solution.valid, exitSpeed: solution.exitSpeed, distance: solution.distance },
        aim: "turret",
        battery: isFinite(s.batteryVolts) ? s.batteryVolts : d.batteryVolts,
        wheelLoad: s.wheelLoad,
        recording: this.recording,
        recordTime: this.recording ? s.time - this.recordStart : 0,
        focused: document.activeElement === this.STAGE,
        gamepadConnected: this.gamepadConnected,
        gamepad: this.padStatus
      },
      feed: this.feed.map((f) => ({ text: f.text, hit: f.hit, age: s.time - f.time })),
      field3d,
      world: {
        tips: { red: match.world.hives[0].tips, blue: match.world.hives[1].tips },
        upCellGrams: match.world.cellLoad(alliance, match.world.upCell(alliance)).grams,
        tipGrams: TIP_GRAMS,
        flowers: [...match.world.flowers],
        floor: match.world.free.length
      },
      notice: this.notice
    };
  }

  // -------------------------------------------------------------------------------------------
  // TabController
  // -------------------------------------------------------------------------------------------

  saveState(): unknown {
    return this.config;
  }

  restoreState(state: unknown): void {
    this.config = mergeConfig(state);
    this.force2d = false;
    this.form.sync();
    this.resetRobot();
    this.fillCadSelect();
    this.applyFieldState();
  }

  refresh(): void {
    this.field3d.refresh();
  }

  newAssets(): void {
    this.field3d.newAssets();
    this.applyFieldState(); // the sim field / team CAD may have just finished loading
  }

  getActiveFields(): string[] {
    return this.display3d() ? this.field3d.getActiveFields() : [];
  }

  showTimeline(): boolean {
    return false;
  }

  private preset(): GamePreset | null {
    return getGamePreset(this.shotConfig.game.preset);
  }

  /** Field elements of the season preset, for drawing. */
  private gameLayer(
    world: TeleopWorld = this.world,
    alliance: Alliance = this.shotConfig.game.alliance
  ): DriveSimRendererCommand["game"] {
    const preset = this.preset();
    if (preset === null) return null;
    const piece = this.session !== null ? "pollen" : this.shotConfig.game.piece;
    return {
      name: preset.name + " " + preset.season,
      zones: preset.zones.map((z) => ({
        kind: z.kind,
        alliance: z.alliance,
        minX: z.minX,
        maxX: z.maxX,
        minY: z.minY,
        maxY: z.maxY
      })),
      frame: preset.frame,
      legs: preset.obstacles,
      hives: preset.hives.map((h) => ({ alliance: h.alliance, x: h.x, y: h.y })),
      cells: preset.cells.map((c) => {
        // The HIVEs tip for real now: a CELL is up when its bar is tipped that way
        const up = world.upCell(c.alliance) === c.hiveCell;
        return {
          alliance: c.alliance,
          x: c.x,
          y: c.y,
          sizeX: c.sizeX,
          sizeY: c.sizeY,
          up,
          active: c.alliance === alliance && up,
          facing:
            c.mouth !== undefined
              ? ([c.mouth.normal[0], c.mouth.normal[1]].map(
                  (v) => v / (Math.hypot(c.mouth!.normal[0], c.mouth!.normal[1]) || 1)
                ) as [number, number])
              : null
        };
      }),
      flowers: preset.flowers.map((f) => ({ x: f.x, y: f.y, diameter: f.sizeX })),
      alliance,
      pieceColor:
        piece === "nectar"
          ? alliance === "red"
            ? "#e5484d"
            : "#3b82f6"
          : preset.pieces.find((p) => p.id === piece)?.color ?? "#f2c94c"
    };
  }

  getCommand(): DriveSimRendererCommand {
    this.lastCommandMs = Date.now();
    if (this.display3d()) this.start3d();
    this.step();
    if (Date.now() - this.lastPanelUpdate > 250) this.updatePlayPanel();
    if (this.session !== null) return this.multiCommand();
    const s = this.state;
    const d = this.config.drivetrain;
    const t = this.shotConfig.target;
    const radius = this.shotConfig.piece.diameterM / 2;
    const alliance = this.shotConfig.game.alliance;
    return {
      view: this.screenView(),
      field: { halfX: FTC_FIELD.halfX, halfY: FTC_FIELD.halfY },
      robot: {
        x: s.x,
        y: s.y,
        heading: s.heading,
        length: d.length,
        width: d.width,
        frameOffset: d.frameOffset ?? 0,
        vx: s.vx,
        vy: s.vy,
        drivetrain: d.type,
        turretYaw:
          (this.shootingOptions().aim === "turret" ? this.turretYaw : this.shotConfig.shooter.turretYawDeg) * DEG,
        shooterOffset: this.shotConfig.shooter.offsetX,
        wallContact: s.wallContact
      },
      trail: this.trail,
      balls: this.flightPositions().map((p) => ({ x: p[0], y: p[1], z: p[2], radius })),
      rests: this.world.free.filter((p) => p.nectar === undefined).map((p) => ({ x: p.x, y: p.y, hit: false })),
      target: { x: t.x, y: t.y, sizeX: t.sizeX, sizeY: t.sizeY, z: t.z },
      game: this.gameLayer(),
      hud: {
        speed: Math.hypot(s.vx, s.vy),
        headingDeg: s.heading / DEG,
        fieldCentric: this.config.fieldCentric,
        intake: this.lastIntake,
        reverse: this.lastReverse,
        input: this.inputSource,
        shots: this.shotCount,
        hits: this.hitCount,
        held: this.world.held,
        capacity: HOLD_LIMIT,
        solution: { valid: this.solution.valid, exitSpeed: this.solution.exitSpeed, distance: this.solution.distance },
        aim: this.shootingOptions().aim as AimMode,
        battery: isFinite(s.batteryVolts) ? s.batteryVolts : d.batteryVolts,
        wheelLoad: s.wheelLoad,
        recording: this.recording,
        recordTime: this.recording ? s.time - this.recordStart : 0,
        focused: document.activeElement === this.STAGE,
        gamepadConnected: this.gamepadConnected,
        gamepad: this.padStatus
      },
      feed: this.feed.map((f) => ({ text: f.text, hit: f.hit, age: s.time - f.time })),
      others: [],
      match: null,
      field3d: this.display3d() ? this.field3d.getCommand() : null,
      world: {
        tips: { red: this.world.hives[0].tips, blue: this.world.hives[1].tips },
        upCellGrams: this.world.cellLoad(alliance, this.world.upCell(alliance)).grams,
        tipGrams: TIP_GRAMS,
        flowers: [...this.world.flowers],
        floor: this.world.free.length
      },
      notice: this.notice
    };
  }
}

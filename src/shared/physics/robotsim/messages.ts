// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Messages between the Drive Sim tab and the process that runs the robot (src/main/robotSim). */

import type { RobotSetup } from "./RobotSetup";
import type { RobotSimView } from "./RobotSim";

export type StartPose = { x: number; y: number; headingDeg: number };

export type OpModeInfo = { name: string; group: string; auto: boolean; cls: string };

export type ToSim =
  | { t: "project"; folder: string }
  | { t: "readConfig"; path: string }
  | { t: "setup"; setup: RobotSetup; start: StartPose }
  /** Builds the project and loads it (also after a setup change: the code finds its hardware when it loads). */
  | { t: "build" }
  | { t: "init"; cls: string; name: string }
  | { t: "start" }
  | { t: "stop" }
  /** Both controllers in the order Runner.gamepad reads (sticks, buttons as numbers, type). */
  | { t: "pad"; a: number[]; b: number[] }
  | { t: "jog"; device: string; value: number | null }
  | { t: "newMatch" }
  | { t: "place"; start: StartPose }
  | { t: "run"; on: boolean }
  | { t: "unload" };

export type FromSim =
  | { t: "project"; folder: string; name: string; configs: { name: string; path: string }[] }
  | { t: "config"; name: string; xml: string }
  | { t: "status"; s: "off" | "building" | "starting" | "ready" | "error"; text: string; detail?: string }
  | { t: "ready"; ops: OpModeInfo[]; devices: string[] }
  | { t: "state"; s: "init" | "running" | "stopped"; name: string; err?: string; stack?: string }
  | { t: "tel"; lines: string[] }
  | { t: "log"; lv: number; tag: string; s: string }
  | { t: "view"; v: RobotSimView };

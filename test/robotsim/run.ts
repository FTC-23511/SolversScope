// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Runs a real robot project's TeleOp in the Drive Sim without the app and prints what the robot did:
 *   npm run test:robotsim -- <project folder> [OpMode name]
 * Presses: at START + 1 s left stick up for 1 s, then what TEST_PADS (JSON: [[seconds, {index: value}], ...]) says.
 */

import fs from "fs";
import os from "os";
import path from "path";
import { RobotSimHost } from "../../src/main/robotSim/RobotSimHost";
import { mergeSetup } from "../../src/shared/physics/robotsim/RobotSetup";
import type { RobotSimView } from "../../src/shared/physics/robotsim/RobotSim";
import { teamRobot } from "../../src/shared/physics/robotsim/TeamRobot";

const [folder, wanted = "FullTeleOp"] = process.argv.slice(2);
const cache = process.env.SIM_CACHE ?? fs.mkdtempSync(path.join(os.tmpdir(), "robotsim-"));
const script: [number, Record<number, number>][] = JSON.parse(process.env.TEST_PADS ?? '[[1,{"1":-1}],[2,{}]]');
const length = Number(process.env.TEST_SECONDS ?? 5);
// TEST_SETUP: a setup saved with the Hardware page's "Save setup" (default: the team robot)
const setup = process.env.TEST_SETUP
  ? mergeSetup(JSON.parse(fs.readFileSync(process.env.TEST_SETUP, "utf-8")))
  : teamRobot();
// TEST_START: "x,y,heading" (m, m, deg)
const [x, y, headingDeg] = (process.env.TEST_START ?? "-1.5,-0.3,0").split(",").map(Number);
const start = { x, y, headingDeg };
const names = new Map(setup.mechanisms.map((m) => [m.id, m.name]));

let view: RobotSimView | null = null;
let telemetry: string[] = [];
let ok = false;
const begin = Date.now();
const at = () => ((Date.now() - begin) / 1000).toFixed(1) + "s";

const host = new RobotSimHost(path.resolve("simRuntime"), cache, (m) => {
  if (m.t === "view") view = m.v;
  else if (m.t === "tel") telemetry = m.lines;
  else if (m.t === "log") {
    if (m.lv >= 6 || process.env.V) console.log(at(), "LOG", m.tag, m.s.slice(0, 600));
  } else if (m.t === "status") {
    console.log(at(), m.s, m.text, m.detail ?? "");
    if (m.s === "error") finish(1);
  } else if (m.t === "ready") {
    const op = m.ops.find((o) => o.name === wanted || o.cls.endsWith("." + wanted));
    if (op === undefined) {
      console.log("No OpMode named", wanted, "in", m.ops.map((o) => o.name).join(", "));
      return finish(1);
    }
    host.handle({ t: "init", cls: op.cls, name: op.name });
    setTimeout(() => host.handle({ t: "start" }), Number(process.env.TEST_INIT ?? 3) * 1000);
  } else if (m.t === "state") {
    console.log(at(), "OpMode", m.s, m.err ?? "", m.stack?.slice(0, 1500) ?? "");
    if (m.s === "running") drive();
    if (m.s === "stopped") finish(m.err === undefined && ok ? 0 : 1);
  }
});

function drive() {
  for (const [seconds, pressed] of script) {
    setTimeout(() => {
      const a = Array(23).fill(0);
      for (const [k, v] of Object.entries(pressed)) a[Number(k)] = v;
      host.handle({ t: "pad", a, b: Array(23).fill(0) });
    }, seconds * 1000);
  }
  const report = setInterval(() => print(), Number(process.env.TEST_EVERY ?? 0.5) * 1000);
  setTimeout(() => {
    clearInterval(report);
    ok = true;
    console.log(telemetry.join("\n"));
    host.handle({ t: "stop" });
  }, length * 1000);
}

function print() {
  if (view === null) return;
  const v = view;
  const f = (x: number, n = 2) => x.toFixed(n);
  console.log(
    at(),
    "pose",
    v.pose.map((p) => f(p)).join(","),
    "speed",
    v.speed.map((p) => f(p)).join(","),
    f(v.volts, 1) + "V",
    f(v.amps, 1) + "A held",
    v.held.length,
    "fired",
    v.fired,
    "scored",
    v.scored,
    "exit",
    f(v.exitSpeed, 1),
    "|",
    Object.entries(v.mech)
      .filter(([id]) => !id.startsWith("wheel"))
      .map(([id, [q, w]]) => names.get(id) + " " + f(Math.abs(q) > 1000 ? 0 : q, 1) + "/" + f(w, 0))
      .join(" ; ")
  );
}

function finish(code: number) {
  host.dispose();
  setTimeout(() => process.exit(code), 300);
}

host.handle({ t: "project", folder });
host.handle({ t: "setup", setup, start });
host.handle({ t: "run", on: true });
host.handle({ t: "build" });
setTimeout(() => finish(1), 110000);

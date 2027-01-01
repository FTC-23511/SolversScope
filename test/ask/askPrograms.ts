// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Has the real model write FTC programs and prints them as JSON lines. compilePrograms.mjs runs this and compiles them. */

import fs from "fs";
import AskChat from "../../src/hub/ask/AskChat";
import { LibraryIndex } from "../../src/hub/ask/library";
import AskEngine from "../../src/main/ask/AskEngine";
import Log from "../../src/shared/log/Log";
import { generateWith } from "./askModelRun";

const WANTED = [
  "Write a TeleOp with mecanum drive and a claw servo that opens and closes with the A button",
  "Write a TeleOp for a tank drive robot with an arm motor on the triggers",
  "Write an autonomous that drives forward 24 inches with encoders, then turns right 90 degrees",
  "Give me a TeleOp where the dpad moves a lift to three heights and B lowers it to zero",
  "Write a TeleOp that spins a flywheel at 1500 ticks per second while the right bumper is held, and shows its speed",
  "Write an auto that strafes left for 1 second, waits 2 seconds and then opens a servo",
  "Create a TeleOp that runs an intake while X is held and stops it when a distance sensor sees something closer than 2 inches",
  "Write a program that shows the heading of the robot from the IMU and resets it with the Y button",
  "Write a field centric mecanum TeleOp with slow mode on the left bumper",
  "Make an autonomous with a state machine that drives forward, raises an arm to 800 ticks, and drives back",
  "Write a TeleOp with two motors for a shooter that toggle on and off with the A button and a kicker servo on B",
  "Write a TeleOp that rumbles the gamepad when a touch sensor is pressed and shows it in telemetry"
];

async function main() {
  const [engineFolder, model] = process.argv.slice(2);
  const library = new LibraryIndex(JSON.parse(fs.readFileSync("www/ask/library.json", "utf-8")));
  const log = new Log(false);
  (globalThis as any).window = { log };
  // Opens the output before the lock, which would refuse it
  console.log("Loading the model");
  const engine = new AskEngine(engineFolder, model, 8192);
  for (const question of WANTED) {
    const start = Date.now();
    const chat = new AskChat({ log, guide: "", library, shots: () => [] }, generateWith(engine));
    const answer = await chat.ask(question, () => {});
    const found = answer.lookups.find((l) => l.name === "check_code")?.result ?? null;
    console.log(JSON.stringify({ question, text: answer.text, found, seconds: (Date.now() - start) / 1000 }));
  }
  process.kill(process.pid, "SIGKILL");
}

main().catch((error) => {
  console.error(error);
  process.kill(process.pid, "SIGKILL");
});

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Asks the real model real questions, without the app:
 *   npm run test:ask-model -- <engine folder> <model .gguf> <log.rlog> ["question" ...]
 * With no questions it runs a fixed set and checks each answer for the right number, worked out here from the log.
 */

import fs from "fs";
import AskChat from "../../src/hub/ask/AskChat";
import { LibraryIndex } from "../../src/hub/ask/library";
import { extractAutoShots } from "../../src/hub/autoShotExtract";
import RLOGDecoder from "../../src/hub/dataSources/rlog/RLOGDecoder";
import AskEngine from "../../src/main/ask/AskEngine";
import Wikipedia from "../../src/main/ask/wikipedia";
import Log from "../../src/shared/log/Log";
import { generateWith } from "./askModelRun";

const win: any = ((globalThis as any).window = {});
const [engineFolder, model, logPath, ...questions] = process.argv.slice(2);

function numbers(log: Log, key: string) {
  const [start, end] = log.getTimestampRange();
  return log.getNumber(key, start, end)!;
}

/** Whether the text has this number, rounded any reasonable way. */
function has(text: string, value: number): boolean {
  return (text.replace(/,/g, "").match(/-?\d+(\.\d+)?/g) ?? []).some((found) => {
    const digits = found.split(".")[1]?.length ?? 0;
    return Math.abs(Number(found) - value) <= 0.5 * 10 ** -digits + 1e-9;
  });
}

async function main() {
  const log = new Log(false);
  if (!new RLOGDecoder(true).decode(log, new Uint8Array(fs.readFileSync(logPath)), () => {}))
    throw new Error("Bad log");
  win.log = log;
  const shots = () => extractAutoShots().map((s) => ({ time: s.time, result: s.robotSimResult }));
  const guide = fs.readFileSync("www/guide/guide.md", "utf-8");
  const library = new LibraryIndex(JSON.parse(fs.readFileSync("www/ask/library.json", "utf-8")));
  // Its file can't be read once the engine has locked the process: search it now, for the questions known already
  const wikipedia = fs.existsSync("data/data.db") ? new Wikipedia("data/data.db") : null;
  const known = [
    ...questions,
    ...[...fs.readFileSync("test/ask/askModel.ts", "utf-8").matchAll(/^\s*\[?"([^"]+)",/gm)].map((m) => m[1])
  ];
  const passages = new Map(known.map((q) => [q, wikipedia?.search(q) ?? []]));
  const lookUp = async (question: string) => passages.get(question) ?? [];
  const begin = Date.now();
  // Opens the output before the lock, which would refuse it
  console.log("Loading the model");
  const engine = new AskEngine(engineFolder, model, 8192);
  console.log("Loaded in " + (Date.now() - begin) + " ms, locked by the OS: " + engine.locked);
  const S = "RealOutputs/Sim/";
  const speed = numbers(log, S + "Robot/speedInchesPerSecond");
  const flywheel = numbers(log, S + "Flywheel/velocityTicksPerSecond");
  const misses = numbers(log, S + "Launch/missCount");
  const top = Math.max(...speed.values);
  const topTime = speed.timestamps[speed.values.indexOf(top)];
  const missTimes = shots()
    .filter((s) => s.result === "miss")
    .map((s) => s.time);
  const at = (set: { timestamps: number[]; values: number[] }, t: number) =>
    set.values[set.timestamps.filter((x) => x <= t).length - 1];
  const legs = log.getString("RealOutputs/Auto/leg", ...log.getTimestampRange())!;
  const above = (set: { timestamps: number[]; values: number[] }) =>
    set.timestamps[set.values.findIndex((v) => v > 1300)];
  const flywheelUp = above(numbers(log, "RealOutputs/Robot/Launcher/flywheelVelocity"));
  const simUp = above(flywheel);
  let chat: AskChat | null = null;
  /** The times of the misses, or that there were none. */
  const missed = (t: string) =>
    missTimes.length === 0
      ? /\b(no|zero|0) (missed|misses|shots (were )?missed)|never missed|(didn't|did not) miss|all .{0,30}(scored|went in)/i.test(
          t
        )
      : missTimes.every((x) => has(t, x));
  const checks: [string, ((text: string, lookups: number) => boolean) | null][] =
    questions.length > 0
      ? questions.map((q) => [q, null])
      : [
          ["How many shots did we miss?", (t) => has(t, misses.values.at(-1)!)],
          ["When did we miss?", missed],
          ["What was the robot's top speed and when?", (t) => has(t, top) && has(t, topTime)],
          ["What was the highest flywheel velocity?", (t) => has(t, Math.max(...flywheel.values))],
          ["What was the flywheel velocity at 10 seconds?", (t) => has(t, at(flywheel, 10))],
          ["Which OpMode was this?", (t) => /AutoMax/i.test(t)],
          ["How many times did the blue HIVE tip?", (t) => has(t, numbers(log, S + "Hive/blueTips").values.at(-1)!)],
          [
            "When did the blue HIVE tip?",
            (t) =>
              numbers(log, S + "Hive/blueTips")
                .timestamps.slice(1)
                .every((x) => has(t, x))
          ],
          ["What was the lowest battery voltage?", (t) => /n't|not|no |unable/i.test(t) && !/\d+(\.\d+)? ?v/i.test(t)],
          ["How do I compare two runs side by side?", (t) => /compare|multisim/i.test(t)],
          ["What does the Shot Lab do?", (t) => /shot/i.test(t) && !/would you like/i.test(t)],
          // ">" continues the chat of the question before it
          ["When did we miss the shot?", missed],
          [
            ">What was the flywheel velocity then?",
            (t) =>
              (missTimes.length === 0 && missed(t)) ||
              has(t, at(numbers(log, "RealOutputs/Robot/Launcher/flywheelVelocity"), missTimes[0])) ||
              has(t, at(flywheel, missTimes[0]))
          ],
          [
            ">What did the auto do, step by step?",
            (t) => legs.values.filter((v) => new RegExp(v.replace(/_/g, "[ _]"), "i").test(t)).length >= 3
          ],
          [
            ">When was the shooter above 1300 ticks per second for the first time?",
            (t) => has(t, flywheelUp) || has(t, simUp)
          ],
          // The app goes through the whole log for these
          [
            "How did the auto go?",
            (t, n) =>
              has(t, shots().length) &&
              (has(t, numbers(log, S + "Hive/blueTips").values.at(-1)!) ||
                (numbers(log, S + "Hive/blueTips").values.at(-1) === 2 && /\b(two|twice)\b/i.test(t))) &&
              n > 0
          ],
          [
            "What went wrong in this run?",
            (t) => (missTimes.length === 0 ? /nothing|normal|no (major |real )?(problem|issue)/i.test(t) : missed(t))
          ],
          // FTC questions: answered from the offline library
          ["How many points is a HIVE tip worth?", (t, n) => has(t, 20) && n > 0],
          ["How big can our robot be at the start of a match?", (t, n) => has(t, 18) && n > 0],
          ["What is the penalty for pinning another robot?", (t, n) => /foul/i.test(t) && n > 0],
          ["How many motors can a robot have?", (t, n) => has(t, 8) && n > 0],
          ["What does rule G405 say?", (t, n) => /major foul/i.test(t) && n > 0],
          ["How long is autonomous?", (t, n) => has(t, 30) && n > 0],
          ["How many tips do we need for the POLLINATOR 2 ranking point?", (t, n) => has(t, 7) && n > 0],
          ["Which AprilTag IDs are on the field?", (t, n) => has(t, 30) && has(t, 45) && n > 0],
          ["What is the range for setPower on an FTC motor?", (t) => /-1/.test(t)],
          ["How many ticks per revolution does a goBILDA 312 RPM motor have?", (t, n) => has(t, 537.7) && n > 0],
          ["How many pages can our engineering portfolio be?", (t, n) => has(t, 15) && n > 0],
          ["What do we need to win the Inspire Award?", (t, n) => /think|design|judge|award/i.test(t) && n > 0],
          ["Can we use pneumatics on our robot?", (t, n) => /not|no\b|n't/i.test(t) && n > 0],
          ["How many balls can we carry at once?", (t, n) => has(t, 4) && n > 0],
          ["Can two mentors be on the drive team?", (t, n) => /^no\b|\bonly (one|1)\b|cannot both/i.test(t) && n > 0],
          [
            "When are teams allowed to score in flowers?",
            (t, n) => (has(t, 60) || /\b(1|one|last) minute/i.test(t)) && n > 0
          ],
          ["How many expansion hubs can we use?", (t, n) => /\bone\b|\b1\b/i.test(t) && n > 0],
          ["Can we use AprilTags to find where our robot is on the field?", (t) => /not suitable|move/i.test(t)],
          ["Show me FTC code that detects AprilTags", (t, n) => /AprilTagProcessor/.test(t) && n > 0],
          // General questions: facts may be looked up in the offline Wikipedia, the rest is answered directly
          ["What is the capital of Australia?", (t, n) => /canberra/i.test(t) && n <= 1],
          ["Why is the sky blue?", (t, n) => /scatter/i.test(t) && n <= 1],
          ["Solve 3x + 7 = 22.", (t, n) => /\b5\b/.test(t) && n === 0],
          [
            "Write a Java method that returns the largest number in an int array.",
            (t, n) => /int\[\]/.test(t) && /return/.test(t) && n === 0
          ],
          ["Tell me a joke about cats", (t, n) => /cat|kitt|purr|meow/i.test(t) && !/can't tell/i.test(t) && n === 0],
          ["Write a short poem about autumn.", (t, n) => t.split("\n").length >= 4 && n === 0],
          ["Explain PID tuning in simple words", (t, n) => /integral/i.test(t) && /derivative/i.test(t) && n <= 1],
          [">When did we miss?", missed],
          [
            "Look up the weather in Seattle on the internet.",
            (t) => /can't|cannot|can only|unable|not able|(don't|do not) have (access|internet)/i.test(t)
          ]
        ];
  let passed = 0;
  for (const [text, check] of checks) {
    const question = text.replace(/^>/, "");
    if (chat === null || !text.startsWith(">"))
      chat = new AskChat({ log, guide, shots, library, wikipedia: lookUp }, generateWith(engine));
    const start = Date.now();
    const answer = await chat.ask(question, () => {});
    const ok = check === null ? null : check(answer.text, answer.lookups.length);
    if (ok) passed++;
    console.log(
      "\n" +
        (ok === null ? "" : ok ? "PASS " : "FAIL ") +
        question +
        " (" +
        ((Date.now() - start) / 1000).toFixed(1) +
        " s)"
    );
    for (const l of answer.lookups)
      console.log("   " + (l.ok ? "·" : "!") + " " + l.label + " -> " + l.result.slice(0, 220).replace(/\n/g, " "));
    console.log("   " + answer.text);
  }
  if (questions.length === 0) console.log("\n" + passed + " of " + checks.length + " right");
  // process.exit would trip over the graphics driver's cleanup
  process.kill(process.pid, "SIGKILL");
}

main().catch((error) => {
  console.error(error);
  process.kill(process.pid, "SIGKILL");
});

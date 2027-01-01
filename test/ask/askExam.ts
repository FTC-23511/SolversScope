// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Asks the real model the questions in exam.json and checks each answer:
 *   npm run test:ask-exam -- <engine folder> <model .gguf> [set,set...] [text|text...]
 * The default sets are tune,fresh,build,general,reasoning,multistep. With texts, only the questions that contain one of them.
 * The sets "rules", "typos", "unknown" (no answer in the library) and "chats" (questions that follow each other) are newer and
 * harder. Adjust Ask on those. Keep "final", "rulesFinal" and "reasoningFinal" for the last check: their questions and answers stay hidden here.
 */

import fs from "fs";
import AskChat from "../../src/hub/ask/AskChat";
import { LibraryIndex } from "../../src/hub/ask/library";
import AskEngine from "../../src/main/ask/AskEngine";
import Wikipedia from "../../src/main/ask/wikipedia";
import Log from "../../src/shared/log/Log";
import { generateWith } from "./askModelRun";

async function main() {
  const [engineFolder, model, wanted, only] = process.argv.slice(2);
  const file: { [set: string]: string[][] | string[][][] } = JSON.parse(fs.readFileSync("test/ask/exam.json", "utf-8"));
  /** Each set as chats: most have one question. */
  const exam = Object.fromEntries(
    Object.entries(file).map(([set, list]) => [
      set,
      list
        .map((item) => (Array.isArray(item[0]) ? item : [item]) as string[][])
        .filter((chat) => only === undefined || chat.some(([q]) => only.split("|").some((text) => q.includes(text))))
    ])
  );
  const sets = (wanted ?? "tune,fresh,build,general,reasoning,multistep").split(",");
  const missing = sets.filter((set) => exam[set] === undefined);
  if (missing.length > 0) throw new Error("No such set: " + missing.join(", "));
  const library = new LibraryIndex(JSON.parse(fs.readFileSync("www/ask/library.json", "utf-8")));
  // Read before the lock: afterwards the process can't open files
  const wikipedia = new Wikipedia("data/data.db");
  const passages = new Map(sets.flatMap((set) => exam[set].flat()).map(([q]) => [q, wikipedia.search(q)]));
  const log = new Log(false);
  (globalThis as any).window = { log };
  console.log("Loading the model");
  const engine = new AskEngine(engineFolder, model, 8192);
  for (const set of sets) {
    const hidden = /final/i.test(set);
    let right = 0;
    let slowest = 0;
    let again = 0;
    const begin = Date.now();
    const questions = exam[set].flatMap((chat) => chat.map((item, i) => ({ item, isFirst: i === 0 })));
    let chat: AskChat | null = null;
    for (const { item, isFirst } of questions) {
      const [question, ...patterns] = item;
      const start = Date.now();
      if (isFirst || chat === null)
        chat = new AskChat(
          // A follow-up is looked up together with the question before it
          {
            log,
            guide: "",
            library,
            shots: () => [],
            wikipedia: async (q) =>
              passages.get(q) ?? passages.get([...passages.keys()].find((k) => q.endsWith(k)) ?? "") ?? []
          },
          generateWith(engine)
        );
      const answer = await chat.ask(question, () => {});
      const seconds = (Date.now() - start) / 1000;
      slowest = Math.max(slowest, seconds);
      const ok = patterns.every((p) => new RegExp(p, "i").test(answer.text));
      if (ok) right++;
      const checked = answer.lookups.some((l) => l.name === "check_answer");
      if (checked) again++;
      if (hidden) continue;
      console.log(
        (ok ? "PASS " : "FAIL ") +
          set +
          ": " +
          question +
          " (" +
          seconds.toFixed(1) +
          " s)" +
          (checked ? " asked again" : "")
      );
      for (const l of answer.lookups) if (l.name === "check_answer") console.log("     " + l.result);
      if (!ok) {
        console.log("     looked in: " + (answer.lookups.map((l) => l.name).join(", ") || "nothing"));
        console.log("     " + answer.text.replace(/\s+/g, " ").slice(0, 500));
      }
    }
    const average = (Date.now() - begin) / 1000 / questions.length;
    console.log(
      `== ${set}: ${right} of ${questions.length} right, average ${average.toFixed(1)} s, slowest ${slowest.toFixed(
        1
      )} s, asked again ${again} times`
    );
  }
  // process.exit would trip over the graphics driver's cleanup
  process.kill(process.pid, "SIGKILL");
}

main().catch((error) => {
  console.error(error);
  process.kill(process.pid, "SIGKILL");
});

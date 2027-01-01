// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * How often the FTC library's search finds the answer, without the model (seconds, so run it first after changing the search):
 *   npm run test:ask-search
 * Counts the exam questions whose expected numbers and words are in what the model would get to read ("read"), and in the
 * first 12 sections. Only a rough measure: a yes or no isn't in the text, so those questions are left out.
 */

import fs from "fs";
import { isFtcQuestion, LibraryIndex } from "../../src/hub/ask/library";

const READ = 4;
const exam: { [set: string]: string[][] } = JSON.parse(fs.readFileSync("test/ask/exam.json", "utf-8"));
const library = new LibraryIndex(JSON.parse(fs.readFileSync("www/ask/library.json", "utf-8")));

for (const set of ["tune", "fresh", "build", "rules", "typos", "final", "rulesFinal"]) {
  const hidden = /final/i.test(set);
  let asked = 0;
  let read = 0;
  let near = 0;
  let missedFtc = 0;
  for (const [typed, ...patterns] of exam[set]) {
    const question = library.spell(typed);
    if (!isFtcQuestion(question, library)) {
      missedFtc++;
      if (!hidden) console.log("NOT SEARCHED " + set + ": " + question);
    }
    // Patterns for a yes or no match nearly any text
    const facts = patterns.filter((p) => !/\^|allowed|\\bno\\b|\bnot\b|n't/.test(p));
    if (facts.length === 0) continue;
    asked++;
    const found = library.search(question, 12).map((s) => s.title + "\n" + s.text);
    const has = (count: number) => facts.every((p) => new RegExp(p, "i").test(found.slice(0, count).join("\n")));
    if (has(READ)) read++;
    else if (!hidden) {
      const at = found.findIndex((_, i) => has(i + 1));
      console.log((at < 0 ? "NOT FOUND " : "FOUND AT " + (at + 1) + " ") + set + ": " + question);
      found.slice(0, READ).forEach((text) => console.log("      " + text.split("\n")[0]));
    }
    if (has(12)) near++;
  }
  console.log(`== ${set}: ${read} of ${asked} read, ${near} in the first 12, ${missedFtc} not searched at all`);
}

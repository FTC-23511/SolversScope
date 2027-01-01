// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Has the Ask model write, for each section of the rules sheet and the basics page, the questions a student would ask that
 * it answers. The search matches questions against these, because students don't use the manual's words:
 *   npm run ask:questions -- <engine folder> <model .gguf>
 * Fills tools/ask/library/questions.json; sections whose text hasn't changed are kept. Then run ask:library.
 */

import crypto from "crypto";
import fs from "fs";
import AskEngine from "../../src/main/ask/AskEngine";

const [engineFolder, model] = process.argv.slice(2);
const FILE = "tools/ask/library/questions.json";
const library = JSON.parse(fs.readFileSync("www/ask/library.json", "utf-8"));
const old = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf-8")) : {};
// The engine's lock refuses new files, so this one is opened first
const out = fs.openSync(FILE + ".new", "w");
const done: { [id: string]: string[] } = {};
console.log("Loading the model");

async function main() {
  const engine = new AskEngine(engineFolder, model, 4096);
  const sections = library.sections.filter((s: any) => ["rules", "basics", "tools", "java"].includes(s.source));
  let written = 0;
  for (const { title, text } of sections) {
    const id = crypto
      .createHash("sha256")
      .update(title + text)
      .digest("hex")
      .slice(0, 16);
    if (old[id] !== undefined) {
      done[id] = old[id];
      continue;
    }
    const prompt =
      "<|im_start|>system\nYou help students on an FTC robotics team find rules. They ask in short everyday words, not the words of the manual.<|im_end|>\n" +
      "<|im_start|>user\nHere is a section:\n" +
      title +
      "\n" +
      text +
      "\n\nWrite 7 different short questions a student would ask that this section answers. Use simple everyday words and synonyms instead of the section's own terms. Cover its different facts. Only the questions, one per line.<|im_end|>\n<|im_start|>assistant\n<think></think>";
    const { text: answer } = await engine.generate(
      prompt,
      200,
      () => {},
      () => false
    );
    done[id] = answer
      .split("\n")
      .map((line) =>
        line
          .replace(/^[\s\d.*-]+/, "")
          .replace(/\*\*/g, "")
          .trim()
      )
      .filter((line) => line.length > 8 && line.length < 160 && line.endsWith("?"));
    if (++written % 40 === 0) console.log(written + " written");
  }
  fs.writeSync(out, JSON.stringify(done, null, 1));
  console.log("done: " + Object.keys(done).length + " sections, " + written + " new");
  process.kill(process.pid, "SIGKILL");
}

main().catch((error) => {
  console.error(error);
  process.kill(process.pid, "SIGKILL");
});

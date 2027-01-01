// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * How many FTC programs that Ask writes compile, with the real compiler and SDK (about 6 minutes):
 *   npm run test:ask-programs -- <engine folder> <model .gguf> <JDK bin folder> <SDK .jar> ...
 * The jars are the same as for `npm run ask:sdk` (tools/ask/buildSdkNames.mjs). Compiling isn't doing what was asked: read them too.
 */

import { spawn, spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const [engine, model, bin, ...jars] = process.argv.slice(2);
if (jars.length === 0)
  throw new Error("Usage: npm run test:ask-programs -- <engine> <model> <JDK bin folder> <jar> ...");
const bundle = process.env.ASK_PROGRAMS ?? "bundles/test-ask-programs.mjs";
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ask-programs-"));
let count = 0;
let compiled = 0;
let rewritten = 0;

function compile(answer) {
  count++;
  if (answer.found !== null) rewritten++;
  const code = /```(?:java)?[ \t]*\n([\s\S]*?)\n```/.exec(answer.text)?.[1];
  const name = /\bpublic class (\w+)/.exec(code ?? "")?.[1];
  let errors = "no program in the answer";
  if (name !== undefined) {
    const own = path.join(folder, String(count));
    fs.mkdirSync(own);
    const file = path.join(own, name + ".java");
    fs.writeFileSync(file, code);
    const args = ["-proc:none", "-nowarn", "-d", own, "-cp", jars.join(path.delimiter), file];
    const run = spawnSync(path.join(bin, "javac"), args, { encoding: "utf-8" });
    errors = run.status === 0 ? "" : run.stderr;
  }
  if (errors === "") compiled++;
  console.log((errors === "" ? "PASS " : "FAIL ") + answer.question + " (" + answer.seconds.toFixed(0) + " s)");
  if (answer.found !== null) console.log("     found and sent back: " + answer.found.replace(/\n/g, " "));
  if (errors !== "") console.log(errors.replace(/^\S*\//gm, "     ").trimEnd());
}

const child = spawn(process.execPath, [bundle, engine, model], { stdio: ["ignore", "pipe", "ignore"] });
let waiting = "";
child.stdout.on("data", (data) => {
  waiting += data;
  const lines = waiting.split("\n");
  waiting = lines.pop();
  lines.filter((line) => line.startsWith("{")).forEach((line) => compile(JSON.parse(line)));
});
child.on("close", () => {
  console.log(`== ${compiled} of ${count} compile, ${rewritten} were sent back once. The programs are in ${folder}`);
  process.exit(count === 0 ? 1 : 0);
});

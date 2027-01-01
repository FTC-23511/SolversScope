// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Writes src/hub/ask/sdkNames.json: the names of the FTC SDK's classes, methods and fields that a program can use, so that
 * Ask can check its code without a compiler. Run it again when the SDK's version changes:
 *   npm run ask:sdk -- <JDK bin folder> <RobotCore .jar> <Hardware .jar> <Vision .jar> ...
 * (Android Studio has the first in jbr/Contents/Home/bin; Gradle keeps the jars in ~/.gradle/caches, named *-api.jar.)
 */

import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

const [bin, ...jars] = process.argv.slice(2);
if (jars.length === 0) throw new Error("Usage: npm run ask:sdk -- <JDK bin folder> <jar> ...");

/** What `fixFtcCode` can import (ftcCode.ts). Java's own classes aren't in the SDK's files. */
const code = fs.readFileSync("src/hub/ask/ftcCode.ts", "utf-8");
const listed = [...code.matchAll(/^\s{2}"([\w.]+)":\s*"([\w ]+)"/gm)].flatMap(([, from, names]) =>
  names.split(" ").map((name) => from + "." + name)
);
if (listed.length < 40) throw new Error("PACKAGES in ftcCode.ts looks different now: found " + listed.length);

const javap = (name) => {
  try {
    return execFileSync(path.join(bin, "javap"), ["-cp", jars.join(path.delimiter), "-protected", name], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"]
    });
  } catch {
    return null;
  }
};
const short = (type) => type.replace(/<.*>/g, "").split(".").pop().replace(/\$/g, ".");
/** Commas inside < > don't separate parameters. */
const count = (list) => {
  const plain = list.replace(/<[^()]*>/g, "").trim();
  return plain === "" ? 0 : plain.split(",").length;
};

const files = jars.flatMap((jar) =>
  execFileSync("unzip", ["-Z1", jar], { encoding: "utf-8", maxBuffer: 1e8 }).split("\n")
);

const classes = {};
const queue = [...listed];
const missing = [];
const seen = new Set();
while (queue.length > 0) {
  const full = queue.shift();
  if (seen.has(full)) continue;
  seen.add(full);
  const text = javap(full);
  if (text === null) {
    if (listed.includes(full)) missing.push(full);
    continue;
  }
  const head = /^.*\b(?:class|interface|enum) [\w.$]+(?:<[^{]*?>)?(.*)\{$/m.exec(text);
  const parents = [...(head?.[1] ?? "").replace(/<[^{}]*?>/g, "").matchAll(/[\w.$]{3,}/g)]
    .map((m) => m[0])
    .filter((name) => name.includes("."));
  // No prototype: the SDK has a method named toString too
  const entry = { parents: [], methods: Object.create(null), fields: Object.create(null) };
  // Only what the SDK's own files hold is known in full
  if (!/^(com\.qualcomm|org\.firstinspires)\./.test(full)) entry.parents.push("Java");
  for (const parent of parents) {
    // Other libraries' classes have methods that aren't known here
    entry.parents.push(short(parent));
    if (/^(com\.qualcomm|org\.firstinspires)\./.test(parent)) queue.push(parent);
  }
  for (const line of text.split("\n").slice(1)) {
    const method = /\s([\w$]+)\((.*)\)/.exec(line);
    if (method !== null) {
      const many = method[2].includes("...") ? -1 : count(method[2]);
      const list = (entry.methods[method[1]] ??= []);
      if (!list.includes(many)) list.push(many);
      continue;
    }
    const made = /\s[\w.$]+\((.*)\)/.exec(line);
    if (made !== null) continue;
    const field = /([\w.$]+(?:<.*>)?(?:\[\])*) ([\w$]+);$/.exec(line.trim());
    if (field !== null) entry.fields[field[2]] = short(field[1]);
  }
  classes[short(full)] = entry;
  // Classes inside it: DcMotor.RunMode, IMU.Parameters
  const file = full.replace(/\./g, "/");
  for (const name of files)
    if (name.startsWith(file + "$") && /\$[A-Z]\w*\.class$/.test(name))
      queue.push(name.slice(0, -6).replace(/\//g, "."));
}
fs.writeFileSync("src/hub/ask/sdkNames.json", JSON.stringify(classes) + "\n");
console.log(Object.keys(classes).length + " classes, " + fs.statSync("src/hub/ask/sdkNames.json").size + " bytes");
console.log("Not in these files (Java's own are expected): " + missing.join(", "));

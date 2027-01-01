// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

// `npm run check:security`: stops if anything that ships in SolversScope has a known moderate or worse vulnerability.
// `npm audit --omit=dev` isn't enough: most libraries are dev dependencies here because Rolldown copies them into bundles/,
// so they ship too. Only the tools below (and what they bring) stay on the developer's computer. Needs internet.
import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

const BUILD_TOOLS = new Set([
  "@babel/preset-env",
  "@electron/notarize",
  "@rollup/plugin-babel",
  "@rollup/plugin-typescript",
  "electron-builder",
  "license-check-and-add",
  "prettier",
  "prettier-plugin-organize-imports",
  "rolldown",
  "rollup-plugin-cleanup",
  "typescript"
]);
/** Ships itself, but its npm dependencies only download it. */
const WITHOUT_DEPENDENCIES = new Set(["electron"]);

const root = path.join(import.meta.dirname, "..");
const { packages } = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf-8"));

/** Where Node finds a package that `from` asks for. */
function find(name, from) {
  for (let folder = from; ; folder = folder.slice(0, Math.max(0, folder.lastIndexOf("node_modules/") - 1))) {
    const place = (folder === "" ? "" : folder + "/") + "node_modules/" + name;
    if (packages[place] !== undefined) return place;
    if (folder === "") return null;
  }
}

const shipped = new Set();
const add = (name, from) => {
  const place = find(name, from);
  if (place === null || shipped.has(place)) return;
  shipped.add(place);
  if (WITHOUT_DEPENDENCIES.has(name)) return;
  const { dependencies, optionalDependencies, peerDependencies } = packages[place];
  for (const next of Object.keys({ ...dependencies, ...optionalDependencies, ...peerDependencies })) add(next, place);
};
const app = packages[""];
for (const name of Object.keys({ ...app.dependencies, ...app.devDependencies }))
  if (!BUILD_TOOLS.has(name)) add(name, "");

const audit = spawnSync("npm audit --json", { cwd: root, encoding: "utf-8", shell: true, maxBuffer: 1e8 });
let vulnerabilities;
try {
  ({ vulnerabilities } = JSON.parse(audit.stdout));
} catch {}
if (vulnerabilities === undefined) {
  console.error("Couldn't check for vulnerabilities (is there internet?)\n" + audit.stdout + audit.stderr);
  process.exit(1);
}

const serious = Object.values(vulnerabilities).filter((v) => !["info", "low"].includes(v.severity));
const problems = serious.filter((v) => v.nodes.some((place) => shipped.has(place)));
for (const { name, severity, range, via } of problems) {
  console.error(`${name} ${range} (${severity})`);
  for (const { title, url } of via.filter((v) => typeof v === "object")) console.error(`    ${title}: ${url}`);
}
const others = serious.filter((v) => !problems.includes(v)).map((v) => v.name);
if (others.length > 0) console.log("Only in build tools, not in the app: " + others.join(", "));
if (problems.length > 0) {
  console.error("These ship in SolversScope. Update them (npm audit fix), then test the app.");
  process.exit(1);
}
console.log(`None of the ${shipped.size} packages that ship has a known vulnerability.`);

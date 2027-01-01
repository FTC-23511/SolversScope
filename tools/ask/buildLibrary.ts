// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Builds www/ask/library.json, what the Ask tab knows about FTC without internet:
 *   npm run ask:library -- <ftcdocs folder> <FtcRobotController folder> <gm0 folder> <frc-docs folder>
 *   npm run ask:library          (only our own pages changed: keeps what the last build took from those four)
 * (clones of the two FIRST-Tech-Challenge repositories, BSD licenses; gamemanual0/gm0, CC BY-NC 2.0, so the library can
 * only ship in a free app; WPILib's frc-docs, CC BY 4.0. Their notices are in licenses/). It adds our own rules sheet
 * (tools/ask/library/rules/*.md, own words: the manual itself may not be redistributed), basics.md, the Drive Sim's motor
 * numbers and RobotConstants. After a Team Update: edit the rules sheet and version.json, then run this again.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { chunk, Library, Section, SOURCES } from "../../src/hub/ask/library";
import * as robot from "../../src/shared/physics/RobotConstants";
import { ENCODERS, MOTORS, ODOMETRY_PODS, SERVOS } from "../../src/shared/physics/robotsim/MotorCatalog";

const [docs, sdk, gm0, frc] = process.argv.slice(2);
const here = "tools/ask/library";
const sections: Section[] = [];

function walk(folder: string, extension: string): string[] {
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(folder, entry.name);
      return entry.isDirectory() ? walk(full, extension) : full.endsWith(extension) ? [full] : [];
    })
    .sort();
}

const noLinks = (text: string) => text.replace(/(?:https?:\/\/|www\.)[^\s)>\]"']+/g, "").replace(/ \(\s*\)/g, "");

function markdown(source: string, file: string) {
  for (const part of fs.readFileSync(file, "utf-8").split(/^## /m).slice(1)) {
    const [title, ...body] = part.split("\n");
    sections.push(...chunk(source, title.trim(), noLinks(body.join("\n"))));
  }
}

// ---- FTC Docs (reStructuredText)
const SKIP_DOCS = /^(contrib|booklets|sponsors|persona_pages|common|404|todo|index|ftc_docs|manuals)(\/|\.)/;
/** Directives whose contents are only pictures or navigation. */
const SKIP_BLOCK = /^(figure|image|toctree|meta|raw|only|include|literalinclude|button-ref|button-link|youtube|video)$/;

function plainRst(text: string): string {
  const out: string[] = [];
  let skipIndent = -1;
  let options = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\t/g, "    ");
    const indent = line.search(/\S/);
    if (indent < 0) {
      options = false;
      if (skipIndent < 0) out.push("");
      continue;
    }
    if (skipIndent >= 0 && indent > skipIndent) continue;
    skipIndent = -1;
    const directive = /^\s*(?:[-*] +)?\.\. (?:\|[^|]+\| )?([\w-]+)::\s*(.*)$/.exec(line);
    if (directive !== null) {
      if (SKIP_BLOCK.test(directive[1])) skipIndent = indent;
      else {
        options = true;
        if (
          directive[2] !== "" &&
          !/^(java|kotlin|console|text|python|bash|xml|groovy)$/i.test(directive[2]) &&
          directive[1] !== "div"
        ) {
          out.push(directive[2]);
        }
      }
      continue;
    }
    if (/^\s*\.\. /.test(line)) {
      skipIndent = indent; // comments, link targets, footnotes
      continue;
    }
    if (options && /^\s*:[\w-]+:/.test(line)) continue;
    options = false;
    out.push(line);
  }
  return out
    .join("\n")
    .replace(/:[\w-]+:`([^`<]*?)\s*<[^`>]*>`/g, "$1")
    .replace(/:[\w-]+:`([^`]*)`/g, "$1")
    .replace(/`([^`<]+?)\s*<[^`>]*>`__?/g, "$1")
    .replace(/``([^`]*)``/g, "$1")
    .replace(/\|[a-z][\w -]*\|/gi, "")
    .replace(/\*([^*\s][^*]*)\*/g, "$1")
    .replace(/\n{3,}/g, "\n\n");
}

function rst(file: string, source = "docs", prefix = "") {
  // WPILib mixes in Markdown headings and code fences: keep only the Java ones
  const lines = fs
    .readFileSync(file, "utf-8")
    .replace(/^( *)```(\w*)[^\n]*\n([\s\S]*?)^\1```\s*$/gm, (_, _indent, language, code) =>
      language === "" || language === "java" ? code : ""
    )
    .replace(/^#{1,4} +(.+?)\s*$/gm, (_, title) => title + "\n" + "=".repeat(Math.max(3, title.length)))
    .split("\n");
  let page = "";
  let heading = "";
  let body: string[] = [];
  const flush = () => {
    const text = noLinks(plainRst(body.join("\n"))).trim();
    if (text.length > 80)
      sections.push(
        ...chunk(source, prefix + (heading === page || page === "" ? heading : page + ": " + heading), text)
      );
    body = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const under = lines[i + 1] ?? "";
    if (
      /^\S/.test(lines[i]) &&
      /^([=\-~^"'#*+.])\1{2,}\s*$/.test(under) &&
      under.trim().length >= lines[i].trim().length - 2
    ) {
      if (/^([=\-~^"'#*+.])\1{2,}\s*$/.test(lines[i])) continue;
      flush();
      heading = plainRst(lines[i]).trim();
      if (page === "") page = heading;
      i++;
    } else body.push(lines[i]);
  }
  flush();
}

function outsideSources() {
  const source = path.join(docs, "docs/source");
  walk(source, ".rst")
    .filter((file) => !SKIP_DOCS.test(path.relative(source, file)))
    .forEach((file) => rst(file));

  // ---- Game Manual 0: building, wiring, mechanisms, programming. Not its awards or strategy pages: they follow older seasons
  const GM0 =
    /^(common-mechanisms|custom-manufacturing|hardware-components|power-and-electronics|software|being-a-team)\/|^design-skills\/(cad|engineering-design-process)\.rst$|^know-your-lingo\.rst$/;
  const gm0Source = path.join(gm0, "source/docs");
  walk(gm0Source, ".rst")
    .filter((file) => GM0.test(path.relative(gm0Source, file)) && !/gallery\.rst$/.test(file))
    .forEach((file) => rst(file, "gm0"));

  // ---- WPILib (FRC): control theory and robot math. Its class names don't exist in FTC, which the source's name says
  const FRC =
    /^(advanced-controls\/(introduction|filters|geometry|controllers)|kinematics-and-odometry)\/(?!.*(index|video))|^advanced-controls\/controls-glossary\.rst$/;
  const frcSource = path.join(frc, "source/docs/software");
  walk(frcSource, ".rst")
    .filter((file) => FRC.test(path.relative(frcSource, file)))
    .forEach((file) => rst(file, "frc"));

  // ---- SDK samples: what each shows, then its code
  for (const file of walk(sdk, ".java").filter((f) => f.includes("/samples/"))) {
    const code = fs.readFileSync(file, "utf-8");
    const name = path.basename(file, ".java");
    const about = (/\/\*(?!.*Copyright)([\s\S]*?)\*\/\s*(?:@\w+[^\n]*\n\s*)*(?:public )/.exec(code)?.[1] ?? "")
      .replace(/^\s*\* ?/gm, "")
      .trim();
    if (about !== "") sections.push(...chunk("sample", "Sample " + name + ": what it shows", noLinks(about)));
    const start = code.search(/^(@\w+|public (class|final|abstract))/m);
    const body = code
      .slice(Math.max(0, start))
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/\n\s*\n+/g, "\n")
      .replace(/ {4}/g, "  ");
    sections.push(...chunk("sample", "Sample " + name + " code", noLinks(body)));
  }
  const notes = fs.readFileSync(path.join(sdk, "README.md"), "utf-8").split(/^## /m);
  for (const part of notes.filter((p) => /^Version (1[0-9])\./.test(p))) {
    const [title, ...body] = part.split("\n");
    sections.push(...chunk("docs", "FTC SDK release notes: " + title.trim(), noLinks(body.join("\n"))));
  }
}
if (docs !== undefined) outsideSources();
else {
  const last: Library = JSON.parse(fs.readFileSync("www/ask/library.json", "utf-8"));
  sections.push(...last.sections.filter((s) => ["docs", "gm0", "frc", "sample"].includes(s.source)));
}

// WPILib's page on drawing swerve modules is about another log viewer
const otherViewer = sections.findIndex((s) => s.source === "frc" && /Module state visualization/.test(s.title));
if (otherViewer >= 0) sections.splice(otherViewer, 1);

// ---- Our own pages and numbers
walk(path.join(here, "rules"), ".md").forEach((file) => markdown("rules", file));
markdown("basics", path.join(here, "basics.md"));
markdown("tools", path.join(here, "tools.md"));
markdown("java", path.join(here, "java.md"));
// Whole programs, never cut up
for (const part of fs
  .readFileSync(here + "/programs.md", "utf-8")
  .split(/^## /m)
  .slice(1)) {
  const [title, ...body] = part.split("\n");
  sections.push({ source: "programs", title: title.trim(), text: body.join("\n").trim() });
}
const n = (x: number) => String(Number(x.toPrecision(4)));
const parts = (title: string, rows: string[]) => sections.push(...chunk("parts", title, rows.join("\n")));
parts(
  "Motor numbers: speed (RPM), encoder ticks per revolution, stall torque, current",
  MOTORS.map(
    (m) =>
      "- " +
      m.name +
      ": " +
      n(m.freeRpm) +
      " RPM free speed, " +
      m.ticksPerRev +
      " encoder ticks per output turn, gear ratio " +
      n(m.gearing) +
      ":1, stall torque " +
      n(m.stallNm) +
      " Nm, stall current " +
      m.stallAmps +
      " A"
  )
);
parts("Servo, encoder and odometry pod numbers", [
  ...SERVOS.map(
    (s) =>
      "- Servo " +
      Object.entries(s)
        .filter(([k]) => k !== "id")
        .map(([k, v]) => k + " " + v)
        .join(", ")
  ),
  ...ENCODERS.map((e) => "- Encoder " + e.name + ": " + e.ticksPerRev + " ticks per turn"),
  ...ODOMETRY_PODS.map(
    (p) =>
      "- Odometry pod " +
      p.name +
      ": " +
      p.wheelMm +
      " mm wheel, " +
      p.countsPerTurn +
      " ticks per turn, " +
      n(p.countsPerTurn / (Math.PI * p.wheelMm)) +
      " ticks per mm"
  )
]);
for (const name of ["DRIVETRAIN", "BATTERY", "SHOOTER", "FLYWHEEL", "GAME_PIECES"] as const) {
  const rows: string[] = [];
  const list = (value: object, prefix: string) =>
    Object.entries(value).forEach(([key, v]) => {
      if (v !== null && typeof v === "object") list(v, prefix + key + " ");
      else rows.push("- " + prefix + key + ": " + (typeof v === "number" ? n(v) : v));
    });
  list(robot[name], "");
  sections.push(
    ...chunk(
      "robot",
      "Our robot (Seattle Solvers 23511) in SolversScope: " + name.toLowerCase().replace("_", " "),
      'Numbers SolversScope\'s simulations use for our own robot ("source: estimate" means not measured yet).\n' +
        rows.join("\n")
    )
  );
}

// Everyday questions for each of our own sections (writeQuestions.ts)
const questions = JSON.parse(fs.readFileSync(path.join(here, "questions.json"), "utf-8"));
let without = 0;
for (const section of sections.filter((s) => ["rules", "basics", "tools", "java"].includes(s.source))) {
  const id = crypto
    .createHash("sha256")
    .update(section.title + section.text)
    .digest("hex")
    .slice(0, 16);
  if (questions[id] !== undefined) section.asks = questions[id];
  else without++;
}
if (without > 0) console.log(without + " sections are new or changed: run ask:questions, then this again");

const version = JSON.parse(fs.readFileSync(path.join(here, "version.json"), "utf-8"));
const library: Library = { ...version, sections };
fs.mkdirSync("www/ask", { recursive: true });
fs.writeFileSync("www/ask/library.json", JSON.stringify(library));
const text = JSON.stringify(library);
if (/https?:\/\//.test(text)) throw new Error("A web address got into the library.");
for (const key of Object.keys(SOURCES)) {
  const own = sections.filter((s) => s.source === key);
  if (own.length > 0)
    console.log(
      SOURCES[key] + ": " + own.length + " sections, " + own.reduce((a, s) => a + s.text.length, 0) + " characters"
    );
}
console.log("www/ask/library.json: " + (text.length / 1e6).toFixed(1) + " MB");

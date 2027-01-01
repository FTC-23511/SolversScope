// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Everything the Ask tab's model can do: these read-only lookups in the open log, the guide and the offline FTC library, and nothing else. The
 * numbers in an answer come from here (the model is bad at arithmetic), so each result is short and already worked out.
 * Never add one that writes, opens files, or reaches outside the app. Times are as shown on the timeline.
 */

import type { Passage } from "../../shared/ask";
import Log from "../../shared/log/Log";
import LoggableType from "../../shared/log/LoggableType";
import { LibraryIndex, SOURCES } from "./library";
import type { FileIndex } from "./userFiles";

export type ToolArgs = { [name: string]: string | number | boolean | null };

export interface AskTool {
  name: string;
  description: string;
  parameters: { [name: string]: { type: "STRING" | "NUMBER"; description: string; required?: boolean } };
  /** What the "Looked up" line under an answer says. */
  label: (args: ToolArgs) => string;
  run: (args: ToolArgs, source: AskSource) => string;
}

export interface AskSource {
  log: Log;
  /** guide.md */
  guide: string;
  /** Rules, FTC Docs, samples and part numbers, all on this computer. */
  library: LibraryIndex;
  /** What the user dropped in for Ask to read. */
  files?: FileIndex;
  /** Looks a question up in the offline Wikipedia, when this computer has it. */
  wikipedia?: (question: string) => Promise<Passage[]>;
  /** Each shot of a simulated run in log time (Auto Check's reading of the log); empty for other logs. */
  shots: () => { time: number; result: "in" | "miss" | "unknown" }[];
}

const MAX_RESULT = 1800;
const MAX_LIBRARY = 5200;
const MAX_FILES = 4200;
const MAX_ROWS = 12;
/** Drawing data and per-item array entries: noise in a list of fields. */
const HIDDEN = /\/\.|\/Mechanisms\/|\/\d+(\/|$)|\/length$|^\/SolversSim\/Anim\/|\/Pollen/;
const READABLE = [LoggableType.Number, LoggableType.Boolean, LoggableType.String];
const TYPE_NAMES: { [type: number]: string } = {
  [LoggableType.Number]: "number",
  [LoggableType.Boolean]: "true/false",
  [LoggableType.String]: "text"
};
/** Other words for what a field is about, so "battery" finds batteryVoltage and "shooter" finds the launcher. */
const SYNONYMS: { [word: string]: string[] } = {
  battery: ["voltage", "volts"],
  shooter: ["launcher", "flywheel", "launch"],
  shot: ["launch"],
  shots: ["launch"],
  missed: ["miss"],
  misses: ["miss"],
  speed: ["velocity", "rpm"],
  fast: ["speed", "velocity"],
  velocity: ["speed"],
  drivetrain: ["drive"],
  auto: ["leg"],
  step: ["leg"],
  position: ["pose", "inches"],
  heading: ["yaw"],
  tip: ["tips"],
  tipped: ["tips"]
};

function round(value: number): string {
  if (!isFinite(value)) return String(value);
  if (value !== 0 && Math.abs(value) < 0.001) return value.toExponential(2);
  return String(Number(value.toFixed(3)));
}

function show(value: unknown): string {
  if (typeof value === "number") return round(value);
  const text = String(value).replace(/\s+/g, " ");
  return text.length > 80 ? text.slice(0, 77) + "..." : text;
}

function words(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "");
}

function fields(log: Log): string[] {
  return log.getFieldKeys().filter((key) => !HIDDEN.test(key) && READABLE.includes(log.getType(key) as LoggableType));
}

/** Fields matching a search, best first. */
function search(log: Log, query: string): string[] {
  const wanted = words(query);
  if (wanted.length === 0) return [];
  return fields(log)
    .map((key) => {
      const have = words(key);
      const matches = (w: string) => have.some((h) => h === w || (w.length > 2 && h.startsWith(w)));
      const score = wanted.reduce((sum, w) => sum + (matches(w) ? 1 : (SYNONYMS[w] ?? []).some(matches) ? 0.7 : 0), 0);
      return { key, score: score - have.length * 0.01 };
    })
    .filter((x) => x.score > 0.3)
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .map((x) => x.key);
}

/** The field the model means: its exact name, or the only sensible match for what it wrote. */
function findField(log: Log, args: ToolArgs): string {
  const name = String(args.field ?? "").trim();
  const all = log.getFieldKeys();
  if (all.includes(name) && READABLE.includes(log.getType(name) as LoggableType)) return name;
  const lower = name.toLowerCase().replace(/^\//, "");
  const endings = fields(log).filter((key) => lower !== "" && key.toLowerCase().endsWith(lower));
  if (endings.length === 1) return endings[0];
  const close = (endings.length > 0 ? endings : search(log, name)).slice(0, 6);
  throw new Error(
    "There is no field named '" + name + "'." + (close.length > 0 ? " Similar fields: " + close.join(", ") : "")
  );
}

/** Reads a field's samples between two timeline times (default: the whole log), with timeline times. */
function read(log: Log, key: string, args: ToolArgs) {
  const [first, last] = log.getTimestampRange();
  const offset = log.getTimestampDisplayOffset();
  const time = (value: unknown, fallback: number) => {
    const number = value === null || value === undefined || value === "" ? NaN : Number(value);
    return isFinite(number) ? Math.min(last, Math.max(first, number - offset)) : fallback;
  };
  const start = time(args.start, first);
  const end = Math.max(start, time(args.end, last));
  const set = log.getRange(key, start, end);
  const times: number[] = [];
  const values: (number | boolean | string)[] = [];
  for (let i = 0; i < (set?.timestamps.length ?? 0); i++) {
    if (set!.timestamps[i] > end) break;
    // The value already in force at the start counts from the start
    times.push(Math.max(start, set!.timestamps[i]) + offset);
    values.push(set!.values[i]);
  }
  if (values.length === 0) throw new Error("'" + key + "' has no data in that time.");
  return { times, values, start: start + offset, end: end + offset };
}

function list(rows: string[], what: string): string {
  return (
    rows.slice(0, MAX_ROWS).join("; ") +
    (rows.length > MAX_ROWS ? "; and " + (rows.length - MAX_ROWS) + " more " + what : "")
  );
}

const FIELD = { type: "STRING" as const, description: "Exact field name from find_fields", required: true };
const START = { type: "NUMBER" as const, description: "Start time in seconds. Leave out for the whole log" };
const END = { type: "NUMBER" as const, description: "End time in seconds. Leave out for the whole log" };
const span = (args: ToolArgs) =>
  args.start === undefined && args.end === undefined
    ? ""
    : " from " + (args.start ?? "start") + " to " + (args.end ?? "end") + " s";
const shortName = (args: ToolArgs) =>
  String(args.field ?? "")
    .split("/")
    .slice(-2)
    .join("/");

export const ASK_TOOLS: AskTool[] = [
  {
    name: "find_fields",
    description: "Finds the names of data fields in the open robot log. Use this first to get a field's exact name.",
    parameters: {
      search: { type: "STRING", description: "Words to look for, such as battery voltage", required: true }
    },
    label: (args) => "Searched the log's fields for “" + String(args.search ?? "") + "”",
    run: (args, { log }) => {
      const found = search(log, String(args.search ?? ""));
      if (found.length === 0) return "No field in this log matches. The log may not record that.";
      const rows = found.slice(0, 15).map((key) => key + " (" + TYPE_NAMES[log.getType(key) as LoggableType] + ")");
      return (
        rows.join("; ") +
        (found.length > 15 ? "; and " + (found.length - 15) + " more" : "") +
        "\nThese are exact names. Read the best one now with value_at or field_stats: don't ask which."
      );
    }
  },
  {
    name: "field_stats",
    description:
      "Lowest, highest, average, first and last value of a field, with the times they happened. For text or true/false fields, lists each change.",
    parameters: { field: FIELD, start: START, end: END },
    label: (args) => "Read " + shortName(args) + span(args),
    run: (args, { log }) => {
      const key = findField(log, args);
      const { times, values, start, end } = read(log, key, args);
      const last = values.length - 1;
      const range = " between " + round(start) + " s and " + round(end) + " s: ";
      if (typeof values[0] !== "number") {
        const rows = values.flatMap((v, i) =>
          i === 0 || v !== values[i - 1] ? [show(v) + " at " + round(times[i]) + " s"] : []
        );
        return key + range + list(rows, "changes") + ". Last value: " + show(values[last]);
      }
      const numbers = values as number[];
      let low = 0;
      let high = 0;
      let area = 0;
      numbers.forEach((value, i) => {
        if (value < numbers[low]) low = i;
        if (value > numbers[high]) high = i;
        area += value * ((i < last ? times[i + 1] : end) - times[i]);
      });
      // Each value lasts until the next sample, so weight by time (logs only record changes)
      const average = end > times[0] ? area / (end - times[0]) : numbers[last];
      return (
        key +
        range +
        "lowest " +
        round(numbers[low]) +
        " at " +
        round(times[low]) +
        " s, highest " +
        round(numbers[high]) +
        " at " +
        round(times[high]) +
        " s, average " +
        round(average) +
        ", first " +
        round(numbers[0]) +
        ", last " +
        round(numbers[last])
      );
    }
  },
  {
    name: "value_at",
    description: "The value of a field at one time.",
    parameters: { field: FIELD, time: { type: "NUMBER", description: "Time in seconds", required: true } },
    label: (args) => "Read " + shortName(args) + " at " + String(args.time) + " s",
    run: (args, { log }) => {
      const key = findField(log, args);
      if (!isFinite(Number(args.time ?? NaN))) throw new Error("time must be a number of seconds.");
      const { values, end } = read(log, key, { start: args.time, end: args.time });
      return key + " was " + show(values[values.length - 1]) + " at " + round(end) + " s";
    }
  },
  {
    name: "find_times",
    description:
      "Finds when a field was above, below or equal to a value, or each time it changed. Use this for questions about when or how often something happened.",
    parameters: {
      field: FIELD,
      condition: { type: "STRING", description: "above, below, equals or changes", required: true },
      value: {
        type: "STRING",
        description: "The value to compare with, such as 1300 or true. 0 for changes",
        required: true
      },
      start: START,
      end: END
    },
    label: (args) =>
      "Checked when " +
      shortName(args) +
      (args.condition === "changes" ? " changed" : " was " + args.condition + " " + args.value) +
      span(args),
    run: (args, { log }) => {
      const key = findField(log, args);
      const { times, values, end } = read(log, key, args);
      const condition = String(args.condition ?? "").toLowerCase();
      if (condition.startsWith("change")) {
        const rows = values.flatMap((v, i) =>
          i > 0 && v !== values[i - 1] ? [show(values[i - 1]) + " to " + show(v) + " at " + round(times[i]) + " s"] : []
        );
        return rows.length === 0
          ? key + " never changed"
          : key + " changed " + rows.length + " times: " + list(rows, "changes");
      }
      const target = String(args.value ?? "").trim();
      const limit = Number(target);
      const test = (value: number | boolean | string) => {
        if (condition === "above" || condition === "below") {
          if (typeof value !== "number" || target === "" || !isFinite(limit)) {
            throw new Error(
              "above and below need a number. Call find_times again and include value, such as value:100."
            );
          }
          return condition === "above" ? value > limit : value < limit;
        }
        if (condition !== "equals") throw new Error("condition must be above, below, equals or changes.");
        return typeof value === "number"
          ? Math.abs(value - limit) < 1e-6
          : String(value).toLowerCase() === target.toLowerCase();
      };
      const periods: [number, number][] = [];
      let from: number | null = null;
      values.forEach((value, i) => {
        const on = test(value);
        if (on && from === null) from = times[i];
        if (!on && from !== null) {
          periods.push([from, times[i]]);
          from = null;
        }
      });
      if (from !== null) periods.push([from, end]);
      const name = key + " " + condition + " " + target;
      if (periods.length === 0) return name + ": never";
      const total = periods.reduce((sum, [a, b]) => sum + b - a, 0);
      const rows = periods.map(([a, b]) => round(a) + " s to " + round(b) + " s");
      return name + ": " + periods.length + " times, " + round(total) + " s in total: " + list(rows, "times");
    }
  },
  {
    name: "list_shots",
    description: "Every ball the robot shot in a simulated run: the time it was shot and whether it scored or missed.",
    parameters: {},
    label: () => "Listed the shots",
    run: (_, { log, shots }) => {
      const offset = log.getTimestampDisplayOffset();
      const all = shots();
      if (all.length === 0) return "This log doesn't record single shots.";
      const pick = (result: string) =>
        all.flatMap((s, i) =>
          s.result === result ? ["shot " + (i + 1) + " at " + round(s.time + offset) + " s"] : []
        );
      const [scored, missed, unknown] = ["in", "miss", "unknown"].map(pick);
      return (
        all.length +
        " shots. Missed (" +
        missed.length +
        "): " +
        (missed.join(", ") || "none") +
        ". Scored (" +
        scored.length +
        "): " +
        (scored.join(", ") || "none") +
        (unknown.length > 0 ? ". Result not known: " + unknown.join(", ") : "")
      );
    }
  },
  {
    name: "search_ftc",
    description:
      "Searches the offline FTC library: this season's BIOBUZZ rules, scoring, field, awards and robot rules, FTC programming docs, SDK sample code, and motor and sensor numbers.",
    parameters: {
      search: {
        type: "STRING",
        description: "Words to look for or a rule number, such as robot starting size or G405",
        required: true
      }
    },
    label: (args) => "Searched the FTC library for “" + String(args.search ?? "") + "”",
    run: (args, { library }) => {
      const found = library.search(String(args.search ?? ""), 4);
      if (found.length === 0) return "The FTC library has nothing about that. Try other words.";
      // A bare "penalty" next to what is allowed reads as if doing it right is penalized
      const clear = (text: string) =>
        text
          .replace(/\(penalty: /g, "(penalty for breaking this: ")
          .replace(/^Penalty: /gm, "Penalty for breaking this: ");
      return found.map((s) => "[" + SOURCES[s.source] + "] " + clear(s.title + "\n" + s.text)).join("\n\n");
    }
  },
  {
    name: "search_guide",
    description: "Searches the guide for how to use SolversScope: its tabs, buttons and features.",
    parameters: { search: { type: "STRING", description: "Words to look for, such as compare runs", required: true } },
    label: (args) => "Searched the guide for “" + String(args.search ?? "") + "”",
    run: (args, { guide }) => {
      const wanted = words(String(args.search ?? "")).filter((w) => w.length > 2);
      const sections = guide.split(/\n(?=#{2,3} )/).slice(1);
      const best = sections
        .map((text) => {
          const have = words(text);
          const title = words(text.split("\n")[0]);
          const score = wanted.reduce(
            (sum, w) =>
              sum +
              (title.some((h) => h.startsWith(w)) ? 5 : 0) +
              Math.min(3, have.filter((h) => h.startsWith(w)).length),
            0
          );
          return { text, score };
        })
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 2);
      if (best.length === 0) return "The guide says nothing about that.";
      return best
        .map(({ text }) =>
          text
            .replace(/<[^>]*>/g, "")
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/[ \t]+/g, " ")
            .trim()
            .slice(0, MAX_RESULT / 2)
        )
        .join("\n");
    }
  }
];

/** Runs a lookup the model asked for. Anything not in ASK_TOOLS is refused. */
/** The parts of the user's files that fit a question, as the model reads them, or "" when nothing does. */
export function searchFiles(question: string, source: AskSource): string {
  return (source.files?.search(question) ?? [])
    .map((s) => "[" + SOURCES.yours + "] " + s.title + "\n" + s.text)
    .join("\n\n")
    .slice(0, MAX_FILES);
}

export function runTool(name: string, args: ToolArgs, source: AskSource): { ok: boolean; label: string; text: string } {
  const tool = ASK_TOOLS.find((t) => t.name === name);
  if (tool === undefined)
    return { ok: false, label: "Tried something it can't do", text: "There is no such function." };
  try {
    return {
      ok: true,
      label: tool.label(args),
      text: tool.run(args, source).slice(0, name === "search_ftc" ? MAX_LIBRARY : MAX_RESULT)
    };
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    return { ok: false, label: tool.label(args), text: text.slice(0, MAX_RESULT) };
  }
}

/** Lookups that a question about a simulated run plainly needs, made before the model answers: it often asks back instead. */
export function firstLookups(
  question: string,
  source: AskSource
): { name: string; args: { [name: string]: string } }[] {
  const has = (field: string) => source.log.getType(field) !== null;
  // "How many points is a tip?" is about the rules
  const aboutRun = /\b(did|was|were|when|each|every|happened|log|run)\b/i.test(question);
  if (!aboutRun) return [];
  const found: { name: string; args: { [name: string]: string } }[] = [];
  if (/\b(miss(ed|es)?|shots?)\b/i.test(question) && source.shots().length > 0)
    found.push({ name: "list_shots", args: {} });
  if (/\btip(s|ped)?\b/i.test(question)) {
    for (const color of ["red", "blue"]) {
      const field = "RealOutputs/Sim/Hive/" + color + "Tips";
      if (has(field) && (new RegExp("\\b" + color + "\\b", "i").test(question) || !/\b(red|blue)\b/i.test(question)))
        found.push({ name: "find_times", args: { condition: "changes", field, value: "0" } });
    }
  }
  if (
    /\bstep by step\b|\bwhat (did|was) (the |our )?(auto|robot) (do|doing)\b/i.test(question) &&
    has("RealOutputs/Auto/leg")
  )
    found.push({ name: "field_stats", args: { field: "RealOutputs/Auto/leg" } });
  return found;
}

/** Fields people ask about most, with what they mean, for logs from the team's robot code. */
const KNOWN_FIELDS: [string, string][] = [
  ["RealOutputs/Auto/leg", "the auto's current step"],
  ["RealOutputs/Sim/Robot/speedInchesPerSecond", "robot speed, inches per second"],
  ["RealOutputs/Robot/Launcher/flywheelVelocity", "shooter flywheel velocity, ticks per second"],
  ["RealOutputs/Robot/Launcher/flywheelTarget", "flywheel target, ticks per second"],
  ["RealOutputs/Robot/Launcher/state", "what the shooter is doing"],
  ["RealOutputs/Robot/Intake/state", "what the intake is doing"],
  ["RealOutputs/Robot/Drive/poseErrorInches", "distance from the planned path, inches"],
  ["/_Status/batteryVoltage", "battery, volts"]
];

/** A few lines about the open log that every question starts with. */
export function describeLog(log: Log): string {
  if (log.getFieldCount() === 0) return "No log is open right now. If asked about a run, say to open a log first.";
  const offset = log.getTimestampDisplayOffset();
  const [start, end] = log.getTimestampRange().map((t) => t + offset);
  const lines = [
    "The open log goes from " + round(start) + " s to " + round(end) + " s, " + fields(log).length + " fields."
  ];
  const final = (key: string): string | null => {
    const values = log.getType(key) === null ? undefined : log.getRange(key, end - offset, end - offset)?.values;
    return values !== undefined && values.length > 0 ? show(values[values.length - 1]) : null;
  };
  const opMode = final("RealMetadata/OpMode");
  if (opMode !== null) lines.push("OpMode: " + opMode + ".");
  // The robot simulator's own counts (robot repo, BioBuzzSim)
  const sim = "RealOutputs/Sim/";
  const [launched, scored, missed] = ["count", "inCount", "missCount"].map((k) => final(sim + "Launch/" + k));
  if (launched !== null) {
    lines.push(
      "This is a simulated run. Balls shot: " +
        launched +
        ", scored: " +
        (scored ?? "unknown") +
        ", missed: " +
        (missed ?? "unknown") +
        ". Use list_shots for when. Don't read " +
        sim +
        "Launch/missCount: it also counts balls still in the air."
    );
    const [red, blue] = ["redTips", "blueTips"].map((k) => final(sim + "Hive/" + k));
    if (red !== null && blue !== null) {
      lines.push(
        "HIVE tips: red " +
          red +
          " (" +
          sim +
          "Hive/redTips), blue " +
          blue +
          " (" +
          sim +
          "Hive/blueTips). These count up: for when, use find_times with changes."
      );
    }
  }
  const known = KNOWN_FIELDS.filter(([key]) => log.getType(key) !== null).map(
    ([key, what]) => "- " + key + ": " + what
  );
  if (known.length > 0) lines.push("Some of its fields (find_fields finds the others):", ...known);
  return lines.join("\n");
}

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * npm run fit -- <log.rlog | log.csv> --power <key> --velocity <key> [options]
 *
 * Fits the first-order motor model (free speed, time constant, friction) to a real robot log and writes a
 * "sim vs real" report (<log>.fit.md) comparing it with src/shared/physics/RobotConstants.ts. Changes nothing:
 * copy numbers into RobotConstants.ts yourself when the report shows no warnings.
 *
 * Options:
 *   --power <key>          commanded motor power (-1..1)                         (required)
 *   --velocity <key>       measured velocity                                     (required)
 *   --volts <key>          battery voltage (compensates power for sag; recommended)
 *   --nominal <V>          voltage the constants are at (default BATTERY.nominalVolts)
 *   --compare <group>      flywheel (RPM) | drive (m/s) | turret (deg/s) | none   (default none)
 *   --ticks-per-rev <n>    velocity is ticks/s: convert to RPM (flywheel)
 *   --scale <k>            multiply velocity by k (e.g. ticks/s to m/s for drive)
 *   --from <s> --to <s>    fit only this time window (log seconds)
 *   --no-friction          fit without the sliding-friction term
 *   --out <file.md>        report path (default next to the log)
 *
 * Keys: RLOG keys as SolversScope shows them ("RealOutputs/Shooter/velocity"); a unique ending also works
 * ("Shooter/velocity"). CSV: first row is column names, a "time"/"timestamp" column in seconds.
 */

import fs from "fs";
import path from "path";
import RLOGDecoder from "../../src/hub/dataSources/rlog/RLOGDecoder";
import Log from "../../src/shared/log/Log";
import { BATTERY, DRIVETRAIN, FLYWHEEL, MECHANISMS, isEstimate } from "../../src/shared/physics/RobotConstants";
import {
  FirstOrderModel,
  FitSamples,
  fitFirstOrder,
  outputErrorRms
} from "../../src/shared/physics/mechanism/FirstOrderFit";
import { num, renderGapReport } from "../../src/shared/physics/mechanism/GapReport";

interface Args {
  file: string;
  power: string;
  velocity: string;
  volts: string | null;
  nominal: number;
  compare: "flywheel" | "drive" | "turret" | "none";
  ticksPerRev: number | null;
  scale: number;
  from: number;
  to: number;
  friction: boolean;
  out: string | null;
}

function usage(message: string): never {
  console.error("fit: " + message + "\n");
  console.error("usage: npm run fit -- <log.rlog|log.csv> --power <key> --velocity <key> [--volts <key>]");
  console.error("       [--compare flywheel|drive|turret|none] [--ticks-per-rev n] [--scale k] [--from s] [--to s]");
  console.error("       [--no-friction] [--out report.md]");
  process.exit(2);
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    file: "",
    power: "",
    velocity: "",
    volts: null,
    nominal: BATTERY.nominalVolts,
    compare: "none",
    ticksPerRev: null,
    scale: 1,
    from: -Infinity,
    to: Infinity,
    friction: true,
    out: null
  };
  const value = (i: number) => {
    if (i >= argv.length) usage(`${argv[i - 1]} needs a value`);
    return argv[i];
  };
  const number = (i: number) => {
    const n = Number(value(i));
    if (!Number.isFinite(n)) usage(`${argv[i - 1]} needs a number, got "${argv[i]}"`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--power") args.power = value(++i);
    else if (a === "--velocity") args.velocity = value(++i);
    else if (a === "--volts") args.volts = value(++i);
    else if (a === "--nominal") args.nominal = number(++i);
    else if (a === "--ticks-per-rev") args.ticksPerRev = number(++i);
    else if (a === "--scale") args.scale = number(++i);
    else if (a === "--from") args.from = number(++i);
    else if (a === "--to") args.to = number(++i);
    else if (a === "--no-friction") args.friction = false;
    else if (a === "--out") args.out = value(++i);
    else if (a === "--compare") {
      const c = value(++i);
      if (c !== "flywheel" && c !== "drive" && c !== "turret" && c !== "none") usage(`unknown --compare "${c}"`);
      args.compare = c;
    } else if (a.startsWith("--")) usage(`unknown option ${a}`);
    else if (args.file === "") args.file = a;
    else usage(`unexpected argument "${a}"`);
  }
  if (args.file === "") usage("give a log file");
  if (args.power === "" || args.velocity === "") usage("--power and --velocity are required");
  return args;
}

interface Series {
  time: number[];
  columns: Map<string, number[]>;
  /** The name each requested key resolved to. */
  resolved: Map<string, string>;
}

function resolveKey(requested: string, keys: string[]): string {
  const clean = requested.replace(/^\/+/, "");
  const exact = keys.find((k) => k.replace(/^\/+/, "") === clean);
  if (exact !== undefined) return exact;
  const endings = keys.filter((k) => k.replace(/^\/+/, "").endsWith("/" + clean));
  if (endings.length === 1) return endings[0];
  const parts = clean.toLowerCase().split("/");
  const last = parts.pop()!;
  const parent = parts.join("/");
  let similar = keys.filter((k) => k.toLowerCase().includes(last));
  if (similar.length === 0 && parent !== "") similar = keys.filter((k) => k.toLowerCase().includes(parent + "/"));
  similar = similar.slice(0, 25);
  const why = endings.length > 1 ? `"${requested}" matches ${endings.length} keys` : `no key "${requested}" in the log`;
  console.error(
    `fit: ${why}.` +
      (similar.length > 0 ? " Similar keys:\n  " + (endings.length > 1 ? endings : similar).join("\n  ") : "")
  );
  process.exit(2);
}

function readRlog(file: string, wanted: string[]): Series {
  const log = new Log(false);
  if (!new RLOGDecoder(true).decode(log, new Uint8Array(fs.readFileSync(file)))) {
    console.error(`fit: ${file} is not a readable RLOG`);
    process.exit(2);
  }
  const keys = log.getFieldKeys();
  const resolved = new Map(wanted.map((w) => [w, resolveKey(w, keys)]));
  // Every logged cycle (any field changing), so values that hold steady still get a frame
  const time = log.getTimestamps(keys);
  const [start, end] = [time[0] - 1, time[time.length - 1] + 1];
  const columns = new Map<string, number[]>();
  for (const [w, key] of resolved) {
    const range = log.getNumber(key, start, end);
    if (range === undefined) {
      console.error(`fit: "${key}" is not a number field`);
      process.exit(2);
    }
    // Sample and hold
    const out: number[] = [];
    let j = 0;
    for (const t of time) {
      while (j + 1 < range.timestamps.length && range.timestamps[j + 1] <= t) j++;
      out.push(range.timestamps.length > 0 && range.timestamps[j] <= t ? range.values[j] : NaN);
    }
    columns.set(w, out);
  }
  return { time, columns, resolved };
}

function readCsv(file: string, wanted: string[]): Series {
  const lines = fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "");
  const header = lines[0].split(",").map((h) => h.trim());
  const timeIndex = header.findIndex((h) => /^(time|timestamp|t)(\s*\(s\))?$/i.test(h));
  if (timeIndex < 0) usage(`${file} needs a "time" column (seconds)`);
  const resolved = new Map(wanted.map((w) => [w, resolveKey(w, header)]));
  const rows = lines.slice(1).map((l) => l.split(",").map((c) => Number(c.trim())));
  const columns = new Map<string, number[]>();
  for (const [w, key] of resolved)
    columns.set(
      w,
      rows.map((r) => r[header.indexOf(key)])
    );
  return { time: rows.map((r) => r[timeIndex]), columns, resolved };
}

function simModel(
  compare: Args["compare"]
): { model: FirstOrderModel; unit: string; path: string; source: string } | null {
  switch (compare) {
    case "flywheel":
      return {
        model: {
          freeSpeed: FLYWHEEL.freeSpeedRpm,
          timeConstantSeconds: FLYWHEEL.timeConstantSec,
          coulombFrictionPower: FLYWHEEL.frictionPower
        },
        unit: "RPM",
        path: "FLYWHEEL (freeSpeedRpm, timeConstantSec, frictionPower)",
        source: FLYWHEEL.source
      };
    case "drive":
      return {
        model: {
          freeSpeed: DRIVETRAIN.maxSpeedMps,
          timeConstantSeconds: DRIVETRAIN.maxSpeedMps / DRIVETRAIN.maxAccelMps2,
          coulombFrictionPower: 0
        },
        unit: "m/s",
        path: "DRIVETRAIN (maxSpeedMps; maxAccelMps2 = free speed / time constant, capped by traction)",
        source: DRIVETRAIN.source
      };
    case "turret":
      return {
        model: {
          freeSpeed: MECHANISMS.turret.maxSpeed,
          timeConstantSeconds: MECHANISMS.turret.timeConstant,
          coulombFrictionPower: 0
        },
        unit: "deg/s",
        path: "MECHANISMS.turret (maxSpeed, timeConstant)",
        source: MECHANISMS.turret.source
      };
    default:
      return null;
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const wanted = [args.power, args.velocity, ...(args.volts ? [args.volts] : [])];
  const series = args.file.toLowerCase().endsWith(".csv") ? readCsv(args.file, wanted) : readRlog(args.file, wanted);
  const scale = args.scale * (args.ticksPerRev !== null ? 60 / args.ticksPerRev : 1);

  // Drop frames with a missing value
  const keep = series.time.map((_, i) => wanted.every((w) => Number.isFinite(series.columns.get(w)![i])));
  const pick = (values: number[]) => values.filter((_, i) => keep[i]);
  const samples: FitSamples = {
    timeSeconds: pick(series.time),
    power: pick(series.columns.get(args.power)!),
    velocity: pick(series.columns.get(args.velocity)!).map((v) => v * scale),
    volts: args.volts ? pick(series.columns.get(args.volts)!) : null,
    nominalVolts: args.nominal
  };

  let fit;
  try {
    fit = fitFirstOrder(samples, args.from, args.to, args.friction);
  } catch (e) {
    console.error("fit: the log can't support a fit: " + (e as Error).message);
    process.exit(1);
  }
  const sim = simModel(args.compare);
  const unit = sim?.unit ?? (args.ticksPerRev !== null ? "RPM" : "velocity units");
  const simOutputErrorRms = sim
    ? outputErrorRms(sim.model, samples, fit.windowStartSeconds, fit.windowEndSeconds)
    : NaN;
  const voltageNote = args.volts
    ? `from \`${series.resolved.get(args.volts)}\`, nominal ${args.nominal} V`
    : `not logged: power used as-is (nominal ${args.nominal} V). Pass --volts for battery compensation`;

  const notes: string[] = [];
  if (sim && isEstimate(sim.source))
    notes.push(`The sim numbers compared here are still marked "${sim.source}" in RobotConstants.ts.`);
  if (scale !== 1) notes.push(`Velocity was multiplied by ${num(scale)} to get ${unit}.`);
  else if (sim) {
    const assumed =
      `Velocity was used as-is, assumed to already be in ${unit}. If it's logged in ticks/s, rerun with ` +
      (args.compare === "flywheel"
        ? `--ticks-per-rev ${FLYWHEEL.ticksPerRev} (FLYWHEEL.ticksPerRev).`
        : "--scale <factor>.");
    notes.push(assumed);
    console.log("Note: " + assumed + "\n");
  }

  const md = renderGapReport(
    `Sim vs real: ${path.basename(args.file)}`,
    path.basename(args.file),
    voltageNote,
    [
      {
        name: args.compare === "none" ? "Mechanism" : args.compare,
        velocityUnit: unit,
        powerSource: `\`${series.resolved.get(args.power)}\``,
        velocitySource: series.resolved.get(args.velocity)!,
        fit,
        sim: sim?.model ?? { freeSpeed: NaN, timeConstantSeconds: NaN, coulombFrictionPower: NaN },
        simOutputErrorRms,
        constantsPath: sim?.path
      }
    ],
    notes
  );
  const out = args.out ?? args.file.replace(/\.(rlog|csv)$/i, "") + ".fit.md";
  fs.writeFileSync(out, md);

  console.log(
    `Free speed     ${num(fit.model.freeSpeed)} +- ${num(fit.freeSpeedStandardError)} ${unit}` +
      (sim ? `   (RobotConstants: ${num(sim.model.freeSpeed)})` : "")
  );
  console.log(
    `Time constant  ${num(fit.model.timeConstantSeconds)} +- ${num(fit.timeConstantStandardError)} s` +
      (sim ? `   (RobotConstants: ${num(sim.model.timeConstantSeconds)})` : "")
  );
  if (fit.frictionFitted)
    console.log(
      `Friction       ${num(fit.model.coulombFrictionPower)} +- ${num(fit.frictionStandardError)} of full power`
    );
  console.log(
    `Open-loop error: fit ${num(fit.outputErrorRms)} ${unit}` +
      (sim ? `, RobotConstants ${num(simOutputErrorRms)} ${unit}` : "")
  );
  if (fit.trustworthy) console.log("\nNo warnings: OK to copy into RobotConstants.ts if it looks right to you.");
  else {
    console.log("\nDON'T copy these yet:");
    for (const w of fit.warnings) console.log("  - " + w);
  }
  console.log(`\nReport: ${out}`);
}

main();

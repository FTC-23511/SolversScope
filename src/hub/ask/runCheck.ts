// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * A check-up of the whole open log, for "what went wrong?" and "how did it go?": the model would look at one or two fields
 * and miss the rest. It only reads the log, and every line gives its numbers and times. No DOM (test/ask runs it).
 */

import Log from "../../shared/log/Log";
import LoggableType from "../../shared/log/LoggableType";

const ASKS =
  /\b(what|anything|something|everything)( (else|all))?('s| is| was| has| went| go(es)?| could be| looks?)? ?(gone |going )?(wrong|bad|broken|off)\b|\b(any|were there|find|spot|list|what)( the| were the| are the)? ?(problems?|issues?|mistakes|warnings?)\b|\bhow (did|was|is) (it|we|the|our|this|that) ?(auto|run|robot|match|log)?( go| do| going)?\b|\b(summar\w+|review|analy[sz]e|check|diagnose|look (over|at)|go through|tell me about|overview of)( up)?( on)? (the |this |our |my )?(whole |open |entire )?(run|log|auto|match|robot)\b|\bwhat (should|could|can) (we|i) (fix|improve)\b/i;
/** About the app, code or something else that isn't the run. */
const NOT_RUN =
  /\b(code|program|class|method|file|solversscope|shot lab|rules?|allowed|legal|points|you|sentences?|essay|paragraph|grammar|spelling|words?|answer|math|equation|proof)\b/i;

/** Whether a question is about the whole run instead of one thing in it. */
export const wantsCheckup = (question: string) => ASKS.test(question) && !NOT_RUN.test(question);

interface Series {
  key: string;
  times: number[];
  values: number[];
}

const r = (value: number) => String(Number(value.toFixed(Math.abs(value) < 10 ? 2 : 1)));

/** What stands out in the log, a line each. Empty when it has none of the fields this knows. */
export function checkRun(log: Log, shots: { time: number; result: string }[]): string[] {
  if (log.getFieldCount() === 0) return [];
  const [first, last] = log.getTimestampRange();
  const offset = log.getTimestampDisplayOffset();
  const at = (time: number) => "at " + r(time + offset) + " s";
  const keys = log.getFieldKeys().filter((key) => !/\/\d+(\/|$)|\/length$|\/\./.test(key));
  const read = (key: string | undefined): Series | null => {
    if (key === undefined || log.getType(key) !== LoggableType.Number) return null;
    const set = log.getNumber(key, first, last);
    return set === undefined || set.values.length === 0 ? null : { key, times: set.timestamps, values: set.values };
  };
  const find = (name: RegExp) => read(keys.find((key) => name.test(key) && log.getType(key) === LoggableType.Number));
  const lowest = (s: Series) => s.values.reduce((best, v, i) => (v < s.values[best] ? i : best), 0);
  const highest = (s: Series) => s.values.reduce((best, v, i) => (v > s.values[best] ? i : best), 0);
  const valueAt = (s: Series, time: number) => {
    let low = 0;
    let high = s.times.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (s.times[middle] <= time) low = middle;
      else high = middle - 1;
    }
    return s.values[low];
  };
  /** Stretches of at least `least` seconds in which a series passes a test. */
  const stretches = (s: Series, test: (value: number, time: number) => boolean, least: number) => {
    const out: [number, number][] = [];
    let from: number | null = null;
    s.values.forEach((value, i) => {
      const on = test(value, s.times[i]);
      if (on && from === null) from = s.times[i];
      if (!on && from !== null) {
        if (s.times[i] - from >= least) out.push([from, s.times[i]]);
        from = null;
      }
    });
    if (from !== null && last - from >= least) out.push([from, last]);
    return out;
  };
  const show = (list: [number, number][]) =>
    list
      .slice(0, 4)
      .map(([a, b]) => r(a + offset) + " s to " + r(b + offset) + " s")
      .join(", ") + (list.length > 4 ? " and " + (list.length - 4) + " more times" : "");
  const good: string[] = [];
  const bad: string[] = [];

  const battery = find(/battery.*volt|volt.*battery/i);
  if (battery !== null && Math.max(...battery.values) > 5) {
    const i = lowest(battery);
    const line = "Battery: lowest " + r(battery.values[i]) + " V " + at(battery.times[i]);
    const low = stretches(battery, (v) => v < 10, 0.1);
    if (low.length > 0) bad.push(line + ". Under 10 V from " + show(low) + ": a weak battery or too much load.");
    else good.push(line + ", which is fine.");
  }
  const loop = find(/FullCycleMS$|loop_?(time|period|duration)_?(ms|millis\w*)?$|cycle_?(time)?_?ms$/i);
  if (loop !== null && Math.max(...loop.values) > 1) {
    const sorted = [...loop.values].sort((a, b) => a - b);
    const typical = sorted[Math.floor(sorted.length / 2)];
    const i = highest(loop);
    const line = "Loop time: usually " + r(typical) + " ms, slowest " + r(loop.values[i]) + " ms " + at(loop.times[i]);
    (loop.values[i] > 100 || typical > 50 ? bad : good).push(line + ".");
  }
  const missed = shots.filter((s) => s.result === "miss");
  if (shots.length > 0) {
    const line = "Shots: " + shots.length + " shot, " + missed.length + " missed";
    if (missed.length > 0)
      bad.push(
        line +
          " (" +
          missed
            .slice(0, 8)
            .map((s) => at(s.time))
            .join(", ") +
          ")."
      );
    else good.push(line + ".");
  }
  const wheel = find(/flywheel(velocity|speed|rpm)$/i);
  const target = find(/flywheel(target|goal|setpoint)\w*$|target_?flywheel/i);
  if (wheel !== null && target !== null) {
    // Slower than asked for, for longer than a normal spin-up
    const slow = stretches(wheel, (v, t) => valueAt(target, t) > 100 && v < 0.9 * valueAt(target, t), 1.5);
    if (slow.length > 0) bad.push("Flywheel: more than 10% under its target speed from " + show(slow) + ".");
    else good.push("Flywheel: reached its target speed each time, within 1.5 s.");
  }
  const power = find(/drive.*(max_?abs_?power)$/i);
  const speed = find(/speedInchesPerSecond$|drive.*speed$/i);
  if (power !== null && speed !== null) {
    const stuck = stretches(speed, (v, t) => Math.abs(v) < 1 && valueAt(power, t) > 0.3, 0.5);
    if (stuck.length > 0)
      bad.push(
        "Drive: motors on but the robot hardly moved from " + show(stuck) + ": it may have been pushing on something."
      );
  }
  const path = find(/(pose|path|translation|position)_?error(inches|in)?$/i);
  if (path !== null) {
    // Until the robot first knows where it is, the distance means nothing
    const sizes = path.values.map(Math.abs);
    const found = Math.max(
      0,
      sizes.findIndex((v) => v < 3)
    );
    const i = found + highest({ ...path, values: sizes.slice(found) });
    const inches = /inches|in$/i.test(path.key) ? " in" : "";
    const line = "Path: farthest from the planned path " + r(sizes[i]) + inches + " " + at(path.times[i]);
    (inches !== "" && sizes[i] > 3 ? bad : good).push(line + ".");
  }
  for (const color of ["red", "blue"]) {
    const tips = find(new RegExp("Hive/" + color + "Tips$"));
    if (tips === null) continue;
    const times = tips.times.filter((_, i) => i > 0 && tips.values[i] > tips.values[i - 1]);
    if (times.length > 0)
      good.push("HIVE: " + color + " tipped " + times.length + " times (" + times.map(at).join(", ") + ").");
  }
  const texts = keys.filter(
    (key) => /console|\berrors?$|alerts?/i.test(key) && log.getType(key) === LoggableType.String
  );
  for (const key of texts) {
    const set = log.getString(key, first, last);
    const lines = (set?.values ?? []).flatMap((value, i) =>
      value
        .split("\n")
        .filter((text) =>
          /\b(error|exception|fail(ed|ure)?|crash\w*|warn(ing)?|disconnect\w*|timed? ?out)\b/i.test(text)
        )
        .map((text) => "“" + text.trim().slice(0, 120) + "” " + at(set!.timestamps[i]))
    );
    if (lines.length > 0) bad.push("Messages: " + [...new Set(lines)].slice(0, 3).join("; ") + ".");
  }
  if (good.length + bad.length === 0) return [];
  const without = [
    ...(battery === null ? ["battery voltage"] : []),
    ...(loop === null || Math.max(...loop.values) <= 1 ? ["loop time"] : []),
    ...(wheel === null ? ["flywheel speed"] : [])
  ];
  return [
    bad.length > 0 ? "Stands out:" : "Nothing stands out in what this log records.",
    ...bad.map((line) => "- " + line),
    ...(good.length > 0 ? ["Looks normal:", ...good.map((line) => "- " + line)] : []),
    ...(without.length > 0 ? ["Not recorded in this log: " + without.join(", ") + "."] : [])
  ];
}

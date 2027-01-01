// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Robot sums that a question gives every number for: wheel speed, encoder ticks for a distance, and gears. The model knows
 * the formulas but slips on them. Says nothing when a number is missing or could mean two things.
 */

import { showNumber } from "./calculator";

const N = "(\\d[\\d,]*(?:\\.\\d+)?|\\.\\d+)";
const LENGTH = "(mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?|m|met(?:er|re)s?|in|inch|inches|ft|foot|feet)\\b";

const number = (text: string) => Number(text.replace(/,/g, ""));
function inches(amount: string, unit: string): number {
  const size = /^mm|^milli/i.test(unit)
    ? 1 / 25.4
    : /^c/i.test(unit)
    ? 1 / 2.54
    : /^m/i.test(unit)
    ? 1000 / 25.4
    : /^f/i.test(unit)
    ? 12
    : 1;
  return number(amount) * size;
}
const show = (value: number) => showNumber(value, 2);

export function robotMath(question: string): string[] {
  const text = question.replace(/```[\s\S]*?```|`[^`\n]*`/g, " ").replace(/(\d)-(?=[a-z])/gi, "$1 ");
  const all = (pattern: string) => [...text.matchAll(new RegExp("(?<![\\w.,:])" + pattern, "gi"))];
  const out: string[] = [];

  const speeds = all(N + " ?rpm\\b");
  const rpm = speeds.length === 1 ? number(speeds[0][1]) : null;
  let turns = rpm;

  // Gears: "a 20 tooth gear drives a 40 tooth gear", "a 19.2:1 gearbox"
  const teeth = all(N + " ?(?:tooth|teeth|t)\\b");
  const ratios = all(N + " ?(?::|to) ?1\\b");
  const geared =
    teeth.length > 0 ||
    ratios.length > 0 ||
    /\b(gear(s|ed|box)?|ratio|reduction|belt|pulleys?|sprockets?)\b/i.test(text);
  let ratio: number | null = null;
  if (teeth.length === 2 && ratios.length === 0) {
    const [a, b] = teeth;
    const between = text.slice(a.index + a[0].length, b.index);
    if (
      /\b(drives?|driving|turns?|turning|spins?|to|into)\b/i.test(between) &&
      !/\b(driven|turned|from) \b/i.test(between)
    ) {
      ratio = number(b[1]) / number(a[1]);
      out.push(
        "gear ratio = " +
          b[1] +
          " / " +
          a[1] +
          " = " +
          show(ratio) +
          ":1 (" +
          (ratio > 1 ? "slower, more torque" : ratio < 1 ? "faster, less torque" : "same speed") +
          ")"
      );
    }
  } else if (ratios.length === 1 && teeth.length === 0 && /\b(gear(s|ed|box)?|ratio|reduction)\b/i.test(text))
    ratio = number(ratios[0][1]);
  if (ratio !== null && ratio > 0 && rpm !== null) {
    turns = rpm / ratio;
    out.push("speed after the gears = " + show(rpm) + " / " + show(ratio) + " = " + show(turns) + " RPM");
  }

  // Wheels: "96 mm wheels", "a wheel diameter of 4 inches"
  const wheels = [
    ...all(N + " ?" + LENGTH + "(?: diameter)?(?: [a-z]+)? (?:wheels?|flywheels?)\\b"),
    ...all("(?:fly)?wheels? (?:with |has |have |is |are )?(?:an? )?(?:diameter )?(?:of )?" + N + " ?" + LENGTH)
  ];
  if (wheels.length !== 1 || /\bradius\b/i.test(text)) return out;
  const wheel = inches(wheels[0][1], wheels[0][2]);
  const around = Math.PI * wheel;
  // Gears without a ratio: no telling how fast the wheel turns
  const known = !geared || ratio !== null;
  if (known && turns !== null && /\b(fast|speed|velocity|per second)\b/i.test(text)) {
    const speed = (turns / 60) * around;
    out.push(
      "wheel surface speed = " +
        show(turns) +
        " / 60 * pi * " +
        show(wheel) +
        " in = " +
        show(speed) +
        " in/s = " +
        show(speed / 12) +
        " ft/s (top speed with no load: a real robot is slower)"
    );
  }
  const ticks = all(N + " ?(?:ticks?|counts?|ppr|cpr)\\b(?: ?(?:per|/|a|an|each) ?(?:rev(?:olution)?|rotation|turn))?");
  if (known && ticks.length === 1 && /\b(ticks?|counts?)\b/i.test(text)) {
    // With gears after the encoder the wheel turns less for the same ticks
    const perTurn = number(ticks[0][1]) * (ratio ?? 1);
    // An encoder's ticks per turn are the only ticks that this can mean
    if (!/\b(per|\/|ppr|cpr)/i.test(ticks[0][0])) return out;
    const wheelEnd = wheels[0].index + wheels[0][0].length;
    const distances = all(N + " ?" + LENGTH).filter((m) => m.index < wheels[0].index || m.index >= wheelEnd);
    if (distances.length === 1) {
      const [distance, amount, unit] = distances[0];
      // One line with the result: with steps in inches it did its own sum in millimeters instead
      const total = Math.round(inches(amount, unit) * (perTurn / around));
      out.push(
        "encoder ticks for " +
          distance +
          " = " +
          distance +
          " / (pi * wheel diameter) * " +
          show(perTurn) +
          " = " +
          total
      );
    } else
      out.push("ticks per inch = " + show(perTurn) + " / (pi * " + show(wheel) + " in) = " + show(perTurn / around));
  }
  return out;
}

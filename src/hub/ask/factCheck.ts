// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Checks an answer about the rules against what the model was given to read: a rule or number that isn't in there came from
 * its memory, where it is last season's or made up. Nothing here knows whether the answer is right, only where it is from.
 */

const RULE = /\b[ICEAGRT]\d{3}\b/g;
const WORDS: { [word: string]: number } = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  sixty: 60
};
const NUMBER = /(?<![\w.,-])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![\w.]|[A-Za-z]-)\d+(?:\.\d+)?(?![\w]*[A-Z]{2,}\d)/g;

function numbersIn(text: string): number[] {
  const digits = (text.match(NUMBER) ?? []).map((n) => Math.abs(Number(n.replace(/,/g, ""))));
  const words = (text.toLowerCase().match(/\b[a-z]+\b/g) ?? []).flatMap((w) =>
    Object.hasOwn(WORDS, w) ? [WORDS[w]] : []
  );
  return [...digits, ...words];
}

/** The rules and numbers in an answer that aren't in what it read (nor in the question). */
export function unsupported(answer: string, read: string): string[] {
  const prose = answer
    .replace(/```[\s\S]*?(```|$)|`[^`\n]*`/g, " ")
    // "1." in front of a step
    .replace(/^\s*(?:\*\*)?\d+[.)]\s/gm, " ");
  const missing: string[] = [...new Set(prose.match(RULE) ?? [])].filter((rule) => !read.includes(rule));
  const have = numbersIn(read.replace(RULE, " "));
  const has = (n: number) => have.some((h) => Math.abs(h - n) < 1e-6 || (n % 1 !== 0 && Math.abs(h - n) < 0.051));
  for (const line of prose.replace(RULE, " ").split(/\n|(?<=[.!?])\s+/)) {
    // A sum shows where its result is from, and the calculator checks it
    if (/=|×|\bequals\b|\btimes\b|\btotal\b/.test(line)) continue;
    for (const m of line.matchAll(NUMBER)) {
      const n = Math.abs(Number(m[0].replace(/,/g, "")));
      // The same in other units: 2:00 and 120 seconds, feet and inches, inches and cm
      const unit = /^[\s-]*([a-z"']+)/i.exec(line.slice(m.index! + m[0].length))?.[1].toLowerCase() ?? "";
      const same = [n];
      if (/^sec|^s$/.test(unit)) same.push(n / 60);
      if (/^min/.test(unit)) same.push(n * 60);
      if (/^(ft|feet|foot|')$/.test(unit)) same.push(n * 12);
      if (/^(in|inch|inches|")$/.test(unit)) same.push(n / 12, n * 2.54);
      if (/^(cm|centimet\w+)$/.test(unit)) same.push(n / 2.54);
      if (/^(mm|millimet\w+)$/.test(unit)) same.push(n / 25.4, n / 10);
      if (/^(m|meters?|metres?|kg)$/.test(unit)) same.push(n * 100, n * 1000);
      if (!same.some(has) && !missing.includes(m[0])) missing.push(m[0]);
    }
  }
  return missing;
}

/** This season's name (tools/ask/library/rules). */
const SEASON = "2026-27";

/** The model learned from older seasons and calls this one by their years, also when it goes by this season's rules. */
export function fixSeason(answer: string, read: string): string {
  return answer.replace(
    /\b(20[12]\d)(\s?[-–/]\s?(?:20)?[12]\d)?(?= (?:(?:FTC|FIRST|BIOBUZZ|FIRST Tech Challenge) )*(?:season|rules|manual|game|competition)\b)/gi,
    (years, first) => (read.includes(first) || Number(first) >= 2026 ? years : SEASON)
  );
}

/** Takes out rule numbers that it didn't read, where they are only a reference: "(G450)". */
export function dropRules(answer: string, rules: string[]): string {
  return rules
    .filter((rule) => /^[A-Z]\d{3}$/.test(rule))
    .reduce((text, rule) => text.replace(new RegExp("\\s*\\((?:rule |see )?" + rule + "\\)", "g"), ""), answer);
}

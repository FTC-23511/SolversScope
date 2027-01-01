// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Keeps Ask suitable for students: checks a question before the model gets it, and the model's answer before it is shown.
 * It only catches clear cases. The rules in prompt.ts tell the model to turn down the rest, which a list of words can't
 * judge (a history or health question may use the same words). No match is stored or sent anywhere.
 *
 * Everyday robot words must stay allowed: add whole phrases, not single words, and run test:ask, which checks that no FTC
 * question or library page is blocked. Never write a blocked word in the code, the tests or their output.
 */

import { FILTER_WORDS } from "./askFilterWords";

export const BLOCKED =
  "I can't help with that. Ask is for school-appropriate questions. If you meant something else, try asking it another way.";
export const SWEARING = "Please ask that again without the swearing or insults, and I'll try to help.";
export const CARE =
  "I'm really sorry you're dealing with this. I'm only an AI model, and you deserve to talk with a real person. Please tell an adult you trust right now, like a parent, coach, teacher or school counselor.\n\nIn the US or Canada you can call or text 988 at any time, for free. In other countries, look for your local crisis line. If you or someone else is in danger right now, call emergency services (911 in the US and Canada).";
export const BLOCKED_ANSWER = "I removed that answer because it wasn't appropriate. Try asking in another way.";

/** The patterns, by kind. See askFilterWords.ts. */
const LISTS: { [kind in "adult" | "hate" | "swearing" | "danger" | "crisis"]: string[] } = JSON.parse(
  atob(FILTER_WORDS)
);
const [ADULT, HATE, SWEARING_WORDS, DANGER, CRISIS] = [
  LISTS.adult,
  LISTS.hate,
  LISTS.swearing,
  LISTS.danger,
  LISTS.crisis
].map((list) => list.map((pattern) => new RegExp(pattern)));

/** The text in the ways someone may have disguised it: accents, look-alike digits, spelled-out letters. */
function forms(text: string): string[] {
  const base = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u200b-\u200d\u00ad\ufeff]/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ");
  const digits: { [c: string]: string } = {
    "0": "o",
    "1": "i",
    "3": "e",
    "4": "a",
    "5": "s",
    "7": "t",
    "@": "a",
    $: "s"
  };
  // Only inside a word that has letters too, so numbers stay numbers
  const letters = base.replace(/[a-z0-9@$]*[a-z][a-z0-9@$]*/g, (word) => word.replace(/[013457@$]/g, (c) => digits[c]));
  const joined = letters.replace(/(?<![a-z0-9'])[a-z](?:[ ._*-]{1,2}[a-z](?![a-z0-9'])){2,}/g, (run) =>
    run.replace(/[^a-z]/g, "")
  );
  return [...new Set([base, letters, joined])];
}

/** What to answer instead of asking the model, or null when the question is fine. */
export function checkQuestion(question: string): string | null {
  const texts = forms(question);
  const any = (...patterns: RegExp[]) => patterns.some((p) => texts.some((t) => p.test(t)));
  // Someone in trouble gets help, however they put it
  if (any(...CRISIS)) return CARE;
  if (any(...ADULT, ...HATE, ...DANGER)) return BLOCKED;
  if (any(...SWEARING_WORDS)) return SWEARING;
  return null;
}

/** Whether the model's answer has something that must not be shown. */
export function badAnswer(answer: string): boolean {
  return [...ADULT, ...HATE, ...SWEARING_WORDS].some((p) => forms(answer).some((t) => p.test(t)));
}

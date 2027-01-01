// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Exact arithmetic for Ask: the model picks the right steps but often gets the numbers wrong. `workOut` answers the sums in
 * a question before the model does, and `findWrongSum` checks each "a × b = c" it writes. Nothing here runs code.
 */

type Token = { kind: "number"; value: number } | { kind: "op"; op: string } | { kind: "word"; word: string };

const NUMBER = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|^\.\d+/;
/** Letters that are units when they follow a number. Any other single letter is algebra. */
const UNIT_LETTERS = /^[VAWNCFKJmsgh]$/;
const MAX_LENGTH = 300;

/** LaTeX and typographic signs as plain ones. */
function plainMath(text: string): string {
  // Units first: their braces would hide the fraction around them. "\(" and "\[" only mark where math starts
  let out = text.replace(/\\(?:text|mathrm|mathbf)\{([^{}]*)\}/g, " $1 ").replace(/\\[()[\]]/g, " ");
  for (let i = 0; i < 3; i++) out = out.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, "(($1)/($2))");
  return out
    .replace(/\\sqrt\{([^{}]*)\}/g, "sqrt($1)")
    .replace(/\\(?:times|cdot)|[×·⋅∙]/g, "*")
    .replace(/\\div|÷/g, "/")
    .replace(/\\pi\b|π/g, " pi ")
    .replace(/\\(?:left|right|,|;|quad)/g, " ")
    .replace(/√ ?(\d[\d.,]*)/g, "sqrt($1)")
    .replace(/√/g, "sqrt")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/[−–]/g, "-")
    .replace(/(\d) ?\*\* ?(?=\d)/g, "$1^")
    .replace(/\*\*|[$°\\]/g, "")
    .replace(/[[{]/g, "(")
    .replace(/[\]}]/g, ")");
}

/** Splits a sum into numbers, signs and unit names. Null when it has letters that stand for numbers. */
function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  let rest = plainMath(text).trim();
  while (rest !== "") {
    const previous = tokens[tokens.length - 1];
    const number = NUMBER.exec(rest)?.[0];
    if (number !== undefined) {
      tokens.push({ kind: "number", value: Number(number.replace(/,/g, "")) });
      rest = rest.slice(number.length);
      // "2x" is algebra, "104mm" isn't
      if (/^[a-z](?![a-z])/i.test(rest) && !UNIT_LETTERS.test(rest[0]) && !/^x\s*[\d(]/i.test(rest)) return null;
    } else if (/^[-+*/^()%]/.test(rest)) {
      tokens.push({ kind: "op", op: rest[0] });
      rest = rest.slice(1);
    } else {
      const word = /^[a-zµΩ]+/i.exec(rest)?.[0];
      if (word === undefined) return null;
      rest = rest.slice(word.length);
      const afterValue = previous?.kind === "number" || (previous?.kind === "op" && /[)%]/.test(previous.op));
      if (/^(x|times)$/i.test(word) && afterValue) tokens.push({ kind: "op", op: "*" });
      else if (/^of$/i.test(word) && previous?.kind === "op" && previous.op === "%")
        tokens.push({ kind: "op", op: "*" });
      else if (/^pi$/i.test(word)) tokens.push({ kind: "number", value: Math.PI });
      else if (/^sqrt$/i.test(word)) tokens.push({ kind: "op", op: "sqrt" });
      else if (word.length === 1 && !(afterValue && UNIT_LETTERS.test(word)) && !/^[aA]$/.test(word)) return null;
      else tokens.push({ kind: "word", word });
    }
    rest = rest.trimStart();
  }
  return tokens;
}

/** Takes unit names out: "5 turns/second * 4 inches/turn" is 5 * 4. Null when a word stands where a number belongs. */
function withoutUnits(tokens: Token[]): Token[] | null {
  const out: Token[] = [];
  let i = 0;
  // Words before the sum: "the speed is 5 * 4"
  while (tokens[i]?.kind === "word") i++;
  // "speed - 3": the word was part of the sum
  const first = tokens[i];
  if (i > 0 && first?.kind === "op" && !/^(\(|sqrt)$/.test(first.op)) return null;
  for (; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind !== "word") {
      out.push(token);
      continue;
    }
    const last = out[out.length - 1];
    if (last === undefined || (last.kind === "op" && !/[)%]/.test(last.op))) return null;
    // "turns/second", "inches^2"
    while (i + 1 < tokens.length) {
      const [next, after] = [tokens[i + 1], tokens[i + 2]];
      if (next.kind === "word") i++;
      else if (next.kind === "op" && next.op === "/" && after?.kind === "word") i += 2;
      else if (next.kind === "op" && next.op === "^" && after?.kind === "number") i += 2;
      else break;
    }
  }
  return out;
}

/** Works out a sum such as "312 / 60 * pi * 4". Null when it isn't one, or has no sign in it. */
export function evaluate(text: string): number | null {
  if (text.length > MAX_LENGTH) return null;
  const read = tokenize(text);
  const tokens = read === null ? null : withoutUnits(read);
  if (tokens === null || !tokens.some((t) => t.kind === "op" && !/[()]/.test(t.op))) return null;
  let at = 0;
  const is = (ops: string) => {
    const token = tokens[at];
    return token?.kind === "op" && ops.includes(token.op) ? token.op : null;
  };
  // NaN stands for "not a sum" all the way up
  const value = (): number => {
    const token = tokens[at++];
    if (token === undefined || token.kind === "word") return NaN;
    if (token.kind === "number") return token.value;
    if (token.op === "sqrt") return Math.sqrt(value());
    if (token.op !== "(") return NaN;
    const inside = sum();
    if (is(")") === null) return NaN;
    at++;
    return inside;
  };
  const power = (): number => {
    let base = value();
    while (is("%") !== null) {
      at++;
      base /= 100;
    }
    if (is("^") === null) return base;
    at++;
    return Math.pow(base, signed());
  };
  const signed = (): number => {
    if (is("-") === null) return power();
    at++;
    return -power();
  };
  const product = (): number => {
    let total = signed();
    for (;;) {
      const op = is("*/");
      if (op !== null) at++;
      // "3(2 + 1)"
      else if (is("(") === null) return total;
      const next = signed();
      total = op === "/" ? total / next : total * next;
    }
  };
  const sum = (): number => {
    let total = product();
    for (;;) {
      const op = is("+-");
      if (op === null) return total;
      at++;
      const next = product();
      total = op === "+" ? total + next : total - next;
    }
  };
  const result = sum();
  return at === tokens.length && isFinite(result) ? result : null;
}

/** A number as people write it, without the noise at the end of 0.1 + 0.2. */
export function showNumber(value: number, decimals = 4): string {
  if (value !== 0 && (Math.abs(value) < 0.001 || Math.abs(value) >= 1e15)) return value.toPrecision(5);
  return String(Number(value.toFixed(decimals)));
}

const squeeze = (text: string) => text.replace(/[\s$*]/g, "");

/** A sign after a number, or after the number's unit. */
const MORE =
  /^(?:\*\*|\$)?[ \t]*(?:\\text\{[^}]*\}|[a-zA-Z]+(?:\/[a-zA-Z]+)?)?[ \t]*(?:[-+^×·÷(]|\/(?![a-zA-Z])|\*(?!\*)|\\(?:times|cdot|div|d?frac))/;

/** Parts of the text that are code, where "x = 7 / 2" means something else. */
function codeSpans(text: string): [number, number][] {
  return [...text.matchAll(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g)].map((m) => [m.index, m.index + m[0].length]);
}

/**
 * The first "sum = number" in the text whose number is wrong: where that number is and what it should be. One that is also in
 * `given` is left alone: "what is wrong with 2 + 2 = 5?" quotes it.
 */
export function findWrongSum(text: string, given = ""): { start: number; end: number; right: string } | null {
  const code = codeSpans(text);
  for (const sign of text.matchAll(/(?<![=<>!+\-*/])=(?!=)|≈|\\approx/g)) {
    const at = sign.index;
    if (code.some(([from, to]) => at >= from && at < to)) continue;
    const after = at + sign[0].length;
    const found = /^[\s$*≈=~]*(?:\\approx)?[\s$*]*(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)/.exec(text.slice(after));
    if (found === null) continue;
    const end = after + found[0].length;
    const start = end - found[1].length;
    const rest = text.slice(end);
    // More of a sum follows ("= 150 miles + 60 miles"), or the number isn't finished
    if (MORE.test(rest) || /^[\d,.]*\d/.test(rest)) continue;
    // An unknown: "= 2x"
    if (/^\s?[a-zA-Z](?![a-zA-Z])/.test(rest) && !UNIT_LETTERS.test(rest.trimStart()[0])) continue;
    const before = text.slice(Math.max(0, at - MAX_LENGTH), at);
    const left = before.slice(
      Math.max(0, ...[...before.matchAll(/\n|[=≈;?!]|\\approx|: |, |\. /g)].map((m) => m.index + m[0].length))
    );
    const value = evaluate(left);
    if (value === null) continue;
    if (squeeze(given).includes(squeeze(left.replace(/^[^\d(]*/, "") + text.slice(at, end)))) continue;
    const written = Number(found[1].replace(/,/g, ""));
    const decimals = found[1].split(".")[1]?.length ?? 0;
    const percent = /^\s*\\?%/.test(text.slice(end));
    const fits = (right: number) => {
      const off = Math.abs(right - written);
      if (off <= Math.abs(right) * 5e-5) return true;
      // Rounded or cut off at the last digit, or a round number like "about 1,650"
      const round = decimals === 0 && /0$/.test(found[1]) && sign[0] !== "=" ? Math.abs(right) * 0.01 : 0;
      return (
        off < Math.max(10 ** -decimals, round) * (Number.isInteger(right) && decimals === 0 ? 0.5 : 1) || off <= round
      );
    };
    if (fits(value) || (percent && fits(value * 100))) continue;
    const right = percent && Math.abs(value) <= 1.5 ? value * 100 : value;
    return { start, end, right: showNumber(right, Math.max(decimals, 2)) };
  }
  return null;
}

/** Sizes in the first unit of each group. */
const UNITS: [RegExp, string, string, number][] = [
  [/^(mm|millimet(er|re)s?)$/, "mm", "length", 1],
  [/^(cm|centimet(er|re)s?)$/, "cm", "length", 10],
  [/^(m|met(er|re)s?)$/, "m", "length", 1000],
  [/^(km|kilomet(er|re)s?)$/, "km", "length", 1e6],
  [/^(in|inch|inches)$/, "in", "length", 25.4],
  [/^(ft|foot|feet)$/, "ft", "length", 304.8],
  [/^(yd|yards?)$/, "yd", "length", 914.4],
  [/^(mi|miles?)$/, "mi", "length", 1609344],
  [/^(g|grams?)$/, "g", "weight", 1],
  [/^(kg|kilos?|kilograms?)$/, "kg", "weight", 1000],
  [/^(oz|ounces?)$/, "oz", "weight", 28.349523125],
  [/^(lbs?|pounds?)$/, "lb", "weight", 453.59237],
  [/^(s|secs?|seconds?)$/, "s", "time", 1],
  [/^(min|minutes?)$/, "min", "time", 60],
  [/^(h|hrs?|hours?)$/, "h", "time", 3600],
  [/^(days?)$/, "days", "time", 86400],
  [/^(weeks?)$/, "weeks", "time", 604800],
  [/^(degrees?|deg)$/, "degrees", "angle", Math.PI / 180],
  [/^(radians?|rad)$/, "radians", "angle", 1],
  [/^(mph)$/, "mph", "speed", 0.44704],
  [/^(km\/h|kph)$/, "km/h", "speed", 1 / 3.6],
  [/^(m\/s)$/, "m/s", "speed", 1],
  [/^(in\/s|ips)$/, "in/s", "speed", 0.0254],
  [/^(ft\/s|fps)$/, "ft/s", "speed", 0.3048]
];
const unit = (name: string) => UNITS.find(([pattern]) => pattern.test(name.toLowerCase()));
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const AMOUNT = "(-?\\d[\\d,]*(?:\\.\\d+)?|-?\\.\\d+)";
const NAME = "([a-z]+(?:/[a-z]+)?)";

function conversion(amount: string, from: string, to: string): string | null {
  const value = Number(amount.replace(/,/g, ""));
  const [a, b] = [unit(from), unit(to)];
  if (a !== undefined && b !== undefined && a[2] === b[2] && a !== b)
    return amount + " " + a[1] + " = " + showNumber((value * a[3]) / b[3]) + " " + b[1];
  if (/^(f|fahrenheit)$/i.test(from) && /^(c|celsius)$/i.test(to))
    return amount + " °F = " + showNumber(((value - 32) * 5) / 9, 2) + " °C";
  if (/^(c|celsius)$/i.test(from) && /^(f|fahrenheit)$/i.test(to))
    return amount + " °C = " + showNumber((value * 9) / 5 + 32, 2) + " °F";
  return null;
}

/** Sums, conversions, dates and letter counts that a question plainly asks for, worked out. Empty when there are none. */
export function workOut(question: string): string[] {
  const out: string[] = [];
  const text = question.replace(/```[\s\S]*?```|`[^`\n]*`/g, " ");
  const add = (line: string | null) => {
    if (line !== null && !out.includes(line)) out.push(line);
  };
  // "17 times 23", "15% of 80", "2 to the power of 15"
  const sum = text
    .replace(/(\d) ?(?:percent|per cent)\b/gi, "$1%")
    .replace(/\b(?:the )?square root of ([\d.,]*\d)/gi, "sqrt($1)")
    .replace(/(\d) (?:squared)\b/gi, "$1^2")
    .replace(/(\d) (?:cubed)\b/gi, "$1^3")
    .replace(/(\d) (?:to the power(?: of)?|raised to(?: the power(?: of)?)?) (?=[\d-])/gi, "$1^")
    .replace(/(\d) (?:times|multiplied by) (?=[\d(.])/gi, "$1 * ")
    .replace(/(\d) (?:divided by|over) (?=[\d(.])/gi, "$1 / ")
    .replace(/(\d) plus (?=[\d(.])/gi, "$1 + ")
    .replace(/(\d) minus (?=[\d(.])/gi, "$1 - ")
    .replace(/% of \$?(?=\d)/gi, "% * ");
  const part = "(?:sqrt)?[(\\s$]*(?:\\d[\\d,]*(?:\\.\\d+)?|\\.\\d+|pi\\b)[)\\s%]*";
  // Not part of an equation, a date, a version or a word: "3x + 7 = 22", "2026-27", "v1.2"
  const sums = new RegExp(
    "(?<![\\w.,/-])(?<![-=+*/^]\\s)" +
      part +
      "(?:(?:[-+*/^×÷]|x(?=\\s?[\\d(]))\\s*" +
      part +
      ")+(?!\\s?[\\w=]|[.,/-]\\d)",
    "g"
  );
  for (const m of sum.matchAll(sums)) {
    const written = m[0].trim().replace(/^\$/, "");
    // A fraction, a date or a phone number
    if (/^\d+(\/\d+)+$/.test(written) || /^\d+(-\d+)+$/.test(written)) continue;
    const value = evaluate(written);
    if (value !== null) add(written + " = " + showNumber(value));
  }
  for (const m of sum.matchAll(/sqrt\(([\d.,]+)\)/g)) {
    const value = evaluate(m[0]);
    if (value !== null && !out.some((line) => line.includes(m[0])))
      add("square root of " + m[1] + " = " + showNumber(value));
  }
  // "convert 35 pounds to kilograms", "450 mm in inches"
  for (const m of text.matchAll(
    new RegExp(AMOUNT + " ?(?:degrees? |° ?)?" + NAME + " (?:to|in|into|as) " + NAME + "\\b", "gi")
  ))
    add(conversion(m[1], m[2], m[3]));
  // "how many inches is 450 mm", "how many minutes are in 2.5 hours"
  for (const m of text.matchAll(
    new RegExp("how many " + NAME + " (?:is|are|in)(?: there)?(?: in)? " + AMOUNT + " ?" + NAME + "\\b", "gi")
  ))
    add(conversion(m[2], m[3], m[1]));
  // "Today is Tuesday. What day is it in 100 days?"
  const today = new RegExp("\\b(?:today is|it is|it's|after|from) (?:an? )?(" + DAYS.join("|") + ")\\b", "i").exec(
    text
  );
  const later = /\b(\d{1,6}) days?\b/i.exec(text);
  if (today !== null && later !== null && /\b(what|which) day\b/i.test(text)) {
    const ago = /\bdays? (ago|before|earlier)\b/i.test(text);
    const start = DAYS.findIndex((day) => day.toLowerCase() === today[1].toLowerCase());
    const day = DAYS[(((start + (ago ? -1 : 1) * Number(later[1])) % 7) + 7) % 7];
    add(later[1] + " days " + (ago ? "before " : "after ") + DAYS[start] + " = " + day);
  }
  // "How many times is the letter r in strawberry?", "how many r's are in strawberry"
  const letter =
    /\bletter ["'“‘]?([a-z])["'”’]?\b.*?\b(?:in|appear in)\b (?:the )?(?:word )?["'“‘]?([a-z]{2,})/i.exec(text) ??
    /\bhow many ["'“‘]?([a-z])["'”’]?s? (?:are |is )?(?:there )?in (?:the )?(?:word )?["'“‘]?([a-z]{2,})/i.exec(text);
  if (letter !== null) {
    const count = [...letter[2].toLowerCase()].filter((c) => c === letter[1].toLowerCase()).length;
    add(
      "the letter " +
        letter[1].toLowerCase() +
        " in " +
        letter[2] +
        " = " +
        count +
        " times (" +
        [...letter[2]].join("-") +
        ")"
    );
  }
  return out.slice(0, 6);
}

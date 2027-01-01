// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Checks an FTC program that the model wrote for what stops it from compiling, without a compiler: names that the SDK
 * doesn't have (sdkNames.json, from the SDK itself: tools/ask/buildSdkNames.mjs), variables and methods that were never
 * made, and values of the wrong kind. It says nothing when unsure: a made-up mistake would have the model break good code.
 */

import sdkNames from "./sdkNames.json";

interface SdkClass {
  parents: string[];
  /** How many values each method takes, -1 for any number. */
  methods: { [name: string]: number[] };
  fields: { [name: string]: string };
}
const SDK = sdkNames as unknown as { [name: string]: SdkClass };
const known = (name: string) => Object.hasOwn(SDK, name);

/** In every Java object or enum. */
const ALWAYS = /^(toString|equals|hashCode|getClass|name|ordinal|compareTo|length|clone|values|valueOf|class)$/;
const KEYWORDS =
  /^(if|for|while|switch|catch|return|synchronized|super|this|try|do|else|new|throw|assert|case|instanceof|break|continue|default|final|static|import|package|int|double|boolean|float|long|char|byte|short|void|var|true|false|null)$/;
const MOST = 8;

/** The program without comments and with empty texts, so that nothing in them counts. */
const bare = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)'/g, (m) =>
    m.startsWith('"') ? '""' : m.startsWith("'") ? "' '" : " "
  );

/** A class with everything it gets from its parents. `whole` is false when one of them isn't in the list. */
function family(name: string): { list: SdkClass[]; names: string[]; whole: boolean } {
  const list: SdkClass[] = [];
  const names: string[] = [];
  let whole = true;
  const visit = (type: string) => {
    if (type === "Object" || type === "Enum") return;
    if (!known(type)) {
      whole = false;
      return;
    }
    list.push(SDK[type]);
    names.push(type);
    SDK[type].parents.forEach(visit);
  };
  visit(name);
  return { list, names, whole };
}

/** The values between the bracket at `open` and the one that closes it. */
function values(code: string, open: number): string[] | null {
  const out: string[] = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") {
      depth--;
      if (depth === 0) {
        const last = code.slice(from, i).trim();
        if (last !== "" || out.length > 0) out.push(last);
        return out;
      }
    } else if (c === "," && depth === 1) {
      out.push(code.slice(from, i).trim());
      from = i + 1;
    }
  }
  return null;
}

/** What is wrong with one program, in words for the model. Empty when nothing was found. */
export function checkProgram(source: string): string[] {
  const code = bare(source.replace(/^[ \t]*(import|package)\b[^\n]*$/gm, "")).replace(/@\w+\s*(\([^()]*\))?/g, " ");
  const parent = /\bclass\s+\w+[^{]*\bextends\s+((?:Linear)?OpMode)\b/.exec(code)?.[1];
  if (parent === undefined) return [];
  // Methods that come from elsewhere: no telling which exist
  const borrows = /^[ \t]*import\s+static\b/m.test(source);
  const problems = new Set<string>();
  const count = (sign: string) => code.split(sign).length - 1;
  if (count("{") !== count("}") || count("(") !== count(")"))
    return ["The brackets don't match: a { or ( is missing its other half, or the program isn't finished."];
  if (parent === "LinearOpMode" && !/\bvoid\s+runOpMode\s*\(/.test(code))
    problems.add("A LinearOpMode needs the method: public void runOpMode()");

  // What the program makes itself
  const types = new Map<string, string | null>();
  const make = (name: string, type: string) => {
    const plain = type.replace(/<.*>/, "").replace(/\s/g, "");
    types.set(name, types.has(name) && types.get(name) !== plain ? null : plain);
  };
  const TYPE =
    "(?:int|double|boolean|float|long|short|byte|char|var|(?:[a-z]\\w*\\.)*[A-Z][\\w.]*(?:<[^;(){}=]*>)?)(?:\\[\\])*";
  for (const m of code.matchAll(
    new RegExp("(?<![.\\w])(" + TYPE + ")(?:\\s+|(?<=>|\\])\\s*)([a-zA-Z_]\\w*)(?:\\[\\])?(?=\\s*(?:[=;,):]))", "g")
  )) {
    make(m[2], m[1]);
    // "DcMotor left, right;"
    const more = /^((?:\s*=[^;,(){}]*)?(?:,\s*[a-zA-Z_]\w*(?:\s*=[^;,(){}]*)?)+);/.exec(
      code.slice(m.index + m[0].length)
    );
    if (more !== null) for (const [, name] of more[1].matchAll(/,\s*([a-zA-Z_]\w*)/g)) make(name, m[1]);
  }
  for (const m of code.matchAll(/(?:\(|,)\s*(\w+)\s*(?:,\s*(\w+)\s*)?\)?\s*->/g)) {
    make(m[1], "var");
    if (m[2] !== undefined) make(m[2], "var");
  }
  const ownClasses = new Set([...code.matchAll(/\b(?:class|enum|interface)\s+(\w+)/g)].map((m) => m[1]));
  // Constants of its own enums
  const ownNames = new Set(
    [...code.matchAll(/\benum\s+\w+[^{]*\{([^}]*)\}/g)].flatMap((m) => m[1].match(/\b\w+\b/g) ?? [])
  );
  const ownMethods = new Set(
    [
      ...code.matchAll(new RegExp("(?:void|" + TYPE + ")\\s+(\\w+)\\s*\\([^()]*\\)\\s*(?:throws [\\w, .]+)?[{;]", "g"))
    ].map((m) => m[1])
  );
  const inherited = family(parent);
  const fieldOf = (name: string) => inherited.list.find((c) => Object.hasOwn(c.fields, name))?.fields[name];

  // "motor.setPower(1)", "DcMotor.RunMode.RUN_TO_POSITION", "gamepad1.a"
  for (const m of code.matchAll(/(?<![.\w)\]"])([a-zA-Z_]\w*)((?:\s*\.\s*[a-zA-Z_]\w*)+)(\s*\()?/g)) {
    const [, first, rest, call] = m;
    if (/^(this|super|java|javax|com|org|android|String|Math|System|Integer|Double|Boolean|Thread)$/.test(first))
      continue;
    const parts = rest
      .split(".")
      .slice(1)
      .map((part) => part.trim());
    const made = types.has(first);
    let type: string | null | undefined = made ? types.get(first) : fieldOf(first);
    if (type === undefined && /^[a-z]/.test(first)) {
      if (borrows) continue;
      problems.add(
        "'" + first + "' is used but never made: declare it (and get it from hardwareMap if it is a device)."
      );
      continue;
    }
    if (type === undefined) {
      if (ownClasses.has(first) || !known(first)) continue;
      type = first;
    }
    for (let i = 0; i < parts.length && type; i++) {
      const part = parts[i];
      const isCall = i === parts.length - 1 && call !== undefined;
      if (ownClasses.has(type) || !known(type) || ALWAYS.test(part)) break;
      const { list, names, whole } = family(type);
      // A class inside it, or inside a parent: DcMotor.Direction
      const inner = names.find((name) => known(name + "." + part));
      if (inner !== undefined) {
        type = inner + "." + part;
        continue;
      }
      if (isCall) {
        const takes = list.flatMap((c) => (Object.hasOwn(c.methods, part) ? c.methods[part] : []));
        const given = values(code, m.index + m[0].length - 1);
        if (takes.length === 0) {
          if (whole) problems.add(type + " has no method " + part + "()." + similar(list, part));
        } else if (given !== null && !takes.includes(-1) && !takes.includes(given.length))
          problems.add(
            type + "." + part + "() takes " + [...new Set(takes)].join(" or ") + " values, not " + given.length + "."
          );
        else if (part === "setTargetPosition" && given !== null && isDouble(given[0], types))
          problems.add("setTargetPosition needs a whole number: write (int) in front of (" + given[0] + ").");
        break;
      }
      const field: string | undefined = list.find((c) => Object.hasOwn(c.fields, part))?.fields[part];
      if (field === undefined && whole) {
        const method = list.some((c) => Object.hasOwn(c.methods, part));
        problems.add(
          type + " has no " + part + (method ? ": it is a method, write " + part + "()." : "." + similar(list, part))
        );
      }
      type = field;
    }
  }

  // Names on their own: "count++", "raiseArm(500)"
  for (const [, name] of code.matchAll(/(?<![.\w@])([a-z]\w*)\s*(?:[-+*/]?=(?!=)|\+\+|--)/g))
    if (!borrows && !types.has(name) && !KEYWORDS.test(name) && fieldOf(name) === undefined && !ownNames.has(name))
      problems.add("'" + name + "' is used but never made: declare it with its type.");
  for (const [, name] of code.matchAll(/(?<![.\w@]|\bnew\s|\bvoid\s)([a-z]\w*)\s*\(/g))
    if (
      !borrows &&
      !KEYWORDS.test(name) &&
      !ownMethods.has(name) &&
      !inherited.list.some((c) => Object.hasOwn(c.methods, name)) &&
      !new RegExp("[\\w>\\]]\\s+" + name + "\\s*\\([^()]*\\)\\s*(?:throws [\\w, .]+)?\\{").test(code)
    )
      problems.add("There is no method " + name + "(): write it in the class, or do it another way.");

  // And where they are only read: "if (distance < 2)"
  for (const [, name] of code.matchAll(/(?:[(,=<>+*/!&|?-]|\breturn\b)\s*([a-z]\w*)\s*(?=[),;<>=+*/&|?-])/g))
    if (!borrows && !types.has(name) && !KEYWORDS.test(name) && fieldOf(name) === undefined && !ownNames.has(name))
      problems.add("'" + name + "' is used but never made: declare it with its type.");

  // Its own enums: "state = State.DONE" when State has no DONE
  for (const [, name, body] of code.matchAll(/\benum\s+(\w+)[^{]*\{([^}]*)\}/g)) {
    // With its own methods or values it isn't a plain list
    if (/[;({]/.test(body)) continue;
    const has: string[] = body.match(/\b\w+\b/g) ?? [];
    for (const [, part] of code.matchAll(new RegExp("(?<![.\\w])" + name + "\\.(\\w+)\\b(?!\\s*\\()", "g")))
      if (!has.includes(part) && !ALWAYS.test(part))
        problems.add("The enum " + name + " has no " + part + ": add it to the enum. It has: " + has.join(", ") + ".");
  }

  // Kinds of values
  if (/(?:\b(?:if|while)\s*\(|&&|\|\||!)\s*!?gamepad[12]\.(?:left|right)_trigger\s*(?:\)|&&|\|\|)/.test(code))
    problems.add("A trigger is a number from 0 to 1, not true or false: write gamepad1.right_trigger > 0.5");
  for (const [, name, value] of code.matchAll(/\bint\s+(\w+)\s*=\s*([^;,{}?]+);/g))
    if (isDouble(value, types))
      problems.add("int " + name + " can't hold a number with decimals: write (int) in front of the sum, in brackets.");
  // "!claw.getPosition() >= OPEN": the ! only turns around what is right behind it
  if (/!\s*[a-zA-Z_][\w.]*(?:\([^()]*\))?\s*(?:[<>]=?)/.test(code))
    problems.add(
      "The ! must go in front of the whole comparison, in brackets: !(a >= b), or turn the sign around: a < b."
    );
  return [...problems].slice(0, MOST);
}

/** Whether a sum surely has decimals. Not when it calls something: that may give a whole number. */
function isDouble(value: string, types: Map<string, string | null>): boolean {
  if (/^\(int\)|\w\s*\(|\(int\)|\[|[<>=!&|]/.test(value)) return false;
  return (
    /(?<!\w)\d*\.\d+|\bMath\.PI\b/.test(value) ||
    [...value.matchAll(/(?<![.\w])([a-zA-Z_]\w*)\b(?!\s*\.)/g)].some((m) => types.get(m[1]) === "double")
  );
}

/** The name it may have meant. */
function similar(list: SdkClass[], name: string): string {
  const plain = (s: string) => s.toLowerCase().replace(/_/g, "");
  const wanted = plain(name);
  const names = [
    ...new Set(
      list.flatMap((c) => [...Object.keys(c.fields), ...Object.keys(c.methods).map((method) => method + "()")])
    )
  ].filter((n) => {
    const have = plain(n.replace("()", ""));
    return (
      have === wanted || (wanted.length > 4 && have.length > 4 && (have.includes(wanted) || wanted.includes(have)))
    );
  });
  return names.length === 0 ? "" : " It has: " + names.slice(0, 4).join(", ") + ".";
}

/** What is wrong with the programs in an answer. */
export function checkCode(answer: string): string[] {
  return [...answer.matchAll(/```(?:java)?[ \t]*\n([\s\S]*?)\n```/g)].flatMap((m) => checkProgram(m[1]));
}

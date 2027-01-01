// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The Ask tab's offline FTC library: short sections with a search over them. www/ask/library.json holds what ships (our
 * own rules sheet, FTC Docs, the SDK's sample OpModes, motor numbers; built by tools/ask/buildLibrary.ts). A copy of the
 * official manual can be added on each computer (askManual.ts); its text may not be redistributed, so it never ships.
 */

import { correctSpelling } from "./spelling";

export interface Section {
  /** Key of SOURCES. */
  source: string;
  title: string;
  text: string;
  /** Questions it answers, in everyday words (tools/ask/writeQuestions.ts). Only for the search. */
  asks?: string[];
}

export interface Library {
  /** Competition Manual version the rules sheet was written from, such as "TU15". */
  manualVersion: string;
  /** Date of that version. */
  manualDate: string;
  sections: Section[];
}

export const SOURCES: { [source: string]: string } = {
  rules: "rules sheet",
  manual: "official Competition Manual on this computer",
  basics: "FTC basics",
  tools: "software FTC teams use",
  java: "Java for FTC",
  programs: "complete FTC program that compiles",
  yours: "your file",
  docs: "FTC Docs",
  gm0: "Game Manual 0",
  frc: "WPILib docs, for FRC: the ideas apply but its classes are not in FTC",
  sample: "FTC SDK sample code",
  parts: "part numbers",
  robot: "Seattle Solvers robot"
};

const SECTION_CHARS = 1300;
/** What a question the section is known to answer adds to its score (a good word match is worth 10 to 20). */
const ASKED_WEIGHT = 9;
const GLOSSARY = 0.7;
/** This close to a known question, the library is searched before the model answers. */
const CLOSE = 0.36;
const STOP = new Set(
  "a an and are as at be by can could do does for from get has have how i if in is it its me my of on or our out should so that the their then there they this to us was we what when where which who why will with would you your ftc about tell explain show code example sample write please allowed many much need say says use".split(
    " "
  )
);
/** Words students use for the manual's words. */
const SAME: { [word: string]: string[] } = {
  size: ["dimension", "inch", "starting"],
  pollen: ["element"],
  nectar: ["element"],
  when: ["second", "minute", "last"],
  hold: ["control", "possess"],
  carry: ["hold", "control"],
  connecting: ["disconnect"],
  raspberry: ["coprocessor", "computer"],
  brother: ["child"],
  sister: ["child"],
  kid: ["child", "student", "people", "drive team"],
  glass: ["alliance area", "drive team"],
  elimination: ["playoff"],
  bracket: ["playoff"],
  sibling: ["child"],
  parent: ["adult", "student", "driver", "mentor"],
  mentor: ["coach", "student", "adult"],
  shoot: ["launch"],
  shooting: ["launch"],
  block: ["interfere", "strategic"],
  put: ["enter", "add"],
  long: ["minute", "second"],
  judged: ["interview"],
  where: ["localization", "location"],
  colour: ["color"],
  pages: ["limit"],
  big: ["size", "inch"],
  preload: ["loaded"],
  preloaded: ["loaded"],
  inspected: ["inspection"],
  tall: ["high", "height"],
  eye: ["glasses", "safety"],
  goggles: ["glasses", "safety"],
  dimensions: ["size", "inch"],
  autonomous: ["auto"],
  auto: ["autonomous"],
  points: ["score", "point"],
  worth: ["point"],
  score: ["point", "scoring"],
  penalty: ["foul", "violation"],
  penalties: ["foul", "violation"],
  ball: ["pollen", "nectar"],
  balls: ["pollen", "nectar"],
  weigh: ["weight"],
  heavy: ["weight"],
  endgame: ["park"],
  pin: ["pinning"],
  wifi: ["wireless", "wi"],
  notebook: ["portfolio"],
  judging: ["judge", "award", "interview"],
  worlds: ["championship"],
  advance: ["advancement"],
  code: ["opmode"],
  camera: ["webcam", "vision"],
  odometry: ["localization", "pinpoint", "otos"],
  gyro: ["imu"],
  heading: ["imu", "yaw"]
};

function stem(word: string): string {
  if (word.length < 4 || /\d/.test(word)) return word.replace(/^(\w\w)s$/, "$1");
  return (
    word
      .replace(/ies$/, "y")
      .replace(/(s|x|z|ch|sh)es$/, "$1")
      .replace(/([^s])s$/, "$1")
      .replace(/(?<=\w{4})(ing|ed|ions?)$/, "")
      // tipping, pinned: tip, pin
      .replace(/([bdgmnprt])\1$/, "$1")
      .replace(/(?<=\w{3})e$/, "")
  );
}

/** Names that are written as one word or two. */
function splitNames(text: string): string {
  return text
    .replace(/april ?tag/g, "april tag")
    .replace(/pedro ?path/g, "pedro path")
    .replace(/road ?runner/g, "road runner")
    .replace(/\bop mode/g, "opmode")
    .replace(/\btele[ -]op\b/g, "teleop")
    .replace(/solvers ?lib/g, "solvers lib")
    .replace(/meep ?meep/g, "meep meep");
}

export function terms(text: string): string[] {
  return splitNames(text.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase())
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "" && !STOP.has(w))
    .map(stem);
}

const FTC_WORDS =
  /\b([IEAGRTC]\d{3}|ftc|first tech|biobuzz|hives?|nectar|pollen|alliances?|robots?|drivetrain|mecanum|swerve|motors?|servos?|encoders?|odometry|dead ?wheels?|pinpoint|otos|limelight|webcam|imu|gamepad|op ?modes?|teleop|tele-op|auto|autonomous|endgame|hardware ?map|set ?power|set ?position|april ?tags?|(control|expansion) hubs?|balls|rankings?|qualifiers?|driver station|driver hub|portfolio|engineering notebooks?|judges?|judging|(inspire|think|connect|reach|sustain|innovate|control|design|compass) award|ranking points?|swarm|pollinator|referees?|fouls?|penalty|penalties|(yellow|red) cards?|raspberry pi|safety glasses|legal|cameras?|lift|flywheel|bulk reads?|run_to_position|3d print\w*|launch(ing)?|leagues?|(distance|colou?r|touch) sensors?|the field|field size|scoring|pinning|robot inspection|gear ratios?|gearbox(es)?|sprockets?|timing belts?|linear slides?|drawer slides?|lead screws?|rigging|feedforward|kinematics|state machines?|holonomic|x-drive|dead ?wheels?|laser cut\w*|polycarbonate|PETG|XT ?30|integral windup|slew rate|the pits?|our pits?|loading zone|park(ing)?|qualif\w+|playoffs?|advance(ment)?|drive team|human player|coach|time-?outs?|the glass|gobilda|rev robotics|andymark|starting configuration|pneumatics?|solenoids?|(expansion|size|weight) limit|electromagnets?|relays?|suction|sdk|field-centric|preloads?|matches|match)\b/i;
/** Software that FTC teams use. Checked first: "compare Road Runner and Pedro" isn't about comparing runs. */
const TOOL_NAMES =
  /\b(pedro ?path\w*|road ?runner|solvers ?lib|ftc ?lib|next ?ftc|meep ?meep|(ftc|acme) dashboard|slothboard|easy ?open ?cv|vision ?portal|advantage ?kit|ftc ?scout|octo ?quad|pure pursuit|bezier|path[- ]?(following|followers?)|command[- ]based|(sloth|dairy)\b.*\b(ftc|library|hot reload|robot))\b/i;
/** Names that are also ordinary words or people's names: only in capitals or next to the right word. */
const TOOL_WORDS =
  /\bOPR\b|\bPanels\b|\b(in|use|using|with|install|installing|tune|tuning|setup|set up|or) [Pp]edro\b(?! ([A-Z]|pascal))|\b[Pp]edro ([23]|paths?|auto\w*|code|library|tun\w+|follower|constants|quickstart|visualizer)\b/;
const namesTool = (question: string) => TOOL_NAMES.test(question) || TOOL_WORDS.test(question);
const JAVA_WORDS =
  /\b(java|\w+Exception|stack trace|variables?|loops?|enums?|arrays?|lists?|interfaces?|inheritance|extends|constructors?|static|final|null|crash\w*|errors?|compil\w+|import|boolean|int|double|lambdas?|timers?|sleep|threads?|state machines?|toggle|op ?modes?|stuck|debug\w*|telemetry|subsystems?|classes|objects|methods?|programming|android studio|onbot|blocks)\b/i;
/** Java questions that only make sense for a robot. Plain Java questions are for the model itself. */
const FTC_JAVA =
  /\b(NullPointerException|TargetPositionNotSet\w*|ElapsedTime|LinearOpMode|opModeIsActive|opModeInInit|waitForStart|onbot|\w+WasPressed|unable to find a hardware device)\b|\bstuck in (init|loop|stop|start)\b/i;
/** FLOWER, GARDEN and CELL are also everyday words: they count in capitals or next to a game word. */
const GAME_PLACES =
  /\b(FLOWERS?|GARDENS?|CELLS?)\b|\b(flower|garden|cell)s?\b.*\b(score|scor\w+|points?|worth|own\w*)\b|\b(points?|score|scoring|own|tall|big|high)\b.*\b(flower|garden|cell)s?\b/;
/** Questions about what happened in the open log, or about SolversScope itself: other lookups answer those. */
const NOT_LIBRARY =
  /\b(did|was|were|happened|this (run|log|auto)|the log|open log|solversscope|shot lab|multisim|compare|drive sim|drive competition|auto check|leaderboard|telemetry tab|camera pov|tabs?|cad)\b|\bat \d+(\.\d+)? ?(s|sec|seconds)\b/i;

/** Whether the library should be searched before answering. The model is too small to decide that reliably. */
export function isFtcQuestion(question: string, library?: LibraryIndex): boolean {
  if (/\b[IEAGRT]\d{3}\b/.test(question)) return true;
  if (namesTool(question) || FTC_JAVA.test(question)) return true;
  if (NOT_LIBRARY.test(question)) return false;
  return FTC_WORDS.test(question) || GAME_PLACES.test(question) || (library?.closeness(question) ?? 0) >= CLOSE;
}

/** Whether the library could answer it at all: not about the open log or SolversScope. */
export function mayBeFtc(question: string): boolean {
  return !NOT_LIBRARY.test(question);
}

/** Splits long text at paragraph, then line, then sentence ends. */
export function chunk(source: string, title: string, text: string): Section[] {
  const out: string[] = [];
  let current = "";
  const add = (piece: string, joiner: string) => {
    if (current !== "" && current.length + piece.length > SECTION_CHARS) {
      out.push(current);
      current = "";
    }
    current += (current === "" ? "" : joiner) + piece;
  };
  for (const paragraph of text.trim().split(/\n\s*\n/)) {
    if (paragraph.length <= SECTION_CHARS) add(paragraph, "\n\n");
    else {
      for (const line of paragraph.split("\n")) {
        if (line.length <= SECTION_CHARS) add(line, "\n");
        else line.split(/(?<=[.;]) /).forEach((sentence) => add(sentence.slice(0, SECTION_CHARS), " "));
      }
    }
  }
  if (current.trim() !== "") out.push(current);
  return out.map((part, i) => ({ source, title: title + (i > 0 ? " (part " + (i + 1) + ")" : ""), text: part.trim() }));
}

/** Ranks sections by BM25, the title counting several times. */
export class LibraryIndex {
  private entries: {
    section: Section;
    counts: Map<string, number>;
    length: number;
    id: string | null;
    asks: Set<string>[];
  }[] = [];
  private seenIn = new Map<string, number>();
  private averageLength = 1;
  /** How often each word is written, as it is written. */
  private written = new Map<string, number>();

  constructor(
    public library: Library,
    /** Version of the official manual added on this computer, if any. */
    public addedManual: string | null = null
  ) {
    for (const section of library.sections) {
      for (const word of (section.title + " " + section.text).toLowerCase().match(/[a-z]+/g) ?? [])
        this.written.set(word, (this.written.get(word) ?? 0) + 1);
      const counts = new Map<string, number>();
      const title = terms(section.title);
      // Where it was found isn't what it says: "page" would match every rule
      const words = section.text.replace(/\(Manual (sections?|page)[^()]*\)\s*$/, "");
      const all = [...terms(words), ...title, ...title, ...title];
      all.forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
      counts.forEach((_, t) => this.seenIn.set(t, (this.seenIn.get(t) ?? 0) + 1));
      this.entries.push({
        section,
        counts,
        length: all.length,
        id: /^([A-Z]\d{3})\b/.exec(section.title)?.[1] ?? null,
        asks: (section.asks ?? []).map((question) => new Set(terms(question)))
      });
    }
    this.averageLength = this.entries.reduce((sum, e) => sum + e.length, 0) / Math.max(1, this.entries.length);
  }

  /** The question with its misspelled FTC words put right. */
  spell(question: string): string {
    return correctSpelling(question, (word) => this.written.get(word) ?? 0);
  }

  /** The rules asked about by number that don't exist this season. */
  unknownRules(question: string): string[] {
    const asked = [...new Set(question.toUpperCase().match(/\b[IEAGRT]\d{3}\b/g) ?? [])];
    return asked.filter((id) => !this.entries.some((e) => e.id === id));
  }

  private rarity(term: string): number {
    const seen = this.seenIn.get(term) ?? 0;
    return Math.log(1 + (this.entries.length - seen + 0.5) / (seen + 0.5));
  }

  /** How alike a question and one the section answers are, 0 to 1, rare words counting most. */
  private alike(question: Set<string>, ask: Set<string>): number {
    const size = (set: Set<string>) => [...set].reduce((sum, t) => sum + this.rarity(t) ** 2, 0);
    const shared = [...question].filter((t) => ask.has(t)).reduce((sum, t) => sum + this.rarity(t) ** 2, 0);
    return shared === 0 ? 0 : shared / Math.sqrt(size(question) * size(ask));
  }

  /** How close the closest question that the library answers is, 0 to 1. */
  closeness(question: string): number {
    // Sums are full of numbers too
    const wanted = new Set(terms(question).filter((t) => !/^\d/.test(t)));
    if (wanted.size < 2) return 0;
    return Math.max(0, ...this.entries.flatMap((e) => e.asks.map((ask) => this.alike(wanted, ask))));
  }

  /** `only`: the kind of section to look in. Whole programs are only found when asked for. */
  search(query: string, limit: number, only?: string): Section[] {
    // "How tall can our robot get?" is about the size rules, not about the tallest thing on the field
    if (
      /\bhow (tall|high|wide|big|large|long)\b.{0,20}\b(robot|bot|it) (be|get|reach|expand|extend|grow)\b/i.test(query)
    )
      query += " expansion limit starting configuration";
    // The number of teams decides it: that is in a table of its own
    if (/\bhow many alliances\b/i.test(query) && /\b(playoffs?|eliminations?|bracket|teams)\b/i.test(query))
      query += " are in the playoffs table 13-2";
    // "How many tips for the ranking point?": the rules call those POLLINATOR
    if (/\btips?\b/i.test(query) && /\b(ranking|rp)\b/i.test(query)) query += " pollinator thresholds";
    if (
      /\b(start|set ?up|begin|place)\b.*\brobot\b|\brobot\b.*\b(start|set ?up|begin|placed?)\b/i.test(query) &&
      !/\b(big|large|size|tall|wide|start(ing)? size|program|code|app|op ?mode|java)\b/i.test(query)
    )
      query += " must the robot start on the field";
    if (/\binspect\w*\b.*\b(again|change|changed|twice)\b|\bre-?inspect/i.test(query))
      query += " request re-inspection for robot changes";
    const asked = new Set(terms(query));
    // Each word of the question counts once: as itself, or a bit less as one of the manual's words for it
    const wanted = [...new Set(splitNames(query.toLowerCase()).split(/[^a-z0-9]+/))]
      .map((word) => [
        ...terms(word).map((term) => ({ term, weight: 1 })),
        ...(SAME[word] ?? SAME[word.replace(/s$/, "")] ?? []).flatMap(terms).map((term) => ({ term, weight: 0.6 }))
      ])
      .filter((group) => group.length > 0);
    const ids = (query.toUpperCase().match(/\b[A-Z]\d{3}\b/g) ?? []) as string[];
    // How the question was put says which kind of text answers it
    const wantsCode =
      /\b(code|sample|example|program|java|opmode|class|method)\b|\b(write|make|create|build|do)\b.*\b(auto|autonomous|teleop|paths?|curves?|trajector\w+)\b/i.test(
        query
      );
    const aboutJava = wantsCode || JAVA_WORDS.test(query);
    const aboutTool = namesTool(query) || /\b(limelight|pinpoint|otos)\b/i.test(query);
    const wantsRule =
      /\b(rule|legal|allow|allowed|illegal|penalty|foul|points?|score|scoring|worth|limit|maximum|many|can (we|i|you|a robot))\b/i.test(
        query
      );
    const wantsPoints = /\b(points?|worth)\b|\bscore\b.*\bfor\b/i.test(query);
    const wantsCount = /\bhow many\b/i.test(query);
    const favor: { [source: string]: number } = {
      rules: wantsCode ? 0.8 : wantsRule ? 1.5 : 1.2,
      manual: wantsCode ? 0.7 : 1,
      basics: 1.3,
      tools: !aboutTool ? 0.6 : wantsRule ? 0.9 : 1.3,
      docs: wantsCode ? 1 : wantsRule ? 0.6 : 0.85,
      // Community advice on building: never the source of a rule
      gm0: wantsCode ? 0.9 : wantsRule ? 0.5 : 0.95,
      frc: wantsCode ? 0.4 : wantsRule ? 0.3 : 0.7,
      java: aboutJava && !aboutTool ? 1.3 : 0.6,
      parts: 1.1,
      sample: wantsCode ? 1.3 : 0.6
    };
    const entries = this.entries.filter(({ section: { source } }) =>
      only === undefined ? source !== "programs" : source === only
    );
    const scored = entries.map((entry) => {
      const value = ({ term, weight }: { term: string; weight: number }) => {
        const count = entry.counts.get(term);
        if (count === undefined) return 0;
        return (
          (weight * this.rarity(term) * count * 2.2) /
          (count + 1.2 * (0.25 + (0.75 * entry.length) / this.averageLength))
        );
      };
      let score = wanted.reduce((sum, group) => sum + Math.max(...group.map(value)), 0);
      score += ASKED_WEIGHT * Math.max(0, ...entry.asks.map((ask) => this.alike(asked, ask)));
      score *= favor[entry.section.source] ?? 1;
      // Definitions repeat the rules in short: the rule itself has the limits and penalties
      if (entry.section.title.startsWith("Glossary")) score *= GLOSSARY;
      // What it is worth, not what is forbidden
      if (wantsPoints && /\bpoints?\b/i.test(entry.section.title)) score *= 1.3;
      if (wantsPoints && /penalty:/.test(entry.section.title)) score *= 0.75;
      if (wantsCount && !wantsPoints && /\bhow many\b/i.test(entry.section.title)) score *= 1.3;
      if (wantsCode && entry.section.title.endsWith("what it shows")) score *= 0.6;
      if (wantsCode && entry.section.source === "tools" && entry.section.text.includes("```")) score *= 1.5;
      // Lists the old names next to the new ones: only for those who ask about old code
      if (
        / 2 code in Pedro 3/.test(entry.section.title) &&
        !/\b(2|old|older|changed?|migrat\w+|upgrad\w+|updat\w+|pathBuilder|followPath|createFollower|setStartingPose|\w*TeleOpDrive|\w+Interpolation|BezierLine|PathChain)\b/i.test(
          query
        )
      )
        score *= 0.4;
      if (entry.id !== null && ids.includes(entry.id)) score += 100;
      return { section: entry.section, score };
    });
    const best = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
    // The manual repeats the rules sheet: leave room for both and for other sources
    const taken: { [source: string]: number } = {};
    return best
      .filter(({ section, score }) => {
        taken[section.source] = (taken[section.source] ?? 0) + 1;
        return (
          taken[section.source] <=
            (section.source === "rules" || only !== undefined || (aboutTool && section.source === "tools") ? 3 : 2) &&
          score >= best[0].score * 0.35
        );
      })
      .slice(0, limit)
      .map((s) => s.section);
  }
}

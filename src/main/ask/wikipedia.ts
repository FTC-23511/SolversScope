// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Searches the offline Wikipedia that ships beside the Ask model: one read-only database file with about half of each of
 * Wikipedia's top articles, as text (built by tools/ask/wikipedia/buildWikipedia.ts). It is too big to hold in memory, so it
 * stays on the disk and only the few articles that match are read. No Electron here: the tests and the build use it too.
 */

import { DatabaseSync, StatementSync } from "node:sqlite";
import zlib from "zlib";
import { terms } from "../../hub/ask/library";
import type { Passage } from "../../shared/ask";

export const WIKIPEDIA_FILE = "data.db";

/** An article's name the way it is looked up: no accents, capitals or punctuation. */
export function nameKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['\u2019]s\b/g, "")
    .replace(/['\u2019.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const PASSAGE_CHARS = 900;
const CANDIDATES = 12;
/** How much of the question, rare words counting most, a passage and its title must have. */
const MIN_COVERED = 0.5;
/** Words that say how a question is put, not what it is about. */
const ASKING = new Set(
  "a an and are as at be been being by can could did do does for from had has have how i if in is it its me my of on or our should so some than that the their them then there these they this those to us was we were what whats when where which while who whom whose why will with would you your about tell explain describe give name many much long old big tall far fast first most one two called made make mean means happen happened happens work works people person thing things use used start started end ended best good new year years time today".split(
    " "
  )
);

/** So that "discovered" also finds "discovery". */
const short = (term: string) => (PAST.get(term) ?? term).slice(0, 7);
const PAST = new Map(
  Object.entries({
    sank: "sink",
    sunk: "sink",
    won: "win",
    began: "begin",
    begun: "begin",
    wrote: "write",
    written: "write",
    built: "build",
    fought: "fight",
    fell: "fall",
    fallen: "fall",
    died: "die",
    death: "die"
  })
);
/** What the answer to a kind of question looks like. */
const ANSWERS: [RegExp, RegExp][] = [
  [/\b(when|(what|which) (year|date|century))\b/i, /\b(1\d|20)\d\d\b|\bBC\b/],
  [/\bhow (many|much|long|tall|deep|big|high|far|fast|old|wide|heavy)\b/i, /\d/],
  [/\b(population|diameter|height|length|distance|point|density|weight|mass|speed|wingspan|half-life)\b/i, /\d/]
];

export default class Wikipedia {
  private db: DatabaseSync;
  private byName: StatementSync;
  private byWords: StatementSync;
  private article: StatementSync;
  private seenIn: StatementSync;
  private count: number;

  constructor(path: string) {
    this.db = new DatabaseSync(path, { readOnly: true });
    this.byName = this.db.prepare("SELECT article FROM name WHERE key = ?");
    this.byWords = this.db.prepare(
      "SELECT rowid AS id, bm25(words, 6.0, 2.0, 1.0) AS score FROM words WHERE words MATCH ? ORDER BY score LIMIT 40"
    );
    this.article = this.db.prepare("SELECT title, links, body FROM article WHERE id = ?");
    this.seenIn = this.db.prepare("SELECT count(*) AS n FROM words WHERE words MATCH ?");
    this.count = Number(this.db.prepare("SELECT count(*) AS n FROM article").get()!.n);
  }

  close() {
    this.db.close();
  }

  /** The passages most likely to answer a question, best first; none when nothing is clearly about it. */
  search(question: string, limit = 4): Passage[] {
    const words = nameKey(question).split(" ").filter(Boolean);
    const wanted = [...new Set(words.filter((w) => !ASKING.has(w)))];
    if (wanted.length === 0) return [];
    const rarity = new Map<string, number>();
    for (const word of wanted) {
      const seen = Number(this.seenIn.get('"' + word + '"')!.n);
      // Squared, so that "Paramaribo" says more than "country" and "city" together
      if (seen > 0) rarity.set(word, Math.log(1 + (this.count - seen + 0.5) / (seen + 0.5)) ** 2);
    }
    const total = [...rarity.values()].reduce((a, b) => a + b, 0);
    if (total === 0) return [];

    // Articles named in the question, the longest names first ("New York City" before "New York")
    const scores = new Map<number, number>();
    const covered = new Array<boolean>(words.length).fill(false);
    for (let size = Math.min(8, words.length); size > 0; size--) {
      for (let at = 0; at + size <= words.length; at++) {
        const part = words.slice(at, at + size);
        if (part.every((w) => ASKING.has(w)) || covered.slice(at, at + size).every(Boolean)) continue;
        const row = this.byName.get(part.join(" ")) ?? this.byName.get(part.join(" ").replace(/s$/, ""));
        if (row === undefined) continue;
        covered.fill(true, at, at + size);
        const weight = part.reduce((sum, w) => sum + (rarity.get(w) ?? 0), 0) / total;
        const id = Number(row.article);
        scores.set(id, Math.max(scores.get(id) ?? 0, weight));
      }
    }
    // Articles that use its words
    const found = this.byWords.all([...rarity.keys()].map((w) => '"' + w + '"').join(" OR "));
    const top = found.length > 0 ? -Number(found[0].score) : 1;
    for (const row of found) {
      const id = Number(row.id);
      scores.set(id, (scores.get(id) ?? 0) + (0.8 * -Number(row.score)) / top);
    }

    const kind = ANSWERS.find(([asks]) => asks.test(question))?.[1] ?? null;
    const candidates = [...scores].sort((a, b) => b[1] - a[1]).slice(0, CANDIDATES);
    const passages: (Passage & { score: number; id: number; covered: number })[] = [];
    const stems = new Map<string, number>();
    rarity.forEach((value, word) => terms(word).forEach((t) => stems.set(short(t), value)));
    const stemTotal = [...stems.values()].reduce((a, b) => a + b, 0);
    for (const [id, score] of candidates) {
      const row = this.article.get(id)!;
      const title = String(row.title);
      const inTitle = new Set(terms(title).map(short));
      split(title, zlib.brotliDecompressSync(row.body as Uint8Array).toString("utf-8")).forEach((passage, i) => {
        const counts = new Map<string, number>();
        const all = [...terms(passage.heading), ...terms(passage.text)].map(short);
        all.forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
        let covered = 0;
        // Its title's words are all over an article: the question's other words say which part of it answers
        let [match, most] = [0, 0];
        stems.forEach((value, t) => {
          const n = counts.get(t) ?? 0;
          const own = inTitle.has(t);
          if (n > 0 || own) covered += value;
          if (own) return;
          most += Math.sqrt(value);
          match += (Math.sqrt(value) * n * 1.5) / (n + 0.5);
        });
        const answers = kind === null || kind.test(passage.text) ? 0.25 : 0;
        passages.push({
          ...passage,
          id,
          covered: stemTotal === 0 ? 0 : covered / stemTotal,
          // The introduction says what something is and its main facts
          score:
            score +
            (most === 0 ? 0 : match / most) +
            answers +
            (i === 0 ? 0.35 : passage.heading === "" ? 0.15 : 0) +
            0.02 * Math.log(1 + Number(row.links))
        });
      });
    }
    // Text that misses what the question is about would only mislead the model
    const useful = passages.filter((p) => p.covered >= MIN_COVERED).sort((a, b) => b.score - a.score);
    return useful.slice(0, limit).map(({ title, heading, text }) => ({ title, heading, text }));
  }
}

/** An article's text in passages: paragraphs together up to a size, never across headings. */
export function split(title: string, body: string): Passage[] {
  const out: Passage[] = [];
  let heading = "";
  let current = "";
  const push = () => {
    if (current !== "") out.push({ title, heading, text: current });
    current = "";
  };
  for (const line of body.split("\n")) {
    if (line.startsWith("# ")) {
      push();
      heading = line.slice(2);
      continue;
    }
    for (const piece of line.length <= PASSAGE_CHARS * 1.4 ? [line] : line.split(/(?<=[.!?]) (?=[A-Z])/)) {
      if (current !== "" && current.length + piece.length > PASSAGE_CHARS) push();
      current += (current === "" ? "" : " ") + piece;
    }
  }
  push();
  return out;
}

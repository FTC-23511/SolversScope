// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Files the user gives Ask to read: notes, robot code and PDFs. The app reads a file when it is dropped, cuts its text into
 * sections and hands the model only the ones that fit a question. The model itself never opens a file. No DOM (test/ask runs it).
 */

import { chunk, Section, terms } from "./library";

export interface UserFile {
  id: string;
  /** The file's name, or the folder's. */
  name: string;
  /** Files inside, for a folder. */
  count: number;
  /** Whether Ask may use it. */
  on: boolean;
  sections: Section[];
}

const TEXT_FILE =
  /\.(txt|md|markdown|rst|java|kt|kts|gradle|py|c|h|cpp|hpp|js|ts|html|css|xml|json|csv|tsv|ya?ml|toml|properties|ini)$/i;
const CODE_FILE = /\.(java|kt|kts|gradle|py|c|h|cpp|hpp|js|ts)$/i;
/** Dropped outside the box, these are logs to open, as everywhere else in the app. */
const MAYBE_LOG = /\.csv$/i;
/** Parts of a project that nobody wrote. */
export const SKIP_FOLDER = /^(\..*|build|node_modules|out|bin|__pycache__)$/;

export const MAX_TEXT_BYTES = 2_000_000;
export const MAX_PDF_BYTES = 60_000_000;
/** Everything added together, so that a search stays instant. */
export const MAX_TOTAL_CHARS = 6_000_000;
export const MAX_FOLDER_FILES = 400;

export const isPdf = (name: string) => /\.pdf$/i.test(name);
export const isReadable = (name: string) => isPdf(name) || TEXT_FILE.test(name);
export const isForAsk = (name: string) => isReadable(name) && !MAYBE_LOG.test(name);

/** Why a file can't be added, or null. */
export function refuse(name: string, bytes: number): string | null {
  if (/\.(docx?|pptx?|xlsx?|odt|pages|key|numbers|rtf)$/i.test(name))
    return name + " can't be read. Save it as a PDF first (File → Download or Export), then drop the PDF here.";
  if (/\.(png|jpe?g|gif|webp|heic|svg|mp4|mov)$/i.test(name))
    return name + " is a picture or video. Ask can only read text.";
  if (!isReadable(name)) return name + " isn't a file Ask can read. It reads PDFs, text, Markdown and code.";
  if (bytes > (isPdf(name) ? MAX_PDF_BYTES : MAX_TEXT_BYTES)) return name + " is too big for Ask to read.";
  return null;
}

/** Class and method names in a piece of code: what people ask about. */
function codeNames(text: string): string {
  const found = [
    ...text.matchAll(/\b(?:class|enum|interface|object|def|fun|function)\s+(\w+)/g),
    ...text.matchAll(
      /^\s*(?:(?:public|private|protected|static|final|abstract|synchronized)\s+)*[\w<>[\], ]+?\s(\w+)\s*\([^;{}]*\)\s*(?:throws [\w, ]+)?\{/gm
    )
  ].map((m) => m[1]);
  return [...new Set(found)]
    .filter((name) => !/^(if|for|while|switch|catch|else|return|new)$/.test(name))
    .slice(0, 6)
    .join(", ");
}

/** Cuts a file's text into titled sections. */
export function toSections(name: string, text: string): Section[] {
  if (text.includes("\0")) throw new Error(name + " isn't a text file.");
  const clean = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  if (clean.trim() === "")
    throw new Error(name + " has no text in it. A scanned PDF is only pictures: Ask can't read it.");
  if (CODE_FILE.test(name)) {
    return chunk("yours", name, clean.replace(/^(import .*\n)+/gm, "")).map((s) => {
      const names = codeNames(s.text);
      return { ...s, title: name + (names === "" ? "" : ": " + names) };
    });
  }
  // Markdown headings
  const parts = /\.(md|markdown)$/i.test(name) ? clean.split(/^(?=#{1,4} )/m) : [clean];
  return parts.flatMap((part) => {
    const heading = /^#{1,4} +(.+)\n?/.exec(part);
    const body = heading === null ? part : part.slice(heading[0].length);
    if (body.trim() === "") return [];
    return chunk("yours", name + (heading === null ? "" : ": " + heading[1].trim().slice(0, 90)), body);
  });
}

/** "my code", "the notebook I added": about a file, whatever words are in it. */
const MENTIONS =
  /\b(my|our|this|that|these|those|the|uploaded|added|attached|dropped)\s+(\w+\s+)?(files?|code|notes?|notebook|portfolio|documents?|docs?|pdfs?|program|class|opmodes?|uploads?)\b|\b(i|we)('ve| have)? (just )?(uploaded|added|attached|dropped)\b/i;
/** What happened in the open log: only its data answers that, unless a file is named. */
const ABOUT_RUN = /\b(did|was|were|happened|this (run|log)|the log)\b|\bat \d+(\.\d+)? ?(s|sec|seconds)\b/i;
/** Share of the question's words, rare ones counting most, that one section must have. */
const ENOUGH = 0.6;
const MAX_CHARS = 3600;

type Entry = { file: UserFile; section: Section; order: number; counts: Map<string, number> };

export class FileIndex {
  private entries: Entry[] = [];
  private seenIn = new Map<string, number>();
  /** Names of the files in use. */
  names: string[];

  constructor(files: UserFile[]) {
    const used = files.filter((file) => file.on);
    this.names = used.map((file) => file.name);
    for (const file of used) {
      file.sections.forEach((section, order) => {
        const counts = new Map<string, number>();
        const title = terms(section.title);
        [...title, ...title, ...terms(section.text)].forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
        counts.forEach((_, t) => this.seenIn.set(t, (this.seenIn.get(t) ?? 0) + 1));
        this.entries.push({ file, section, order, counts });
      });
    }
  }

  /** Entries of the files a question names: "Launcher.java", or "Launcher" as a word of its own. */
  private named(question: string): Entry[] {
    const lower = question.toLowerCase();
    return this.entries.filter(({ file, section }) =>
      [file.name, section.title.split(":")[0]].some((name) => {
        const full = name.split("/").pop()!.toLowerCase();
        const stem = full.replace(/\.\w+$/, "");
        return (
          lower.includes(full) ||
          (stem.length > 3 && new RegExp("(^|\\W)" + stem.replace(/[^\w ]/g, ".") + "(\\W|$)").test(lower))
        );
      })
    );
  }

  /** Whether a question is clearly about the user's own files, so that nothing else needs to be searched. */
  isAbout(question: string): boolean {
    return this.entries.length > 0 && (MENTIONS.test(question) || this.named(question).length > 0);
  }

  /** The sections that fit a question, best first; none when the files aren't about it. */
  search(question: string): Section[] {
    if (this.entries.length === 0) return [];
    const named = this.named(question);
    const mentioned = named.length > 0 || MENTIONS.test(question);
    if (!mentioned && ABOUT_RUN.test(question)) return [];

    const wanted = [...new Set(terms(question))];
    const rarity = (term: string) => Math.log(1 + (this.entries.length + 1) / ((this.seenIn.get(term) ?? 0) + 0.5));
    const total = wanted.reduce((sum, t) => sum + rarity(t), 0);
    const scored = (named.length > 0 ? named : this.entries).map((entry) => {
      const have = wanted.filter((t) => entry.counts.has(t));
      const share = total === 0 ? 0 : have.reduce((sum, t) => sum + rarity(t), 0) / total;
      const often = have.reduce((sum, t) => sum + rarity(t) * Math.log(1 + entry.counts.get(t)!), 0);
      return { entry, share, score: share * 10 + often, words: have.length };
    });
    const best = scored
      .filter((s) => (mentioned ? s.words > 0 : s.share >= ENOUGH && s.words >= Math.min(2, wanted.length)))
      .sort((a, b) => b.score - a.score || a.entry.order - b.entry.order)
      .map((s) => s.entry);
    if (mentioned) {
      // "What does my code do?" has no words to look for: read from the start of the file, the newest one if none is named
      const source = named.length > 0 ? named : this.entries.filter((e) => e.file === this.entries.at(-1)!.file);
      best.push(...source.filter((e) => !best.includes(e)));
    }
    const sections: Section[] = [];
    let room = MAX_CHARS;
    for (const { section } of best) {
      if (section.text.length > room) break;
      sections.push(section);
      room -= section.text.length + section.title.length;
    }
    return sections;
  }
}

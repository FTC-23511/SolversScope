// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Builds askWikipedia/wikipedia.db, the Ask tab's offline Wikipedia, from a text-only archive of Wikipedia's top articles:
 *   npm run ask:wikipedia -- <wikipedia_en_top_nopic_YYYY-MM.zim> [report file]
 * The archive comes from download.kiwix.org/zim/wikipedia (about 3 GB; delete it afterwards). Of each article it keeps the
 * whole introduction and the first half of every section, without tables and references. Articles and paragraphs that don't
 * belong in front of students are left out (filterWords.ts); the report lists those articles' titles. The articles that the most
 * others link to come first, until the space is used. Fails over 575 MB.
 */

import fs from "fs";
import { DatabaseSync } from "node:sqlite";
import os from "os";
import path from "path";
import { isMainThread, parentPort, Worker, workerData } from "worker_threads";
import zlib from "zlib";
import { badAnswer } from "../../../src/hub/ask/askFilter";
import { nameKey } from "../../../src/main/ask/wikipedia";
import { WIKIPEDIA_FILTER } from "./filterWords";
import { PageSection, readPage } from "./pageText";
import ZimFile from "./zim";

const MAX_BYTES = 575e6;
/** How much of each section is kept. */
const KEPT = 0.5;
/** Kept text in all, most linked-to articles first. Packed with its index, this comes to a little under MAX_BYTES. */
const TEXT_BUDGET = Number(process.env.WIKIPEDIA_TEXT ?? 1.05e9);
const MIN_CHARS = 300;
const OTHER_PAGES = /^(Category|Portal|Template|Wikipedia|File|Help|Module|Draft|MediaWiki|User|Special|Talk):/;
/** An article with this many filtered words, and this many per 1000 words, is about something that doesn't belong here. */
const BAD_COUNT = 4;
const BAD_RATE = 2.5;
const OUT = "askWikipedia/wikipedia.db";
/** School subjects that use many of the filtered words. They stay, without the paragraphs that have one. */
const SCHOOL = new Set(
  (
    "Abortion law;Adult;Amputation;Androgen;Aphrodite;Assault;Bar (establishment);Bartholomew the Apostle;Bathsheba;Birth control;Bonobo;" +
    "Breast;Bull;Caesarean section;Capital punishment;Cervical cancer;Cervix;Child abuse;Childbirth;Comfort women;Consent;" +
    "Crimes against humanity;Cyberbullying;Cyst;Domestic violence;Drone (bee);Echidna;Endocrine system;Eye of Horus;Female;" +
    "Female reproductive system;Feminism;Fossa (animal);Gay;Gender identity;Genocide Convention;Girl;Gloria Steinem;Gynaecology;" +
    "HIV/AIDS;HPV vaccine;Hermaphrodite;Heterosexuality;Bisexuality;Asexuality;History of Chinese Americans;History of manga;Homosexuality;Horror film;" +
    "Horse breeding;Human body;Human papillomavirus infection;Human trafficking;I Know Why the Caged Bird Sings;Intersex;Japanese war crimes;" +
    "Lactobacillus;Lesbian;Lidocaine;Maasai people;Man;Mantis;Marriage;Marsupial;Mary Magdalene;MeToo movement;Menstruation;Middle Paleolithic;" +
    "Moche culture;Naloxone;National Academies of Sciences, Engineering, and Medicine;Occupation of Japan;Opioid epidemic in the United States;" +
    "Orb-weaver spider;Osiris myth;Ovary;Oxfam;Oxytocin;Paracetamol;Peace Corps;Pioneer plaque;Probiotic;Prostate;Puberty;Rapeseed;" +
    "Reproductive system;Samburu people;Satyr;Scottsboro Boys;Selective serotonin reuptake inhibitor;Seppuku;Set (deity);Sexism;" +
    "Sexually transmitted infection;Slavery in the 21st century;Sperm;Spotted hyena;Striped hyena;Stallion;Syphilis;Testosterone;" +
    "The Birth of Venus;The Catcher in the Rye;The Last Judgment (Michelangelo);Third-wave feminism;Title IX;Trans man;Trans woman;Tumblr;" +
    "Tricyclic antidepressant;Uranus (mythology);Urinary tract infection;Urination;Uterus;Victimisation;Violence Against Women Act;Wart;Woman;" +
    "Women in ancient Rome;Women in classical Athens;Women in India;Women in Islam;Women's health;Women's rights;Yellow Peril;Yin and yang;" +
    "Yazidi genocide;Edith Piaf;\u00c9dith Piaf;Pakeezah;Lonesome Dove;The Fountainhead;The Disasters of War;Kailash Satyarthi;Dawoodi Bohra"
  ).split(";")
);

const lists: { title: string[]; category: string[]; text: string[] } = JSON.parse(
  Buffer.from(WIKIPEDIA_FILTER, "base64").toString()
);
const BAD_TITLE = lists.title.map((p) => new RegExp(p, "i"));
const BAD_CATEGORY = lists.category.map((p) => new RegExp(p, "i"));
const BAD_TEXT = lists.text.map((p) => new RegExp(p, "gi"));
const badTitle = (title: string) => BAD_TITLE.some((p) => p.test(title)) || badAnswer(title);
const badWords = (text: string) => BAD_TEXT.reduce((sum, p) => sum + (text.match(p)?.length ?? 0), 0);

interface Page {
  index: number;
  title: string;
  /** Path of the article this is only another name for. */
  forward: string;
  links: string[];
  /** What is kept: the text as the index reads it and as it is stored, or why it was left out. */
  intro: string;
  text: string;
  body: Uint8Array;
  /** Letters of text kept. */
  size: number;
  left: "" | "title" | "category" | "text" | "short";
  /** Letters before and after shortening. */
  from: number;
  paragraphsLeft: number;
}

/** The introduction and the first half of every section, in whole paragraphs. */
function shorten(sections: PageSection[]): PageSection[] {
  return sections.map((section) => {
    if (section.heading === "") return section;
    const goal = section.paragraphs.reduce((sum, p) => sum + p.length, 0) * KEPT;
    const kept: string[] = [];
    let size = 0;
    for (const p of section.paragraphs) {
      // The first one always; then only what brings it closer to half
      if (kept.length > 0 && size + p.length / 2 > goal) break;
      kept.push(p);
      size += p.length;
    }
    return { heading: section.heading, paragraphs: kept };
  });
}

function makePage(index: number, title: string, html: string, pack: boolean): Page {
  // A name that stands for a part of an article
  const forward =
    html.length < 2000 ? /http-equiv="refresh" content="0;URL='(?:\.\/)?([^#']+)/i.exec(html)?.[1] : undefined;
  const page: Page = {
    index,
    title,
    forward: forward ?? "",
    links: [],
    intro: "",
    text: "",
    body: new Uint8Array(),
    size: 0,
    left: "",
    from: 0,
    paragraphsLeft: 0
  };
  if (forward !== undefined) return page;
  if (badTitle(title)) return { ...page, left: "title" };
  const categories = [...html.matchAll(/href="[^"]*?Category(?::|%3A)([^"#?]+)"/g)].map((m) => m[1].replace(/_/g, " "));
  if (categories.some((c) => BAD_CATEGORY.some((p) => p.test(c)))) return { ...page, left: "category" };
  const { sections, links } = readPage(html);
  page.links = links;
  const all = sections.map((s) => s.paragraphs.join(" ")).join(" ");
  page.from = all.length;
  if (all.length < MIN_CHARS || /^(List|Lists|Index|Outline) of /.test(title)) return { ...page, left: "short" };
  const bad = badWords(all);
  if (!SCHOOL.has(title) && bad >= BAD_COUNT && bad / (all.length / 6000) >= BAD_RATE) return { ...page, left: "text" };
  const clean = sections
    .map((s) => {
      const paragraphs = s.paragraphs.filter((p) => badWords(p) === 0 && !badAnswer(p));
      page.paragraphsLeft += s.paragraphs.length - paragraphs.length;
      return { heading: s.heading, paragraphs };
    })
    .filter((s) => s.paragraphs.length > 0 && badWords(s.heading) === 0 && !badAnswer(s.heading));
  const kept = shorten(clean);
  if (kept.reduce((sum, s) => sum + s.paragraphs.join(" ").length, 0) < MIN_CHARS) return { ...page, left: "short" };
  page.intro = kept[0].heading === "" ? kept[0].paragraphs.join("\n") : "";
  page.text = kept
    .map((s) => (s.heading === "" ? "" : "# " + s.heading + "\n") + s.paragraphs.join("\n"))
    .join("\n")
    // The model reads this: no web addresses
    .replace(/\b(https?:\/\/|www\.)\S+/gi, "");
  page.size = page.text.length;
  if (!pack) return { ...page, intro: "", text: "" };
  page.body = zlib.brotliCompressSync(page.text, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 22,
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT
    }
  });
  return page;
}

interface Job {
  cluster: number;
  pack: boolean;
  pages: { index: number; title: string; blob: number }[];
}

function work() {
  const zim = new ZimFile(workerData.zim);
  parentPort!.on("message", (job: Job) => {
    const blobs = zim.cluster(job.cluster);
    parentPort!.postMessage(
      job.pages.map((p) => makePage(p.index, p.title, blobs[p.blob].toString("utf-8"), job.pack))
    );
  });
}

/** Reads pages on every processor core but one. */
function readAll(zimPath: string, jobs: Job[], onPage: (page: Page) => void): Promise<unknown> {
  const total = jobs.reduce((sum, j) => sum + j.pages.length, 0);
  let done = 0;
  return Promise.all(
    Array.from({ length: Math.max(1, os.cpus().length - 1) }, () => {
      const worker = new Worker(process.argv[1], { workerData: { zim: zimPath } });
      return new Promise<void>((resolve, reject) => {
        const next = () => {
          const job = jobs.pop();
          if (job === undefined) worker.terminate().then(() => resolve());
          else worker.postMessage(job);
        };
        worker.on("error", reject);
        worker.on("message", (pages: Page[]) => {
          for (const page of pages) {
            if (++done % 25000 === 0) console.log("  " + done + " of " + total);
            onPage(page);
          }
          next();
        });
        next();
      });
    })
  );
}

async function main() {
  const [zimPath, reportPath] = process.argv.slice(2);
  if (zimPath === undefined) throw new Error("Which archive? npm run ask:wikipedia -- <file.zim> [report file]");
  const zim = new ZimFile(zimPath);
  const all: { index: number; title: string; cluster: number; blob: number }[] = [];
  const redirects: { title: string; target: number }[] = [];
  const byPath = new Map<string, number>();
  for (let i = 0; i < zim.count; i++) {
    const entry = zim.entry(i);
    if (entry.namespace !== "C" || OTHER_PAGES.test(entry.path)) continue;
    byPath.set(entry.path, i);
    if (entry.mime === null) redirects.push({ title: entry.title, target: entry.target });
    else if (entry.mime.startsWith("text/html"))
      all.push({ index: i, title: entry.title, cluster: entry.cluster, blob: entry.blob });
  }
  const find = (link: string) => {
    const target = link.replace(/^(\.\.?\/)+/, "").replace(/&amp;/g, "&");
    try {
      return byPath.get(decodeURIComponent(target)) ?? byPath.get(target);
    } catch {
      return byPath.get(target);
    }
  };
  /** One job for each cluster, as its pages are packed together. */
  const makeJobs = (pages: typeof all, pack: boolean): Job[] => {
    const jobs = new Map<number, Job>();
    for (const page of pages) {
      const job = jobs.get(page.cluster) ?? { cluster: page.cluster, pack, pages: [] };
      job.pages.push(page);
      jobs.set(page.cluster, job);
    }
    return [...jobs.values()];
  };

  console.log("Reading " + all.length + " pages");
  const leftOut: { [why: string]: string[] } = { title: [], category: [], text: [], short: [] };
  const sizes = new Map<number, number>();
  const linked = new Map<number, number>();
  await readAll(zimPath, makeJobs(all, false), (page) => {
    if (page.forward !== "") {
      const target = find(page.forward);
      if (target !== undefined) redirects.push({ title: page.title, target });
      return;
    }
    for (const index of new Set(page.links.map(find))) {
      if (index !== undefined) linked.set(index, (linked.get(index) ?? 0) + 1);
    }
    if (page.left === "") sizes.set(page.index, page.size);
    else leftOut[page.left].push(page.title);
  });
  // A link to another name of an article counts for the article
  const real = (index: number): number => {
    for (let hops = 0; hops < 5 && !sizes.has(index); hops++) {
      const entry = zim.entry(index);
      if (entry.mime !== null) break;
      index = entry.target;
    }
    return index;
  };
  const links = new Map<number, number>();
  linked.forEach((n, index) => links.set(real(index), (links.get(real(index)) ?? 0) + n));

  // The most linked-to ones, until the space is used
  const chosen = new Set<number>();
  let budget = TEXT_BUDGET;
  let fewest = 0;
  for (const index of [...sizes.keys()].sort((a, b) => (links.get(b) ?? 0) - (links.get(a) ?? 0))) {
    budget -= sizes.get(index)!;
    if (budget < 0) break;
    chosen.add(index);
    fewest = links.get(index) ?? 0;
  }
  console.log(
    "Packing " + chosen.size + " of " + sizes.size + " suitable articles: those with " + fewest + " links or more"
  );

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  // Built beside the old one, which stays until this one is complete
  const part = OUT + ".part";
  fs.rmSync(part, { force: true });
  const db = new DatabaseSync(part);
  db.exec(`
    PRAGMA page_size = 8192; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
    CREATE TABLE article (id INTEGER PRIMARY KEY, title TEXT NOT NULL, links INTEGER NOT NULL, body BLOB NOT NULL);
    CREATE TABLE name (key TEXT PRIMARY KEY, article INTEGER NOT NULL) WITHOUT ROWID;
    CREATE VIRTUAL TABLE words USING fts5(title, intro, body, content='', detail=column, tokenize='porter unicode61 remove_diacritics 2');
    BEGIN;`);
  const addArticle = db.prepare("INSERT INTO article VALUES (?, ?, ?, ?)");
  const addWords = db.prepare("INSERT INTO words (rowid, title, intro, body) VALUES (?, ?, ?, ?)");
  const addName = db.prepare("INSERT OR IGNORE INTO name VALUES (?, ?)");
  const kept = new Map<number, string>();
  let [from, to, bodies, paragraphsLeft] = [0, 0, 0, 0];
  const chosenPages = all.filter((p) => chosen.has(p.index));
  await readAll(zimPath, makeJobs(chosenPages, true), (page) => {
    kept.set(page.index, page.title);
    from += page.from;
    to += page.size;
    bodies += page.body.length;
    paragraphsLeft += page.paragraphsLeft;
    addArticle.run(page.index, page.title, links.get(page.index) ?? 0, page.body);
    addWords.run(page.index, page.title, page.intro, page.text.slice(page.intro.length));
  });

  // Its own title first: another article's other name must not take it
  const order = [...kept].sort((a, b) => (links.get(b[0]) ?? 0) - (links.get(a[0]) ?? 0));
  for (const [index, title] of order) addName.run(nameKey(title), index);
  let names = 0;
  for (const { title, target } of redirects) {
    const index = real(target);
    const key = nameKey(title);
    if (!kept.has(index) || key === "" || key.length > 60 || badTitle(title)) continue;
    names += Number(addName.run(key, index).changes);
  }
  // "Mercury (planet)" is also what someone means by "mercury", unless an article has that name
  for (const [index, title] of order) {
    const short = title.replace(/ \([^)]*\)$/, "");
    if (short !== title) addName.run(nameKey(short), index);
  }
  db.exec("INSERT INTO words(words) VALUES ('optimize'); COMMIT; VACUUM;");
  db.close();
  fs.renameSync(part, OUT);
  fs.rmSync(part + "-journal", { force: true });

  if (reportPath !== undefined) {
    fs.writeFileSync(
      reportPath,
      ["title", "category", "text"]
        .map((why) => "Left out for the " + why + ":\n" + leftOut[why].sort().join("\n"))
        .join("\n\n")
    );
  }
  const size = fs.statSync(OUT).size;
  console.log(
    "Kept " +
      kept.size +
      " articles and " +
      names +
      " other names. Left out: " +
      leftOut.title.length +
      " by title, " +
      leftOut.category.length +
      " by category, " +
      leftOut.text.length +
      " by text, " +
      leftOut.short.length +
      " lists or nearly empty, and " +
      paragraphsLeft +
      " paragraphs."
  );
  console.log(
    "Text: " +
      Math.round((100 * to) / from) +
      "% of " +
      (from / 1e6).toFixed(0) +
      " MB, packed to " +
      (bodies / 1e6).toFixed(0) +
      " MB"
  );
  console.log(OUT + ": " + (size / 1e6).toFixed(0) + " MB");
  if (size > MAX_BYTES) throw new Error("That is over the limit of " + MAX_BYTES / 1e6 + " MB.");
}

if (isMainThread) main();
else work();

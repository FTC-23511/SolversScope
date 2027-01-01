// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Turns the official Competition Manual PDF into searchable sections. Runs only on the user's own computer, on a file they
 * chose: the text is kept in this app's storage there and never sent or shipped (FIRST doesn't allow that).
 */

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
// @ts-ignore: it has no type declarations
import * as pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.mjs";
import { chunk, Library } from "./library";
import "./pdfSetup";

// pdf.js would otherwise load its worker from a file
(globalThis as any).pdfjsWorker = pdfWorker;

const RULE = /^([A-Z]\d{3})\s*\*?\s*(\S.*)$/;
const HEADING = /^(\d{1,2}(?:\.\d{1,2}){0,2})\s+([A-Z][^.]{2,70})$/;

type Line = { text: string; page: number };

async function readLines(data: Uint8Array): Promise<{ lines: Line[]; version: string }> {
  const pdf = await getDocument({ data, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const lines: Line[] = [];
  let version = "";
  for (let page = 1; page <= pdf.numPages; page++) {
    const content = await (await pdf.getPage(page)).getTextContent();
    // Pieces with the same height on the page are one line
    const rows: { y: number; items: { x: number; text: string }[] }[] = [];
    for (const item of content.items) {
      if (!("str" in item) || item.str.trim() === "") continue;
      const [x, y] = [item.transform[4], item.transform[5]];
      const row = rows.find((r) => Math.abs(r.y - y) < 3);
      if (row !== undefined) row.items.push({ x, text: item.str });
      else rows.push({ y, items: [{ x, text: item.str }] });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const row of rows) {
      const text = row.items
        .sort((a, b) => a.x - b.x)
        .map((i) => i.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      const found = /Version:\s*(\S+)/.exec(text);
      if (found !== null) version = version || found[1];
      // Page footers and the table of contents
      else if (!/\.{5}/.test(text)) lines.push({ text, page });
    }
  }
  return { lines, version };
}

/** Any PDF: its text, or the manual's sections when it is the Competition Manual. */
export async function readAnyPdf(data: Uint8Array): Promise<{ library: Library } | { text: string }> {
  const { lines, version } = await readLines(data);
  if (version !== "") {
    try {
      return { library: toManual(lines, version) };
    } catch {
      // Some other PDF that has a version
    }
  }
  let page = 0;
  // An empty line between pages, so that sections are cut there
  const text = lines.map((l) => (l.page !== page ? ((page = l.page), "\n(Page " + l.page + ")\n") : "") + l.text);
  return { text: lines.length === 0 ? "" : text.join("\n") };
}

export async function readManual(data: Uint8Array): Promise<Library> {
  const { lines, version } = await readLines(data);
  return toManual(lines, version);
}

function toManual(lines: Line[], version: string): Library {
  const start = lines.findIndex((l) => l.text === "FIRST Tech Challenge" || /^1 Introduction$/.test(l.text));
  const library: Library = { manualVersion: version, manualDate: "", sections: [] };
  let title = "Introduction";
  let page = 1;
  let body: string[] = [];
  let rules = 0;
  const flush = () => {
    const text = body.join("\n").trim();
    if (text.length > 30) library.sections.push(...chunk("manual", title, text + "\n(Manual page " + page + ")"));
    body = [];
  };
  for (const line of lines.slice(Math.max(0, start))) {
    const rule = RULE.exec(line.text);
    const heading = rule === null ? HEADING.exec(line.text) : null;
    if (rule !== null || heading !== null) {
      flush();
      page = line.page;
      title = rule !== null ? rule[1] + ": " + rule[2].slice(0, 90) : heading![2] + " (section " + heading![1] + ")";
      if (rule !== null) rules++;
    }
    body.push(line.text);
  }
  flush();
  if (version === "" || rules < 80) {
    throw new Error("That doesn't look like the FTC Competition Manual. Choose the full manual PDF from FIRST.");
  }
  return library;
}

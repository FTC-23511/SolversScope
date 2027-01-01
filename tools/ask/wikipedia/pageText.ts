// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Turns a Wikipedia page into plain text, by section. */

export interface PageSection {
  heading: string;
  paragraphs: string[];
}

/** Sections with nothing to read in them. */
const SKIPPED =
  /^(references|notes|footnotes|citations|sources|bibliography|further reading|external links|see also|explanatory notes|works cited|general (and cited )?(references|sources)|notes and references|gallery|discography|filmography|image gallery|awards and nominations|list of .*)$/i;
const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
const DROPPED = new Set("table style script figure noscript audio video sup-ref nav form button select svg".split(" "));
const DROPPED_CLASS =
  /\b(hatnote|navbox|reflist|references|metadata|noprint|thumb|gallery|infobox|sidebar|toc|mw-editsection|reference|Template-Fact|error|shortdescription|ambox|catlinks|printfooter|external-link-info|IPA|ext-phonos|listen|haudio|sistersitebox|portal|side-box|mwe-math-fallback-image-inline|mwe-math-fallback-image-display)\b/;
const ENTITIES: { [name: string]: string } = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code: string) => {
    if (code[0] !== "#") return ENTITIES[code] ?? all;
    const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
  });
}

function tidy(text: string): string {
  return (
    decode(text)
      .replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, "")
      .replace(/\[(\d+|[a-z]|note \d+|citation needed|nb \d+)\]/gi, "")
      .replace(/\s+/g, " ")
      // What is left of a pronunciation or a translation that was taken out
      .replace(/\(\s*[;,:]?\s*\)/g, "")
      .replace(/\(\s*[;,]\s*/g, "(")
      .replace(/\s*[;,]\s*\)/g, ")")
      .replace(/ +([,.;:)])/g, "$1")
      .replace(/ {2,}/g, " ")
      .trim()
  );
}

/** The page's sections and the pages it links to. */
export function readPage(html: string): { sections: PageSection[]; links: string[] } {
  const sections: PageSection[] = [{ heading: "", paragraphs: [] }];
  const links: string[] = [];
  const open: { tag: string; dropped: boolean }[] = [];
  let dropped = 0;
  let text = "";
  let parent = "";
  let inHeading = 0;
  const flush = () => {
    const done = tidy(text);
    text = "";
    if (done !== "") sections[sections.length - 1].paragraphs.push(done);
  };
  const start = Math.max(0, html.search(/<body/i));
  const token = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</g;
  token.lastIndex = start;
  for (let m = token.exec(html); m !== null; m = token.exec(html)) {
    if (m[2] === undefined) {
      if (dropped === 0 && !m[0].startsWith("<!--")) text += m[0];
      continue;
    }
    const tag = m[2].toLowerCase();
    if (m[1] === "/") {
      let at = open.length - 1;
      while (at >= 0 && open[at].tag !== tag) at--;
      if (at < 0) continue;
      for (const gone of open.splice(at)) if (gone.dropped) dropped--;
      if (dropped > 0) continue;
      if (/^h[1-6]$/.test(tag)) {
        const name = tidy(text);
        text = "";
        if (inHeading === 2) parent = name;
        const heading = inHeading <= 2 || parent === "" ? name : parent + ": " + name;
        if (inHeading > 1) sections.push({ heading, paragraphs: [] });
      } else if (/^(p|li|dd|dt|blockquote|div)$/.test(tag)) flush();
      else if (tag === "math") text += " ";
      continue;
    }
    const attributes = m[3];
    if (VOID.has(tag) || attributes.endsWith("/")) {
      if (tag === "br") text += " ";
      continue;
    }
    const cls = /\bclass="([^"]*)"/.exec(attributes)?.[1] ?? "";
    const drop = DROPPED.has(tag) || DROPPED_CLASS.test(cls) || /\bdisplay:\s*none/.test(attributes);
    // A formula is written twice, for the eye and as TeX: keep the TeX
    if (tag === "math" && dropped === 0) {
      const alt = /\balttext="([^"]*)"/.exec(attributes)?.[1];
      if (alt !== undefined) text += alt.replace(/^\{\\displaystyle ([\s\S]*)\}$/, "$1");
      open.push({ tag, dropped: true });
      dropped++;
      continue;
    }
    if (tag === "a" && dropped === 0) {
      const href = /\bhref="([^"#:?]+)/.exec(attributes)?.[1];
      if (href !== undefined) links.push(href);
    }
    if (dropped === 0) {
      if (/^h[1-6]$/.test(tag)) {
        flush();
        inHeading = Number(tag[1]);
      } else if (/^(p|ul|ol|dl|li|blockquote)$/.test(tag)) flush();
    }
    open.push({ tag, dropped: drop });
    if (drop) dropped++;
  }
  flush();
  const kept = sections.filter((s) => s.paragraphs.length > 0 && !SKIPPED.test(s.heading.split(": ")[0]));
  return { sections: kept, links };
}

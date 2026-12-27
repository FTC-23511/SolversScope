// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Whether the offline Wikipedia makes Ask's answers to general questions better:
 *   npm run test:ask-general -- <engine folder> <model .gguf>      (each question with and without it; about 3 minutes)
 *   npm run test:ask-general -- search                              (only whether the search finds the answer; seconds)
 * Add "final" or "hard" for those questions. "tune" questions are for adjusting the search. Keep "final" for the last check.
 */

import fs from "fs";
import AskChat from "../../src/hub/ask/AskChat";
import { wikipediaText } from "../../src/hub/ask/general";
import { LibraryIndex } from "../../src/hub/ask/library";
import AskEngine from "../../src/main/ask/AskEngine";
import Wikipedia from "../../src/main/ask/wikipedia";
import Log from "../../src/shared/log/Log";

const TUNE: [string, RegExp][] = [
  ["Who was the 14th president of the United States?", /pierce/i],
  ["When was the Eiffel Tower completed?", /1889/],
  ["What is the melting point of tungsten in Celsius?", /3,?4[12]\d/],
  ["Who discovered penicillin?", /fleming/i],
  ["How tall is Mount Rainier?", /14,?4[01]\d|4,?39\d/],
  ["What year did the Berlin Wall fall?", /1989/],
  ["Who wrote The Old Man and the Sea?", /hemingway/i],
  ["What is the capital of Kazakhstan?", /astana/i],
  ["How many moons does Uranus have?", /2[789]|29/],
  ["Who founded FIRST Robotics?", /kamen/i],
  ["When did the Space Needle open?", /1962/],
  ["What is the atomic number of molybdenum?", /42/],
  ["In which year was the Magna Carta signed?", /1215/],
  ["Which river is the longest in Asia?", /yangtze/i],
  ["Who invented the brushless DC motor?", /wilson|trickey/i],
  ["What is the deepest lake in the world?", /baikal/i],
  ["Who was the first woman in space?", /tereshkova/i],
  ["When was Boeing founded and by whom?", /1916/],
  ["What is the half-life of carbon-14?", /5,?7[03]\d/],
  ["Who composed The Planets?", /holst/i]
];
const FINAL: [string, RegExp][] = [
  ["What is the population of Iceland?", /3[6-9]\d,?\d{3}|4\d\d,000/],
  ["Who was the second person to walk on the Moon?", /aldrin/i],
  ["When was the Battle of Hastings?", /1066/],
  ["What is the density of aluminium?", /2\.(6|7)/],
  ["Who designed the Sydney Opera House?", /utzon/i],
  ["How deep is Crater Lake?", /1,?94\d|59\d/],
  ["When was the transistor invented and where?", /1947|bell/i],
  ["Who painted The Night Watch?", /rembrandt/i],
  ["What is the highest mountain in Africa and how tall is it?", /5,?89\d|19,?34\d/],
  ["What was Marie Curie's maiden name?", /sk[lł]odowska/i],
  ["When did the Titanic sink?", /1912/],
  ["Who was the first emperor of the Han dynasty?", /gaozu|liu bang/i],
  ["What is the official language of Suriname?", /dutch/i],
  ["How long is the Golden Gate Bridge?", /8,?98\d|1\.7|2,?73\d/],
  ["What element has the symbol Sb?", /antimony/i],
  ["When was the University of Washington founded?", /1861/],
  ["Who developed the Python programming language?", /rossum/i],
  ["What does the Treaty of Tordesillas divide?", /spain|castile|portug/i],
  ["How many bones does an adult human have?", /206/],
  ["When was the Kalman filter's Rudolf Kálmán born?", /1930/]
];

/** Facts that fewer people know, where a small model is likely to guess. */
const HARD: [string, RegExp][] = [
  ["Who was the architect of the Space Needle?", /graham|carlson|steinbrueck/i],
  ["What year was the element hafnium discovered?", /192[23]/],
  ["Who was the first Prime Minister of Norway?", /stang/i],
  ["How long is the Danube river?", /2,?8[56]\d|1,?77\d/],
  ["Which country has the city of Paramaribo?", /suriname/i],
  ["What is the boiling point of gallium?", /2,?[24]\d\d|2,?67\d|4,?\d{3}/],
  ["When was the Tacoma Narrows Bridge collapse?", /1940/],
  ["Who invented the differential gear used in cars?", /pecqueur/i],
  ["What was the wingspan of the Spruce Goose?", /97|32\d|319/],
  ["In what year did Estonia join the European Union?", /2004/],
  ["Who succeeded Tutankhamun as pharaoh?", /\bay\b/i],
  ["What is the diameter of Saturn's moon Enceladus?", /50\d|31\d/],
  ["When was the Battle of Lepanto fought?", /1571/],
  ["Who discovered the element thorium?", /berzelius/i],
  ["What is the national animal of Bhutan?", /takin/i],
  ["When was the first Nintendo Game Boy released in Japan?", /1989/],
  ["How many islands make up the Faroe Islands?", /18|eighteen/i],
  ["Who was the mother of Alexander the Great?", /olympias/i],
  ["When did the Mary Rose sink?", /1545/],
  ["What did Hedy Lamarr help invent?", /frequency|spread|torpedo/i]
];

async function main() {
  const [engineFolder, model, which] = process.argv.slice(2);
  const wikipedia = new Wikipedia("askWikipedia/wikipedia.db");
  if (engineFolder === "search") {
    for (const [name, set] of [
      ["tune", TUNE],
      ["hard", HARD],
      ["final", FINAL]
    ] as const) {
      let found = 0;
      let slowest = 0;
      for (const [question, answer] of set) {
        const start = performance.now();
        const passages = wikipedia.search(question);
        slowest = Math.max(slowest, performance.now() - start);
        const ok = answer.test(wikipediaText(passages));
        if (ok) found++;
        // The final questions' results stay hidden, so the search isn't adjusted to them
        else if (name !== "final")
          console.log("MISSING " + question + " <- " + passages.map((p) => p.title + "/" + p.heading).join(", "));
      }
      console.log(
        name +
          ": the answer is in what it found for " +
          found +
          " of " +
          set.length +
          ", slowest " +
          slowest.toFixed(0) +
          " ms"
      );
    }
    return;
  }
  const library = new LibraryIndex(JSON.parse(fs.readFileSync("www/ask/library.json", "utf-8")));
  const log = new Log(false);
  (globalThis as any).window = { log };
  // Read before the lock: afterwards the process can't open files
  const set = which === "hard" ? HARD : which === "final" ? FINAL : TUNE;
  const passages = new Map(set.map(([q]) => [q, wikipedia.search(q)]));
  console.log("Loading the model");
  const engine = new AskEngine(engineFolder, model, 8192);
  const right = { without: 0, with: 0 };
  for (const [question, answer] of set) {
    const line: string[] = [];
    for (const kind of ["without", "with"] as const) {
      const start = Date.now();
      const chat = new AskChat(
        {
          log,
          guide: "",
          library,
          shots: () => [],
          wikipedia: kind === "with" ? async (q) => passages.get(q) ?? [] : undefined
        },
        (prompt, max, onText) => engine.generate(prompt, Math.min(max, 160), onText, () => false)
      );
      const result = await chat.ask(question, () => {});
      const ok = answer.test(result.text);
      if (ok) right[kind]++;
      line.push(
        "  " +
          (ok ? "right" : "WRONG") +
          " " +
          kind +
          " (" +
          ((Date.now() - start) / 1000).toFixed(1) +
          " s): " +
          result.text.replace(/\s+/g, " ").slice(0, 170)
      );
    }
    console.log(question + "\n" + line.join("\n"));
  }
  console.log("Right without Wikipedia: " + right.without + ", with it: " + right.with + ", of " + set.length);
  process.kill(process.pid, "SIGKILL");
}

main().catch((error) => {
  console.error(error);
  process.kill(process.pid, "SIGKILL");
});

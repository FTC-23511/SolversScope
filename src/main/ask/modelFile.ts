// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Checks and cleans the model file (no Electron, so test/ask can run it). */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { pipeline } from "stream/promises";

export async function hashFile(file: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * The model for Windows is published in two pieces (GitHub's 2 GB limit). Given either piece, finds both in its folder, in
 * order; a browser may have renamed them ("model (1).part1"), so they are matched by their ending and by their sizes adding
 * up. Returns null if the file isn't a piece, and an error if the other one isn't there.
 */
export function findPieces(file: string, bytes: number): [string, string] | null {
  const ending = path.basename(file).match(/\.part([12])\b/i);
  if (ending === null) return null;
  const other = ending[1] === "1" ? "2" : "1";
  const folder = path.dirname(file);
  const rest = bytes - fs.statSync(file).size;
  const match = fs
    .readdirSync(folder)
    .filter((name) => new RegExp("\\.part" + other + "\\b", "i").test(name))
    .map((name) => path.join(folder, name))
    .find((name) => fs.statSync(name).size === rest);
  if (match === undefined) {
    throw new Error(
      "Part " +
        other +
        " of the model isn't in the same folder, or one of the two parts didn't finish downloading. Put both SolversScope-Windows-model files in one folder and choose either one."
    );
  }
  return other === "2" ? [file, match] : [match, file];
}

/** Copies the model to `to`, joining it if it is in pieces. */
export async function copyModel(files: string[], to: string) {
  await fs.promises.copyFile(files[0], to);
  for (const file of files.slice(1)) {
    await pipeline(
      fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 }),
      fs.createWriteStream(to, { flags: "a" })
    );
  }
}

/**
 * A model file is only numbers and a word list, but its description may name web pages (license, home page), and it has a
 * chat template, which is a small script. Nothing reads them (prompt.ts writes the chat format); this overwrites them with
 * spaces anyway. Returns how many it blanked. The file's size stays the same.
 */
export function cleanModel(file: string): number {
  const fd = fs.openSync(file, "r+");
  try {
    const head = Buffer.alloc(24 * 1024 * 1024);
    fs.readSync(fd, head, 0, head.length, 0);
    if (head.toString("latin1", 0, 4) !== "GGUF") throw new Error("That isn't a model file.");
    const sizes: { [type: number]: number } = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
    const count = Number(head.readBigUInt64LE(16));
    let at = 24;
    let blanked = 0;
    let key = "";
    const string = () => {
      const length = Number(head.readBigUInt64LE(at));
      const start = at + 8;
      at = start + length;
      return { start, length, text: head.toString("utf-8", start, at) };
    };
    const value = (type: number) => {
      if (type === 8) {
        const { start, length, text } = string();
        // The word list is needed exactly as it is
        if (key === "tokenizer.chat_template" || (!key.startsWith("tokenizer.") && /https?:|www\./i.test(text))) {
          fs.writeSync(fd, Buffer.alloc(length, " "), 0, length, start);
          blanked++;
        }
      } else if (type === 9) {
        const inner = head.readUInt32LE(at);
        const items = Number(head.readBigUInt64LE(at + 4));
        at += 12;
        for (let i = 0; i < items; i++) value(inner);
      } else {
        at += sizes[type];
      }
    };
    for (let i = 0; i < count; i++) {
      key = string().text;
      at += 4;
      value(head.readUInt32LE(at - 4));
    }
    return blanked;
  } finally {
    fs.closeSync(fd);
  }
}

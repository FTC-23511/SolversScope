// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Checks and cleans the model file (no Electron, so test/ask can run it). */

import crypto from "crypto";
import fs from "fs";

export async function hashFile(file: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * A model file is only numbers and a word list, but its description names a few web pages (license, home page). Nothing
 * reads them; this overwrites them with spaces anyway. Returns how many it blanked. The file's size stays the same.
 */
export function cleanModel(file: string): number {
  const fd = fs.openSync(file, "r+");
  try {
    const head = Buffer.alloc(256 * 1024);
    fs.readSync(fd, head, 0, head.length, 0);
    if (head.toString("latin1", 0, 4) !== "GGUF") throw new Error("That isn't a model file.");
    const sizes: { [type: number]: number } = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
    const count = Number(head.readBigUInt64LE(16));
    let at = 24;
    let blanked = 0;
    const string = () => {
      const length = Number(head.readBigUInt64LE(at));
      const start = at + 8;
      at = start + length;
      return { start, length, text: head.toString("utf-8", start, at) };
    };
    const value = (type: number) => {
      if (type === 8) {
        const { start, length, text } = string();
        if (/https?:|www\./i.test(text)) {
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
      // The word list and chat format come last and are needed exactly as they are
      if (string().text.startsWith("tokenizer.")) break;
      at += 4;
      value(head.readUInt32LE(at - 4));
    }
    return blanked;
  } finally {
    fs.closeSync(fd);
  }
}

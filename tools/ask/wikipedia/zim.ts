// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Reads a ZIM archive (openzim.org), the format Kiwix publishes Wikipedia in. Only what buildWikipedia.ts needs. */

import fs from "fs";
import zlib from "zlib";

export interface ZimEntry {
  index: number;
  namespace: string;
  path: string;
  title: string;
  /** null for a redirect. */
  mime: string | null;
  /** Index of the entry a redirect goes to. */
  target: number;
  cluster: number;
  blob: number;
}

export default class ZimFile {
  readonly count: number;
  private file: number;
  private mimes: string[] = [];
  private entryPointers: Buffer;
  private clusterPointers: Buffer;

  constructor(path: string) {
    this.file = fs.openSync(path, "r");
    const head = this.read(0, 80);
    if (head.readUInt32LE(0) !== 0x44d495a) throw new Error("Not a ZIM file");
    this.count = head.readUInt32LE(24);
    const clusters = head.readUInt32LE(28);
    this.entryPointers = this.read(Number(head.readBigUInt64LE(32)), this.count * 8);
    this.clusterPointers = this.read(Number(head.readBigUInt64LE(48)), clusters * 8);
    // The last cluster ends where the checksum starts
    this.clusterPointers = Buffer.concat([this.clusterPointers, head.subarray(72, 80)]);
    const mimeList = this.read(Number(head.readBigUInt64LE(56)), 8192);
    for (let at = 0; mimeList[at] !== 0; ) {
      const end = mimeList.indexOf(0, at);
      this.mimes.push(mimeList.toString("utf-8", at, end));
      at = end + 1;
    }
  }

  private read(position: number, length: number): Buffer {
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, fs.readSync(this.file, buffer, 0, length, position));
  }

  entry(index: number): ZimEntry {
    const data = this.read(Number(this.entryPointers.readBigUInt64LE(index * 8)), 2048);
    const mime = data.readUInt16LE(0);
    const redirect = mime === 0xffff;
    const start = redirect ? 12 : 16;
    const pathEnd = data.indexOf(0, start);
    const path = data.toString("utf-8", start, pathEnd);
    const title = data.toString("utf-8", pathEnd + 1, data.indexOf(0, pathEnd + 1));
    return {
      index,
      namespace: String.fromCharCode(data[3]),
      path,
      title: title === "" ? path : title,
      mime: redirect ? null : this.mimes[mime] ?? "",
      target: redirect ? data.readUInt32LE(8) : -1,
      cluster: redirect ? -1 : data.readUInt32LE(8),
      blob: redirect ? -1 : data.readUInt32LE(12)
    };
  }

  /** All the files packed together in one cluster. */
  cluster(index: number): Buffer[] {
    const start = Number(this.clusterPointers.readBigUInt64LE(index * 8));
    const end = Number(this.clusterPointers.readBigUInt64LE(index * 8 + 8));
    const raw = this.read(start, end - start);
    const compression = raw[0] & 15;
    const wide = (raw[0] & 16) !== 0;
    let data = raw.subarray(1);
    if (compression === 5) data = zlib.zstdDecompressSync(data);
    else if (compression > 1) throw new Error("Unknown ZIM compression " + compression);
    const size = wide ? 8 : 4;
    const offset = (i: number) => (wide ? Number(data.readBigUInt64LE(i * 8)) : data.readUInt32LE(i * 4));
    return Array.from({ length: offset(0) / size - 1 }, (_, i) => data.subarray(offset(i), offset(i + 1)));
  }
}

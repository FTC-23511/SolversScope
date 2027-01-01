// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";

/** Downloads one file over https into a folder. The caller checks its hash before using it. */
export default async function downloadFile(url: string, folder: string, filename: string): Promise<void> {
  if (new URL(url).protocol !== "https:") throw new Error("Only https downloads are allowed");
  const response = await fetch(url);
  if (!response.ok || response.body === null) throw new Error("Download failed (" + response.status + ")");
  if (new URL(response.url).protocol !== "https:") throw new Error("Only https downloads are allowed");
  await fs.promises.mkdir(folder, { recursive: true });
  await pipeline(Readable.fromWeb(response.body as any), fs.createWriteStream(path.join(folder, filename)));
}

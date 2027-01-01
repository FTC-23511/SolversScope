// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Reads the Competition Manual, or any PDF the user gives Ask, off the UI thread (see ask/manualText.ts). */

import { readAnyPdf, readManual } from "./ask/manualText";

self.onmessage = async (event) => {
  self.onmessage = null;
  try {
    const { data, any } = event.data as { data: Uint8Array; any: boolean };
    self.postMessage(any ? await readAnyPdf(data) : { library: await readManual(data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};

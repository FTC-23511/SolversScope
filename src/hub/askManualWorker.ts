// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Reads the Competition Manual PDF off the UI thread (see ask/manualText.ts). */

import { readManual } from "./ask/manualText";

self.onmessage = async (event) => {
  self.onmessage = null;
  try {
    self.postMessage({ library: await readManual(event.data as Uint8Array) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};

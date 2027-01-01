// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

import type { Generate } from "../../src/hub/ask/AskChat";
import type AskEngine from "../../src/main/ask/AskEngine";

/** Connects a chat straight to the engine, the way the app does through its processes. */
export function generateWith(engine: AskEngine, most = Infinity): Generate {
  return (prompt, maxTokens, onText) => {
    let stop = false;
    return engine.generate(
      prompt,
      Math.min(maxTokens, most),
      (piece) => (stop = onText(piece)),
      () => stop
    );
  };
}

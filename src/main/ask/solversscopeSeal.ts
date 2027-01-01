// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Windows only: the utilityProcess the app talks to in place of solversscopeProcess.js. It starts solversscopeProcess.js sealed and relays.
 * It is its own process so that reading the pipes never holds up the app.
 */

import { startModel } from "./sealedModel";
import type { ToModel } from "./solversscopeProcess";

const [engineFolder, script, modelPath] = process.argv.slice(2);
const model = startModel(
  engineFolder,
  script,
  modelPath,
  (message) => process.parentPort.postMessage(message),
  (code, errors) => {
    console.error(errors);
    process.exit(code === 0 ? 1 : code);
  }
);
process.parentPort.on("message", (event) => model.post(event.data as ToModel));

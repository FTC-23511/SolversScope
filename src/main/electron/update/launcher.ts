// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The first code an installed SolversScope runs (package.json "main"; `npm start` goes straight to main.js). It runs the
 * newest update in the user's folder, or the code inside the installer. Updates can't change this file, so keep it small:
 * a mistake here can only be fixed with a new installer.
 */

import { app } from "electron";
import Module, { createRequire } from "module";
import path from "path";
import { base } from "./base.json";
import { chooseUpdate, markBad } from "./updatePackage";

const root = path.join(app.getPath("userData"), "updates");
const run = (folder: string) => {
  const file = path.join(folder, "bundles", "main.js");
  createRequire(file)(file);
};

let update: string | null = null;
try {
  update = chooseUpdate(root, app.getVersion(), base);
} catch (error) {
  console.error("Couldn't look for updates", error);
}

if (update === null) {
  run(app.getAppPath());
} else {
  // An update has no node_modules: it uses the installer's, and only those
  const updateFolder = update + path.sep;
  const internals = Module as unknown as { _nodeModulePaths(from: string): string[] };
  const original = internals._nodeModulePaths;
  internals._nodeModulePaths = (from) =>
    (path.resolve(from) + path.sep).startsWith(updateFolder)
      ? [path.join(app.getAppPath(), "node_modules")]
      : original(from);
  try {
    run(update);
  } catch (error) {
    console.error("The update couldn't start, so it won't be used again", error);
    if (markBad(root, path.basename(update))) {
      app.relaunch();
      app.exit(0);
    } else {
      throw error;
    }
  }
}

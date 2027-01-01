// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The process that runs the Drive Sim's robot (an Electron utilityProcess, started by src/main/electron/robotSim.ts), so the
 * physics clock never waits for the app's windows. Arguments: the simRuntime folder, a cache folder.
 */

import type { ToSim } from "../../shared/physics/robotsim/messages";
import { RobotSimHost } from "./RobotSimHost";

const [runtimeDir, cacheDir] = process.argv.slice(2);
const port = (
  process as unknown as {
    parentPort: { postMessage(m: unknown): void; on(e: "message", f: (m: { data: ToSim }) => void): void };
  }
).parentPort;
const host = new RobotSimHost(runtimeDir, cacheDir, (message) => port.postMessage(message));
port.on("message", (event) => host.handle(event.data));
process.on("exit", () => host.dispose());

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Import before pdf.worker.mjs: in a worker with no `window` it would take over this worker's own messages. */
(globalThis as any).window ??= globalThis;

// The PDF reader can load things from the web. Here it only ever gets the file's own bytes, so take that ability away
for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "WebTransport", "EventSource", "importScripts", "Worker"]) {
  if (typeof (globalThis as any).WorkerGlobalScope !== "undefined")
    Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
}

export {};

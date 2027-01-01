// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The Ask tab's model process: prompts in, text out, one at a time. On a Mac it is an Electron utilityProcess; on Windows a
 * sealed Node that sealedModel.ts talks to through its input and output. Keep its imports to fs and path:
 * test/ask/askTests.ts checks that the built file can't reach the network or start programs.
 */

import { ASK_CONTEXT } from "../../shared/ask";
import AskEngine from "./AskEngine";

export type ToModel =
  | { t: "generate"; key: string; prompt: string; maxTokens: number }
  | { t: "stop"; key: string }
  | { t: "forget" };
export type FromModel =
  | { t: "text"; key: string; text: string }
  | { t: "done"; key: string; text: string; reason: "stop" | "length" | "cancelled" }
  | { t: "failed"; key: string; error: string };

const [engineFolder, modelPath, option] = process.argv.slice(2);
const parent = process.parentPort as typeof process.parentPort | undefined;
const send = (message: FromModel) => {
  if (parent !== undefined) parent.postMessage(message);
  else process.stdout.write("\u0001" + JSON.stringify(message) + "\n");
};

let engine: AskEngine | null = null;
let queue: Promise<void> = Promise.resolve();
const stopped = new Set<string>();

function receive(message: ToModel) {
  if (message.t === "stop") {
    stopped.add(message.key);
    return;
  }
  if (message.t === "forget") {
    // After the question being answered, if there is one
    queue = queue.then(() => engine?.forget());
    return;
  }
  const { key, prompt, maxTokens } = message;
  queue = queue.then(async () => {
    try {
      if (engine === null) engine = new AskEngine(engineFolder, modelPath, ASK_CONTEXT, option === "--cpu");
      const result = await engine.generate(
        prompt,
        maxTokens,
        (text) => send({ t: "text", key, text }),
        () => stopped.has(key)
      );
      send({ t: "done", key, text: result.text, reason: result.reason });
    } catch (error) {
      send({ t: "failed", key, error: error instanceof Error ? error.message : String(error) });
    }
    stopped.delete(key);
  });
}

if (parent !== undefined) {
  parent.on("message", (event) => receive(event.data as ToModel));
} else {
  let pending = "";
  process.stdin.setEncoding("utf-8");
  process.stdin.on("data", (data) => {
    const lines = (pending + data).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) receive(JSON.parse(line) as ToModel);
  });
  // The app closed or ended this window's chats: nothing is left to do
  process.stdin.on("end", () => process.exit(0));
}

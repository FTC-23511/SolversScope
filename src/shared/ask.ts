// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Messages between the Ask tab, the main process (src/main/electron/ask.ts) and the model's process (src/main/ask). */

/** Google's own 4-bit file of Gemma 4 E2B: the user picks the file, and only exactly this one is accepted. Ask has no address
 * to get it from, on purpose. */
export const ASK_MODEL = {
  name: "Gemma 4 E2B",
  file: "gemma-4-e2b.gguf",
  bytes: 3349516256,
  sha256: "fa401b55b07ee70a54c6dae3903c783a6e65064312529ea57175cb5f8dec6634",
  /** The same file after the web addresses in its description are blanked out (cleanModel). */
  cleanSha256: "abae06748c66506e7fd11c45aeedc4874c1fcac85770bad472f7f63025c36e55"
};

/** How much text the model can hold at once (tokens). */
export const ASK_CONTEXT = 8192;

/** A piece of an article from the offline Wikipedia (src/main/ask/wikipedia.ts). */
export interface Passage {
  title: string;
  /** Heading it was under, "" for the introduction. */
  heading: string;
  text: string;
}

export type AskState =
  | { s: "missing"; error?: string; lowMemory: boolean }
  | { s: "checking" }
  /** `bundled`: the model is part of the app, so there is nothing to remove. */
  | { s: "ready"; bundled: boolean }
  /** This computer or build has no engine for it. */
  | { s: "unsupported"; why: string };

/** Hub to main process. */
export type AskRequest =
  | { t: "state" }
  | { t: "pickFile" }
  | { t: "showFile" }
  | { t: "remove" }
  | { t: "generate"; id: number; prompt: string; maxTokens: number }
  | { t: "stop"; id: number }
  /** Look a question up in the offline Wikipedia. */
  | { t: "wikipedia"; id: number; question: string }
  /** Wipe the chat the model still has in memory. */
  | { t: "forget" };

/** Main process to hub. */
export type AskReply =
  | { t: "state"; state: AskState }
  | { t: "text"; id: number; text: string }
  | { t: "done"; id: number; text: string; reason: "stop" | "length" | "cancelled" }
  | { t: "failed"; id: number; error: string }
  /** Empty when nothing fits or this build has no Wikipedia. */
  | { t: "wikipedia"; id: number; passages: Passage[] };

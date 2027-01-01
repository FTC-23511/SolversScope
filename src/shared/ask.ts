// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Messages between the Ask tab, the main process (src/main/electron/ask.ts) and the model's process (src/main/ask). */

/** IBM's own 6-bit file of Granite 4.2 3B: the user picks the file, and only exactly this one is accepted. Ask has no address
 * to get it from, on purpose. The app calls it SolversScope; licenses/ says whose it is. */
export const ASK_MODEL = {
  name: "SolversScope",
  file: "SolversScope.gguf",
  bytes: 3006359072,
  sha256: "2e08e2790489162105be79b7f26a81fde28ea30119fa6df12594acd59f12dd96",
  /** The same file after its description's web addresses and chat template are blanked out (cleanModel). */
  cleanSha256: "33d491019ad1ad7ce3164d91cf21defc2034797ccd58bbd4e17d0c657d6d4592"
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

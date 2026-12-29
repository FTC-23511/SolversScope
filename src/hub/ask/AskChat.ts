// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/** One conversation: asks the model, runs the lookups it requests, and hands back the answer. No DOM (test/ask runs it). */

import { badAnswer, BLOCKED_ANSWER, checkQuestion } from "./askFilter";
import { AskSource, describeLog, firstLookups, runTool, searchFiles } from "./askTools";
import { madeCall, parseCall, systemTurn, toolResponse, userTurn, visibleText } from "./gemmaPrompt";
import { isAboutLog, isFactQuestion, wikipediaText } from "./general";
import { isFtcQuestion, mayBeFtc } from "./library";
import type { FileIndex } from "./userFiles";

/** The model's side: continues the prompt. Throws an error whose message starts with CONTEXT_FULL when it doesn't fit. */
export type Generate = (
  prompt: string,
  maxTokens: number,
  onText: (piece: string) => void
) => Promise<{ text: string; reason: "stop" | "length" | "cancelled" }>;

export const CONTEXT_FULL = "context-full";

export interface AskUpdate {
  /** The answer so far. */
  text: string;
  /** What it looked up, in order, with what came back. */
  lookups: { name: string; label: string; result: string; ok: boolean }[];
}

const MAX_LOOKUPS = 8;
const MAX_TOKENS = 1500;
/** Signs that it took "the search didn't show it" for "there is no such rule". */
const NO_RULE =
  /\b(rules?|manual|library|results?|documentation|information)\b[^.\n]{0,60}\b(do|does|did)(n't| not) (specify|say|state|mention|give|include|list|set)|\b(not|n't) (specified|mentioned|find|found)\b|\bno (specific|mention)\b/i;
const CHECK_MANUAL =
  "\n\n(This is only from the few sections the search found. There may still be a rule: check the Competition Manual.)";
/** Signs that it gave up without looking anything up. */
const GAVE_UP =
  /\b(need|require) (more|additional) (information|context|details)|\b(do not|don't) have (any )?(specific )?(information|access|details)|what you are (referring to|asking about)/i;
/** Asked for code, it may talk about "the code provided", which only it can see. */
const WANTS_CODE =
  /\b(write|give|show|make|create|need)\b.*\b(code|program|method|class|opmode|auto|autonomous|teleop)\b/i;
const SHOW_CODE = "\n\n(The user can't see these results. Write the code itself in your answer, in a code block.)";
const WIKIPEDIA_NOTE =
  "\n\n(These may or may not be about the question. Use them for names, dates and numbers if they are; if not, answer from what you know. Don't mention this search.)";
/** Asks back about data that it could look up. */
const ASKS_BACK =
  /\b(could|can|would) you (please )?(tell|provide|clarify|specify|give)|\bare you (asking|interested|looking)|\bI need to know\b/i;
/** Signs that it asked the user to do its job instead of looking something up. */
const DODGED =
  /find_fields|field_stats|find_times|value_at|list_shots|search_guide|search_ftc|exact name|(can|could) search (the|for)|please clarify|need to know (what|which)|need to look at|(what|which) (specific )?(field|time|data)[^.?]{0,30} (are you|you are|would you)|I can (find|provide|look)[^.]{0,60} for you|(provide|share|see) the log|only tell you (what|which) fields|(do not|don't) have the (specific |exact )?value/i;

export default class AskChat {
  private turns: string[] = [];
  private system: string;
  /** The last FTC question, so that a short follow-up is searched together with it. */
  private ftcTopic = "";
  /** The last question looked up in Wikipedia, for the same reason. */
  private topic = "";

  constructor(
    private source: AskSource,
    private generate: Generate
  ) {
    this.system = systemTurn(describeLog(source.log), source.files?.names);
  }

  /** The user added, removed or switched off a file: from the next question on. The chat goes on. */
  setFiles(files: FileIndex) {
    // A file that was switched off or removed is forgotten, with the answers that came from it
    if (this.source.files?.names.some((name) => !files.names.includes(name)))
      this.turns = this.turns.filter((turn) => !turn.includes("call:search_files"));
    this.source.files = files;
    this.system = systemTurn(describeLog(this.source.log), files.names);
  }

  async ask(question: string, onUpdate: (update: AskUpdate) => void): Promise<AskUpdate & { cancelled: boolean }> {
    const update: AskUpdate = { text: "", lookups: [] };
    // The model never sees a blocked question, not even in the next one's history
    const instead = checkQuestion(question);
    if (instead !== null) {
      update.text = instead;
      onUpdate(update);
      return { ...update, cancelled: false };
    }
    let turn = userTurn(question);
    const asked = new Set<string>();
    let retried = false;
    const inFiles = this.searchFiles(question, update);
    if (inFiles !== "") onUpdate(update);
    turn += inFiles;
    if (inFiles !== "" && this.source.files?.isAbout(question)) {
      // "What does my code do?": the file is the answer, the rest would only distract
    } else if (isFtcQuestion(question, this.source.library)) {
      turn += this.searchLibrary(question, update);
      onUpdate(update);
    } else {
      for (const { name, args } of firstLookups(question, this.source)) {
        const outcome = runTool(name, args, this.source);
        update.lookups.push({ name, label: outcome.label, result: outcome.text, ok: outcome.ok });
        turn += madeCall(name, args) + toolResponse(name, outcome.text);
        onUpdate(update);
      }
      if (
        update.lookups.length === 0 &&
        !isAboutLog(question, this.source.log.getFieldCount() > 0) &&
        isFactQuestion(question)
      ) {
        turn += await this.searchWikipedia(question, update);
        onUpdate(update);
      }
    }
    for (;;) {
      let draft = "";
      const result = await this.run(turn, (piece) => {
        draft += piece;
        update.text = visibleText(draft);
        if (badAnswer(update.text)) update.text = BLOCKED_ANSWER;
        onUpdate(update);
      });
      if (badAnswer(visibleText(result.text))) {
        update.text = BLOCKED_ANSWER;
        onUpdate(update);
        return { ...update, cancelled: false };
      }
      if (result.reason === "cancelled") return { ...update, cancelled: true };
      const call = parseCall(result.text);
      // Better a search that finds nothing useful than "I don't know" when the answer is in the library
      if (call === null && update.lookups.length === 0 && !retried && GAVE_UP.test(result.text) && mayBeFtc(question)) {
        retried = true;
        turn = userTurn(question) + this.searchLibrary(question, update);
        onUpdate(update);
        continue;
      }
      if (
        call === null &&
        update.lookups.length <= 2 &&
        !retried &&
        (DODGED.test(result.text) ||
          (update.lookups.some((l) => l.ok) && /\b(do not|don't) have access to\b/i.test(result.text)) ||
          (this.source.log.getFieldCount() > 0 && !mayBeFtc(question) && ASKS_BACK.test(result.text)))
      ) {
        retried = true;
        // Keep what it already found, or it says that it can't get it
        const found = turn.slice(userTurn(question).length);
        const hint = update.lookups.some((l) => l.ok && l.name === "search_ftc")
          ? "(Answer from the results below. They have what you need.)"
          : "(Look this up yourself with your functions, then answer. Use the whole log. Don't ask me anything.)";
        turn = userTurn(question + "\n" + hint) + found;
        continue;
      }
      if (call === null || update.lookups.length >= MAX_LOOKUPS) {
        update.text = visibleText(result.text);
        if (result.reason === "length")
          update.text += "\n\n(Stopped here: the answer got too long. Ask it to continue.)";
        if (update.lookups.some((l) => l.name === "search_ftc") && NO_RULE.test(update.text))
          update.text += CHECK_MANUAL;
        if (update.text === "")
          update.text = "I couldn't find an answer to that. Try asking about one thing at a time.";
        this.turns.push(turn + result.text.replace(/<\|tool_call>[\s\S]*$/, "") + "<turn|>\n");
        onUpdate(update);
        return { ...update, cancelled: false };
      }
      if (call.name === "search_files") {
        const again = this.searchFiles(String(call.args.search ?? question), update);
        turn += again !== "" ? again : result.text + toolResponse(call.name, "Nothing found in the files.");
        if (again === "") update.lookups.push({ name: call.name, label: "Searched your files", result: "", ok: false });
        onUpdate(update);
        continue;
      }
      if (call.name === "search_wikipedia") {
        // It copies the lookup made for an earlier question
        const again = await this.searchWikipedia(String(call.args.search ?? question), update);
        turn +=
          again === "" ? result.text + toolResponse(call.name, "Nothing found. Answer from what you know.") : again;
        if (again === "") update.lookups.push({ name: call.name, label: "Searched Wikipedia", result: "", ok: false });
        onUpdate(update);
        continue;
      }
      const outcome = runTool(call.name, call.args, this.source);
      update.lookups.push({ name: call.name, label: outcome.label, result: outcome.text, ok: outcome.ok });
      onUpdate(update);
      // Asking the same thing again means it is stuck: tell it to finish
      const key = call.name + JSON.stringify(call.args);
      const nudge =
        asked.has(key) || update.lookups.length === MAX_LOOKUPS
          ? " You already have this. Answer now with what you know."
          : "";
      asked.add(key);
      turn += result.text + toolResponse(call.name, outcome.text + nudge);
    }
  }

  /** Looks in the user's own files, before the model answers. Nothing when they aren't about the question. */
  private searchFiles(question: string, update: AskUpdate): string {
    const text = question.trim();
    const found = searchFiles(text, this.source);
    if (found === "") return "";
    update.lookups.push({
      name: "search_files",
      label: "Searched your files for “" + text + "”",
      result: found,
      ok: true
    });
    return madeCall("search_files", { search: text }) + toolResponse("search_files", found);
  }

  /** Searches the FTC library for the model, before it answers. */
  private searchLibrary(question: string, update: AskUpdate): string {
    const text = question.trim();
    // Only a follow-up like "and in teleop?" needs the question before it
    const followUp = /^(and|what about|how about|why|ok|so)\b/i.test(text) || text.split(/\s+/).length < 4;
    const search = ((followUp ? this.ftcTopic + " " : "") + text).trim();
    this.ftcTopic = text;
    const found = runTool("search_ftc", { search }, this.source);
    update.lookups.push({ name: "search_ftc", label: found.label, result: found.text, ok: found.ok });
    const note = WANTS_CODE.test(text) && found.text.includes("```") ? SHOW_CODE : "";
    return madeCall("search_ftc", { search }) + toolResponse("search_ftc", found.text + note);
  }

  /** Looks a general question up in the offline Wikipedia, before the model answers. Nothing when it has nothing on it. */
  private async searchWikipedia(question: string, update: AskUpdate): Promise<string> {
    if (this.source.wikipedia === undefined) return "";
    const text = question.trim();
    // "When was he born?" needs the question before it
    const followUp =
      /^(and|what about|how about|why\??$)|\b(he|she|they|it|its|his|her|their|him|them|that|this)\b/i.test(text);
    const search = ((followUp ? this.topic + " " : "") + text).trim();
    if (!followUp) this.topic = text;
    const found = wikipediaText(await this.source.wikipedia(search).catch(() => []));
    if (found === "") return "";
    const label = "Searched the offline Wikipedia for “" + search + "”";
    update.lookups.push({ name: "search_wikipedia", label, result: found, ok: true });
    return madeCall("search_wikipedia", { search }) + toolResponse("search_wikipedia", found + WIKIPEDIA_NOTE);
  }

  /** Continues the conversation, forgetting its oldest questions when it no longer fits. */
  private async run(turn: string, onText: (piece: string) => void) {
    for (;;) {
      try {
        return await this.generate(this.system + this.turns.join("") + turn, MAX_TOKENS, onText);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith(CONTEXT_FULL)) throw error;
        if (this.turns.length === 0)
          throw new Error("That question needs more of the log than the model can read at once.");
        this.turns.shift();
      }
    }
  }
}

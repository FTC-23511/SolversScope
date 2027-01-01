// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** One conversation: asks the model, runs the lookups it requests, and hands back the answer. No DOM (test/ask runs it). */

import { badAnswer, BLOCKED_ANSWER, checkQuestion } from "./askFilter";
import { AskSource, describeLog, firstLookups, runTool, searchFiles } from "./askTools";
import { evaluate, findWrongSum, showNumber, workOut } from "./calculator";
import { checkCode } from "./codeCheck";
import { dropRules, fixSeason, unsupported } from "./factCheck";
import { CHECK_PROGRAM, fixFtcCode, PROGRAM_GUIDE, PROGRAM_START, wantsProgram } from "./ftcCode";
import { difficulty, isAboutLog, isFactQuestion, isFollowUp, isOurGame, wikipediaText } from "./general";
import { isFtcQuestion, mayBeFtc } from "./library";
import {
  closeBeforeCall,
  endThinking,
  isThinking,
  madeCall,
  NO_THOUGHT,
  parseCall,
  pastAnswer,
  systemTurn,
  THINK_FIRST,
  toolResponse,
  userTurn,
  visibleText,
  withoutThoughts
} from "./prompt";
import { robotMath } from "./robotMath";
import { checkRun, wantsCheckup } from "./runCheck";
import type { FileIndex } from "./userFiles";

/**
 * The model's side: continues the prompt. `onText` returns true to stop it there (the reason is then "cancelled"). Throws an
 * error whose message starts with CONTEXT_FULL when it doesn't fit.
 */
export type Generate = (
  prompt: string,
  maxTokens: number,
  onText: (piece: string) => boolean
) => Promise<{ text: string; reason: "stop" | "length" | "cancelled" }>;

export const CONTEXT_FULL = "context-full";

export interface AskUpdate {
  /** The answer so far. */
  text: string;
  /** What it looked up, in order, with what came back. */
  lookups: { name: string; label: string; result: string; ok: boolean }[];
  /** Working out a hard question: nothing to show yet. */
  thinking?: boolean;
}

const TOO_MUCH = "That question needs more than the model can read at once.";
const MAX_LOOKUPS = 8;
const MAX_SEARCHES = 3;
const MAX_TOKENS = 1500;
/** Characters of thinking before an answer, by how hard the question is (100 take about 1.5 s): then it has to answer with what it has. */
const THOUGHT = { hard: 2000, medium: 900, easy: 0, afterLookup: 500 };
/** Signs that it took "the search didn't show it" for "there is no such rule". */
const NO_RULE =
  /\b(rules?|manual|library|results?|documentation|information)\b[^.\n]{0,60}\b(do|does|did)(n't| not) (specify|say|state|mention|give|include|list|set)|(\bnot|n't) (specified|mentioned|find|found)\b|\bno (specific|mention)\b/i;
const CHECK_MANUAL =
  "\n\n(This is only from the few sections the search found. There may still be a rule: check the Competition Manual.)";
/** Signs that it gave up without looking anything up. */
const GAVE_UP =
  /\b(need|require) (more|additional) (information|context|details)|\b(do not|don't) have (any )?(specific )?(information|access|details)|what you are (referring to|asking about)/i;
/** Asked for code, it may talk about "the code provided", which only it can see. */
const WANTS_CODE =
  /\b(write|give|show|make|create|need)\b.*\b(code|program|method|class|opmode|auto|autonomous|teleop)\b/i;
const SHOW_CODE = "\n\n(The user can't see these results. Write the code itself in your answer, in a code block.)";
/** Signs that the FTC library was the wrong place to look. */
const NOT_THERE =
  /\b(couldn't|could not|can't|cannot|didn't|did not|unable to) find\b|\b(do|does|did)(n't| not) (contain|have|include|provide|mention|cover|give|specify|state|say)\b|\bno (information|mention)\b|(\bnot|n't) (mentioned|related|contain\w*|found)\b/i;
/** Signs that it thinks its lookups are all it knows. */
const NO_KNOWLEDGE =
  /\b(don't|do not) have (direct )?access to (general|real|world|external|factual|that|this|information)|\b(don't|do not) have (real.world|general|current|live) (data|knowledge|information)|\b(outside|beyond) the scope\b/i;
/** Made up, so there is nothing to look up, even if it is about a robot. */
const CREATIVE = /\b(story|stories|poem|haiku|limerick|joke|song|lyrics|rap|riddle)\b/i;
const NEEDS_INTERNET = /\b(internet|online|web|website|weather|news|today|tonight|tomorrow|yesterday|right now)\b/i;
const NOT_FTC = "\n(This isn't about FTC. Answer from what you know.)";
/** Without this it turns down stories and the like, because they have nothing to do with FTC or the log. */
const GENERAL =
  "\n(This looks like a general request. If it is, do it yourself, fully, without mentioning FTC, the log or functions.)";
const SUMS_NOTE = "\n\n(Worked out exactly by the app. Use these numbers.)";
/** Wrong sums put right in one answer. */
const MAX_FIXES = 12;
const WIKIPEDIA_NOTE =
  "\n\n(These may or may not be about the question. Use them for names, dates and numbers if they are; if not, answer from what you know. Don't mention this search.)";
const FIX_PROGRAM =
  "(This program doesn't compile yet. Write the whole program again in one code block with these mistakes put right and everything else the same. Don't write about the mistakes.)\n";
const CHECKUP_NOTE =
  "\n\n(The app went through the whole log for this. Say the most important things first, with their times. If nothing stands out, say so. Don't add problems that aren't here.)";
/** Asks back about data that it could look up. */
const ASKS_BACK =
  /\b(could|can|would) you (please )?(tell|provide|clarify|specify|give)|\bare you (asking|interested|looking)|\bI need to know\b/i;
/** Signs that it asked the user to do its job instead of looking something up. */
const DODGED =
  /find_fields|field_stats|find_times|value_at|list_shots|search_guide|search_ftc|exact name|(can|could) search (the|for)|please clarify|need to know (what|which)|need to look at|(what|which) (specific )?(field|time|data)[^.?]{0,30} (are you|you are|would you)|I can (find|provide|look)[^.]{0,60} for you|(provide|share|see) the log|only tell you (what|which) fields|(do not|don't) have the (specific |exact )?value/i;

/** Under a program: what is still wrong with it, or only that it should be checked. */
const programNote = (mistakes: string[]) =>
  (mistakes.length > 0
    ? "\n\n(This probably doesn't compile yet:\n" + mistakes.map((m) => "- " + m).join("\n") + ")"
    : "") + CHECK_PROGRAM;
/** Under an answer about the rules: what it said that it didn't read. */
const doubtNote = (doubts: string[]) =>
  doubts.length === 0
    ? ""
    : "\n\n(Check this in the Competition Manual: " + doubts.slice(0, 4).join(", ") + " wasn't in what Ask read.)";

export default class AskChat {
  private turns: string[] = [];
  private system: string;
  /** The last FTC question, so that a short follow-up is searched together with it. */
  private ftcTopic = "";
  /** Where the last question was answered from. */
  private last: "ftc" | "other" = "other";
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
      this.turns = this.turns.filter((turn) => !turn.includes("<function=search_files>"));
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
    // Only for where to look: the model reads it as it was typed
    const meant = this.source.library.spell(question);
    // "How long can we do it?" after a question about pinning
    const followUp = this.last === "ftc" && isFollowUp(meant) && mayBeFtc(meant) && this.workOut(meant, null) === "";
    this.last = "other";
    let head = userTurn(question);
    let turn = head;
    const asked = new Set<string>();
    let retried = false;
    let nudged = false;
    let factChecked = false;
    /** The first answer that had something wrong with it, to fall back on. */
    let before: { text: string; turn: string; wrong: number } | null = null;
    let codeChecked = false;
    const logOpen = this.source.log.getFieldCount() > 0;
    const creative = CREATIVE.test(question) && !isOurGame(meant);
    const level = difficulty(meant);
    // The numbers of a log question are looked up, not worked out
    /** What its answer has to start with. */
    let opening = "";
    let thought = THOUGHT[level === "hard" && logOpen && isAboutLog(question, true) ? "medium" : level];
    const inFiles = this.searchFiles(question, update);
    if (inFiles !== "") onUpdate(update);
    turn += inFiles;
    const sums = this.workOut(question, update);
    if (sums !== "") onUpdate(update);
    turn += sums;
    const checkup = logOpen && wantsCheckup(question) ? this.checkUp(update) : "";
    if (checkup !== "") {
      turn += checkup;
      onUpdate(update);
    } else if (sums !== "" && !isOurGame(meant)) {
      // The answer is worked out already
      thought = 0;
    } else if (inFiles !== "" && this.source.files?.isAbout(question)) {
      // "What does my code do?": the file is the answer, the rest would only distract
    } else if (!creative && (followUp || isFtcQuestion(meant, this.source.library))) {
      this.last = "ftc";
      const programs = wantsProgram(meant) ? this.findPrograms(meant, update) : "";
      turn += programs === "" ? this.searchLibrary(meant, update) : programs;
      if (programs !== "") {
        opening = PROGRAM_START;
        // Thinking first made it stray from the programs that work
        thought = 0;
      }
      onUpdate(update);
    } else {
      for (const { name, args } of firstLookups(question, this.source)) {
        const outcome = runTool(name, args, this.source);
        update.lookups.push({ name, label: outcome.label, result: outcome.text, ok: outcome.ok });
        turn += madeCall(name, args) + toolResponse(outcome.text);
        onUpdate(update);
      }
      if (update.lookups.length === 0 && !isAboutLog(question, logOpen) && isFactQuestion(question)) {
        turn += await this.searchWikipedia(question, update);
        onUpdate(update);
      }
    }
    if (
      update.lookups.length === 0 &&
      !isAboutLog(question, logOpen) &&
      !isOurGame(meant) &&
      !NEEDS_INTERNET.test(question)
    )
      turn = head = userTurn(question + GENERAL);
    const start = turn;
    for (;;) {
      const result = await this.write(turn, question, thought, opening, (draft) => {
        update.thinking = isThinking(draft);
        update.text = visibleText(draft);
        if (badAnswer(update.text)) update.text = BLOCKED_ANSWER;
        onUpdate(update);
      }).catch((error) => {
        // No room to put the answer right: the first one stays
        if (before !== null && error instanceof Error && error.message === TOO_MUCH) return before.turn;
        // Its own lookups filled its memory: go back to what the app looked up
        if (turn === start || !(error instanceof Error) || error.message !== TOO_MUCH) throw error;
        return null;
      });
      if (result === null) {
        turn = start;
        continue;
      }
      if (typeof result === "string") {
        update.text = before!.text;
        this.turns.push(before!.turn);
        onUpdate(update);
        return { ...update, cancelled: false };
      }
      if (badAnswer(visibleText(result.text))) {
        update.text = BLOCKED_ANSWER;
        onUpdate(update);
        return { ...update, cancelled: false };
      }
      update.thinking = false;
      if (result.reason === "cancelled") return { ...update, cancelled: true };
      // It has thought about the question: from here on only about what it looks up
      thought = Math.min(thought, THOUGHT.afterLookup);
      const call = parseCall(result.text);
      // It writes "don’t" as often as "don't"
      const said = withoutThoughts(result.text).replace(/’/g, "'");
      // Better a search that finds nothing useful than "I don't know" when the answer is in the library
      if (
        call === null &&
        update.lookups.length === 0 &&
        !retried &&
        // Or that there is no such rule, without looking
        (GAVE_UP.test(said) || (/\b(manual|rules?)\b/i.test(said) && NO_RULE.test(said))) &&
        mayBeFtc(question)
      ) {
        retried = true;
        thought = Math.max(thought, THOUGHT.medium);
        turn = userTurn(question) + this.searchLibrary(question, update);
        onUpdate(update);
        continue;
      }
      // "Who invented the electric motor?" sounds like FTC, but its library only has this season and robot building
      if (
        call === null &&
        !retried &&
        update.lookups.length > 0 &&
        update.lookups.every((l) => l.name === "search_ftc") &&
        !isOurGame(meant) &&
        NOT_THERE.test(said)
      ) {
        retried = true;
        thought = Math.max(thought, THOUGHT.medium);
        update.lookups.length = 0;
        const facts = await this.searchWikipedia(question, update);
        turn = facts === "" ? userTurn(question + NOT_FTC) : userTurn(question) + facts;
        onUpdate(update);
        continue;
      }
      if (
        call === null &&
        !retried &&
        update.lookups.length === 0 &&
        NO_KNOWLEDGE.test(said) &&
        !isAboutLog(question, logOpen) &&
        !isOurGame(meant) &&
        !NEEDS_INTERNET.test(question)
      ) {
        retried = true;
        thought = Math.max(thought, THOUGHT.medium);
        turn = userTurn(question + NOT_FTC);
        continue;
      }
      if (
        call === null &&
        update.lookups.length <= 2 &&
        !retried &&
        (DODGED.test(said) ||
          (update.lookups.some((l) => l.ok) && /\b(do not|don't) have access to\b/i.test(said)) ||
          (logOpen && !mayBeFtc(question) && ASKS_BACK.test(said)))
      ) {
        retried = true;
        thought = Math.max(thought, THOUGHT.medium);
        // Keep what it already found, or it says that it can't get it
        const found = turn.slice(head.length);
        const hint = update.lookups.some((l) => l.ok && l.name === "search_ftc")
          ? "(Answer from the results below. They have what you need.)"
          : "(Look this up yourself with your functions, then answer. Use the whole log. Don't ask me anything.)";
        turn = userTurn(question + "\n" + hint) + found;
        continue;
      }
      if (call === null || update.lookups.length >= MAX_LOOKUPS) {
        let text = fixFtcCode(visibleText(result.text));
        let past = turn + pastAnswer(result.text);
        const isProgram = opening === PROGRAM_START;
        // Names that the SDK doesn't have, variables that were never made: the model gets one chance to put them right
        const mistakes = isProgram ? checkCode(text) : [];
        if (mistakes.length > 0 && !codeChecked) {
          codeChecked = true;
          before = { text: text + programNote(mistakes), turn: past, wrong: mistakes.length };
          const list = mistakes.map((m) => "- " + m).join("\n");
          update.lookups.push({ name: "check_code", label: "Found mistakes in the program", result: list, ok: true });
          update.text = "";
          onUpdate(update);
          turn = past + userTurn(FIX_PROGRAM + list);
          continue;
        }
        // Numbers and rules that it didn't read come from its memory
        const readRules = update.lookups.some(
          (l) => l.name === "search_ftc" && l.ok && /^\[(rules sheet|official)/m.test(l.result)
        );
        // Not "who invented the electric motor?": that is searched too, but its answer isn't in the rules
        const aboutRules = followUp || isOurGame(meant) || /\brobots?\b/i.test(meant);
        const checksFacts = readRules && aboutRules && !isProgram && !WANTS_CODE.test(question);
        // Not what it was told not to say
        const seen = this.turns.join("") + question + turn.slice(head.length);
        if (checksFacts) text = fixSeason(text, seen);
        let doubts = checksFacts ? unsupported(text, seen) : [];
        if (doubts.length > 0) {
          text = dropRules(text, doubts);
          doubts = unsupported(text, seen);
        }
        if (doubts.length > 0 && !factChecked && result.reason !== "length") {
          factChecked = true;
          before = { text: text + doubtNote(doubts), turn: past, wrong: doubts.length };
          const found = turn.slice(head.length);
          const which = doubts.slice(0, 4).join(", ");
          update.lookups.push({
            name: "check_answer",
            label: "Checked the numbers in the answer",
            result: "Not in what it read: " + which + ". So it answered again.",
            ok: true
          });
          head = userTurn(
            question +
              "\n(Use only amounts and rule numbers that are in the results below. These are not: " +
              which +
              ")"
          );
          turn = head + found;
          continue;
        }
        const wrong = isProgram ? mistakes.length : doubts.length;
        // The second try is only better if less is wrong with it
        if (before !== null && wrong >= before.wrong && wrong > 0) [text, past] = [before.text, before.turn];
        else if (isProgram) text += programNote(mistakes);
        else text += doubtNote(doubts);
        update.text = text;
        if (result.reason === "length")
          update.text += "\n\n(Stopped here: the answer got too long. Ask it to continue.)";
        if (update.lookups.some((l) => l.name === "search_ftc") && NO_RULE.test(said)) update.text += CHECK_MANUAL;
        if (update.text === "")
          update.text = "I couldn't find an answer to that. Try asking about one thing at a time.";
        this.turns.push(past);
        onUpdate(update);
        return { ...update, cancelled: false };
      }
      if (call.name === "check_run") {
        // It copies the check-up made for an earlier question
        const again = this.checkUp(update);
        turn += again === "" ? result.text + toolResponse("This log has nothing to check.") : again;
        if (again === "") update.lookups.push({ name: call.name, label: "Checked the run", result: "", ok: false });
        onUpdate(update);
        continue;
      }
      if (call.name === "search_files") {
        const again = this.searchFiles(String(call.args.search ?? question), update);
        turn += again !== "" ? again : result.text + toolResponse("Nothing found in the files.");
        if (again === "") update.lookups.push({ name: call.name, label: "Searched your files", result: "", ok: false });
        onUpdate(update);
        continue;
      }
      if (call.name === "search_wikipedia") {
        // It copies the lookup made for an earlier question
        const again = await this.searchWikipedia(String(call.args.search ?? question), update);
        turn += again === "" ? result.text + toolResponse("Nothing found. Answer from what you know.") : again;
        if (again === "") update.lookups.push({ name: call.name, label: "Searched Wikipedia", result: "", ok: false });
        onUpdate(update);
        continue;
      }
      if (call.name === "calculate") {
        // It copies the sum worked out for an earlier question
        const sum = String(call.args.sum ?? "");
        const value = evaluate(sum);
        const text = value === null ? "Not a sum. Work it out in steps." : sum + " = " + showNumber(value);
        update.lookups.push({ name: call.name, label: "Worked out " + sum, result: text, ok: value !== null });
        turn += result.text + toolResponse(text);
        onUpdate(update);
        continue;
      }
      const outcome = runTool(call.name, call.args, this.source);
      // The app may have looked the same thing up before it answered
      const known = update.lookups.some((l) => l.name === call.name && l.result === outcome.text);
      update.lookups.push({ name: call.name, label: outcome.label, result: outcome.text, ok: outcome.ok });
      onUpdate(update);
      // Asking the same thing again means it is stuck: tell it to finish
      const key = call.name + JSON.stringify(call.args);
      const repeated = known || asked.has(key);
      // Or it goes on searching for one that says it all
      const searches = update.lookups.filter((l) => l.name === "search_ftc").length;
      const nudge =
        repeated || searches >= MAX_SEARCHES || update.lookups.length === MAX_LOOKUPS
          ? " You already have this. Answer now with what you know."
          : "";
      asked.add(key);
      // Told to answer, it looked things up again
      if (nudged) {
        opening = "From what I found: ";
        thought = 0;
      }
      nudged = nudge !== "";
      turn += result.text + toolResponse(repeated ? nudge.trim() : outcome.text + nudge);
    }
  }

  /** Sums, conversions and dates in the question, worked out before the model answers. */
  private workOut(question: string, update: AskUpdate | null): string {
    const lines = [...workOut(question), ...robotMath(question)];
    if (lines.length === 0) return "";
    const text = lines.join("\n");
    update?.lookups.push({ name: "calculate", label: "Worked out the numbers", result: text, ok: true });
    return madeCall("calculate", { sum: question.trim() }) + toolResponse(text + SUMS_NOTE);
  }

  /**
   * Has the model write. At the first wrong sum it is stopped and goes on from the correct number, and thinking that takes
   * too long is ended so that it answers.
   */
  private async write(
    turn: string,
    question: string,
    thought: number,
    opening: string,
    onDraft: (draft: string) => void
  ) {
    let kept = opening !== "" ? NO_THOUGHT + opening : thought > 0 ? THINK_FIRST : NO_THOUGHT;
    // The markers around the thinking aren't part of a sum
    const wrongSum = (text: string) =>
      findWrongSum(
        text.replace(/<\/?think>/g, (m) => "?".repeat(m.length)),
        question
      );
    for (let fixes = 0; ; ) {
      let draft = kept;
      let halted = false;
      const result = await this.run(turn + kept, MAX_TOKENS, (piece) => {
        if (halted) return true;
        draft += piece;
        onDraft(draft);
        const thoughtTooLong = isThinking(draft) && draft.length > thought;
        // Only whole sentences and lines: the end of a number or sum may still come
        const end = /\s/.test(piece) ? Math.max(draft.lastIndexOf("\n"), draft.lastIndexOf(". ")) : 0;
        const lines = draft.slice(0, Math.max(0, end));
        const inCode = lines.split("```").length % 2 === 0;
        halted = thoughtTooLong || (lines !== "" && !inCode && fixes < MAX_FIXES && wrongSum(lines) !== null);
        return halted;
      });
      // A lookup asked for in the middle of its thinking
      const text = closeBeforeCall(kept + result.text);
      if (result.reason === "cancelled" && !halted) return { text, reason: result.reason };
      const wrong = fixes < MAX_FIXES ? wrongSum(text) : null;
      if (wrong !== null) {
        kept = text.slice(0, wrong.start) + wrong.right;
        fixes++;
      } else if (isThinking(text) && (text.length > thought || result.reason !== "cancelled")) {
        kept = endThinking(text);
      } else if (halted && result.reason === "cancelled") {
        kept = text;
      } else return { text, reason: result.reason };
      onDraft(kept);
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
    return madeCall("search_files", { search: text }) + toolResponse(found);
  }

  /** Goes through the whole log for "what went wrong?". Nothing when the log has none of what it knows. */
  private checkUp(update: AskUpdate): string {
    const lines = checkRun(this.source.log, this.source.shots());
    if (lines.length === 0) return "";
    const text = lines.join("\n");
    update.lookups.push({ name: "check_run", label: "Checked the whole run", result: text, ok: true });
    return madeCall("check_run", {}) + toolResponse(text + CHECKUP_NOTE);
  }

  /** The programs closest to the one asked for, for the model to start from. */
  private findPrograms(question: string, update: AskUpdate): string {
    const text = question.trim();
    const found = this.source.library.search(text, 3, "programs");
    if (found.length === 0) return "";
    this.ftcTopic = text;
    const result = found.map((s) => s.title + "\n" + s.text).join("\n\n");
    update.lookups.push({ name: "search_ftc", label: "Looked for programs like it", result, ok: true });
    return madeCall("search_ftc", { search: text }) + toolResponse(result + PROGRAM_GUIDE);
  }

  /** Searches the FTC library for the model, before it answers. */
  private searchLibrary(question: string, update: AskUpdate): string {
    const text = question.trim();
    // Only a follow-up like "and in teleop?" needs the question before it
    const search = ((isFollowUp(text) ? this.ftcTopic + " " : "") + text).trim();
    // What it is about stays known for the follow-up after this one
    this.ftcTopic = search.slice(-160);
    const found = runTool("search_ftc", { search }, this.source);
    const unknown = this.source.library.unknownRules(text);
    if (unknown.length > 0) {
      const { manualVersion } = this.source.library.library;
      const none = "There is no rule " + unknown.join(" or ") + " in this season's manual (" + manualVersion + ").";
      update.lookups.push({
        name: "search_ftc",
        label: "Looked for rule " + unknown.join(", "),
        result: none,
        ok: true
      });
      return madeCall("search_ftc", { search }) + toolResponse(none + " Say that, and don't guess what it could say.");
    }
    update.lookups.push({ name: "search_ftc", label: found.label, result: found.text, ok: found.ok });
    const note = WANTS_CODE.test(text) && found.text.includes("```") ? SHOW_CODE : "";
    return madeCall("search_ftc", { search }) + toolResponse(found.text + note);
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
    return madeCall("search_wikipedia", { search }) + toolResponse(found + WIKIPEDIA_NOTE);
  }

  /** Has the model read its instructions and the chat so far, so that the next question starts right away. */
  async warmUp() {
    await this.run("", 0, () => true).catch(() => {});
  }

  /** Continues the conversation, forgetting its oldest questions when it no longer fits. */
  private async run(turn: string, maxTokens: number, onText: (piece: string) => boolean) {
    for (;;) {
      try {
        return await this.generate(this.system + this.turns.join("") + turn, maxTokens, onText);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith(CONTEXT_FULL)) throw error;
        if (this.turns.length === 0) throw new Error(TOO_MUCH);
        this.turns.shift();
      }
    }
  }
}

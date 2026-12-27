// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * When Ask looks a question up in the offline Wikipedia, and how the model gets what was found. As with the FTC library, the
 * app decides: the model is too small to know when it doesn't know.
 */

import type { Passage } from "../../shared/ask";

/** Asks for something to be made or worked out, not for a fact. */
const TASK =
  /^(please |can you |could you |hey,? )*(write|compose|draft|create|make|build|generate|code|program|fix|debug|solve|calculate|compute|simplify|factor|translate|rewrite|rephrase|proofread|summari[sz]e|edit|check|help|play|pretend|imagine|roleplay|suggest|recommend|brainstorm|plan|continue|thanks?|thank you|hi|hello|hey|yes|no|ok|look up the weather)\b|\b(joke|poem|story|haiku|song about|riddle|essay|email|letter|code|java|python|kotlin|function|method|algorithm|my|me feel|should i|weather|today|right now)\b|`|[=<>{}]|\d\s*[-+*/^]\s*\d/i;
/** Asks for a fact. */
const FACT =
  /\b(who|whom|whose|what|whats|when|where|which|why|how)\b|^(is|are|was|were|did|does|do|has|have|can)\b|\b(tell me (more )?about|explain|describe|define|definition|meaning|history of|difference between|facts? about|name (the|a|two|three|some))\b/i;

/** About SolversScope or something the team did: other lookups answer those. */
const OURS =
  /\b(we|our|ours|us|i|this (run|log|auto|match)|the (run|log|auto|open log|robot)|solversscope|shot lab|multisim|compare (two )?runs|drive sim|drive competition|auto check|leaderboard|telemetry tab|camera pov|op ?mode)\b/i;
/** With a log open, these in the past tense are about it. */
const IN_LOG =
  /\b(did|was|were|when)\b.*\b(robot|flywheel|launcher|shooter|intake|turret|hood|battery|voltage|speed|velocity|hives?|tip(s|ped)?|shots?|miss(ed|es)?|scored?|step by step)\b|\bat \d+(\.\d+)? ?(s|sec|seconds)\b/i;

/** Whether a question can only be about the open log or the app. */
export function isAboutLog(question: string, logOpen: boolean): boolean {
  return OURS.test(question) || (logOpen && IN_LOG.test(question));
}

export function isFactQuestion(question: string): boolean {
  const text = question.trim();
  if (text.length > 300 || TASK.test(text)) return false;
  return FACT.test(text) || text.split(/\s+/).length <= 4;
}

const MAX_CHARS = 3800;

/** The passages as the model reads them. */
export function wikipediaText(passages: Passage[]): string {
  return passages
    .map((p) => "[Wikipedia] " + p.title + (p.heading === "" ? "" : ": " + p.heading) + "\n" + p.text)
    .join("\n\n")
    .slice(0, MAX_CHARS);
}

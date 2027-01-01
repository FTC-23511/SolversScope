// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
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

/** Only about FTC or the user's own robot, where an answer from memory could be last season's rule. */
const OUR_GAME =
  /\b([IEAGRTC]\d{3}|ftc|first tech|biobuzz|hives?|nectar|pollen|alliances?|we|our|ours|us|teams?|rules?|legal|allowed|season|manual|match(es)?|inspection|referees?|fouls?|penalt(y|ies)|teleop|autonomous|auto|op ?modes?|drive (team|coach)|human player|portfolio|notebook|qualifiers?|driver (station|hub)|(control|expansion) hubs?|limelight|pinpoint|otos|gobilda|rev robotics|andymark|sdk|the robots?|ranking|points?|scor(e|es|ing)|flowers?|gardens?|the pits?|judges?(?!.*\bcourt)|interviews?|inspire|advancement|ceremon(y|ies)|competitions?|tournaments?)\b/i;

/** "How many cameras can a robot have?" asks for this season's limit. */
const ROBOT_LIMIT = /\b(how many|max|maximum|limit|most)\b.*\b(on|per|for|can|may) (a|one|each|any) robots?\b/i;

export function isOurGame(question: string): boolean {
  // The US isn't us
  question = question.replace(/\bU\.?S\.?(?![\w])/g, "America");
  return OUR_GAME.test(question) || ROBOT_LIMIT.test(question);
}

/** "It is legal": not about something said before. */
const EMPTY_IT =
  /\b(is|was) it (ever |still |also )?(ok|okay|legal|illegal|allowed|bad|good|possible|true|worth|better|safe|hard|easy)\b|\bdoes it (take|cost|matter|hurt|help)\b|\bit('s| is) (ok|legal|allowed)\b/gi;
const POINTS_BACK =
  /\b(it|its|they|them|their|those|these|that|this|he|she|him|her|his|the (same|first|second|third|other|last) one|one of them)\b/i;

/** Whether a question only makes sense after the one before it: "and in teleop?", "how long can we do it?" */
export function isFollowUp(question: string): boolean {
  const text = question.trim();
  const count = text.split(/\s+/).length;
  if (/^(and|what about|how about|but|so|ok|also)\b|^why\??$/i.test(text)) return count < 14;
  return count < 4 || (count < 14 && POINTS_BACK.test(text.replace(EMPTY_IT, " ")));
}

/** Rules come from the library: thinking about them first is slower and no better. */
const RULES =
  /\b([IEAGRTC]\d{3}|ftc|biobuzz|hives?|nectar|pollen|alliances?|rules?|legal|allowed|season|manual|match(es)?|inspection|referees?|fouls?|penalt(y|ies)|awards?|portfolio)\b/i;
const PUZZLE =
  /\b(logic|puzzle|riddle|prove|solve|step by step|think (hard|carefully|it through))\b|\b(what('s| is)|why|find|where).*\b(wrong|bug|mistake|print|output)\b[\s\S]*[;{}]|[;{}][\s\S]*\b(wrong|bug|mistake|print|output)\b/i;
/** Ties the parts of a problem together: "twice as many", "in front of", "each brother". */
const RELATION =
  /\b(each|every|all|both|together|total|altogether|twice|double|half|times as|more than|less than|fewer|older|younger|taller|shorter|faster|slower|behind|in front of|next to|left of|right of|average|chance|probability|remain(s|ing)?|same|same way|then|after|until|per|if)\b/gi;
const AMOUNTS = /\d[\d,]*(\.\d+)?|\b(two|three|four|five|six|seven|eight|nine|ten|twelve|dozen|half|twice|double)\b/gi;

/** Whether a question has several steps to get right, so that working them out first is worth the wait. */
export function needsThought(question: string): boolean {
  const text = question.trim();
  if (RULES.test(text)) return false;
  if (PUZZLE.test(text)) return true;
  if (!/\?|\b(find|work out|calculate|how|what|who|when)\b/i.test(text)) return false;
  const amounts = text.match(AMOUNTS)?.length ?? 0;
  const relations = new Set((text.match(RELATION) ?? []).map((word) => word.toLowerCase())).size;
  const sentences = text.split(/[.?!]\s+/).length;
  return (amounts >= 2 && (sentences >= 2 || relations >= 1)) || (sentences >= 3 && relations + amounts >= 1);
}

/** Asks to weigh, explain or judge something instead of just finding it. */
const WEIGH =
  /\b(why|compare|difference|versus|vs|better|best|worst|trade-?offs?|pros|cons|should (we|i|our|my)|which (one|is|are|of|should)|what if|what happens (if|when)|figure out|debug|fix|wrong|problem|doesn't|doesnt|isn't|isnt|won't|wont|keeps?|legal|illegal|allowed|strategy|explain how|prove)\b/i;
const LONG_QUESTION = 22;

/** How long the model should think before it answers. Finding one fact needs none, and is twice as quick without. */
export function difficulty(question: string): "easy" | "medium" | "hard" {
  const text = question.trim().replace(/’/g, "'");
  if (needsThought(text)) return "hard";
  // "How many alliances with 28 teams?": the number picks a row or a case
  const picks = /\bhow (many|much|long|far|big)\b/i.test(text) && /\d/.test(text);
  return picks || WEIGH.test(text) || text.split(/\s+/).length > LONG_QUESTION || text.includes("```")
    ? "medium"
    : "easy";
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

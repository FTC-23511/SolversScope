// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Puts misspelled FTC words right before the app decides where to look ("how manny points is a hve tip"): the search
 * matches words, so one wrong letter meant that nothing was looked up. The model still gets the question as it was typed.
 */

/** Only these are ever put in: a wrong guess about any other word would be worse than none. */
const WORDS =
  "hive pollen nectar flower garden loading zone alliance pneumatics expansion servo servos motor motors encoder encoders odometry mecanum swerve weight points parking pinning ranking winning lithium battery batteries penalty penalties referee qualifier qualification autonomous teleop robot robots gamepad controller launcher launching intake flywheel turret sensor sensors camera cameras inspection inspector alliances playoffs advancement portfolio notebook judging interview inspire award awards tournament tipping pollinator scoring penalized starting configuration dimensions solenoid magnet pneumatic wheels drivetrain chassis telemetry hardware localization limelight pedro pathing programming".split(
    " "
  );
/** Real words one letter away from those. */
const REAL =
  /^(hire|live|give|five|dive|hike|hide|have|hives|move|mover|motto|rotor|tutor|robin|robes|pairing|barking|marking|packing|warning|dining|lining|banking|raking|sparking|sharking|wights?|height|eight|freight|joints|paints|prints|pints|censor|censors|tensor|tensors|sensory|zones?|gone|bone|tone|done|none|stone|loaning|leading|lading|reward|rewards|award|toward|towards|pollin|pollens?|follow|fallen|hardcover|warden|harden|garner|flow|flowers|lower|power|tower|shower|flour|grower|startling|staring|staying|stating|scaring|soaring|scouring|storing|tipping|ripping|sipping|zipping|dipping|topping|typing|tapping|inspired?|aspire|require|empire|umpire|judge|judging|nudging|fudging|cameo|pedal|wheel|heels|expression|extension|expulsion|expensive|serve|serves|served|server|nerve|swerved?|swear|serious|charting|starring|launch|launched|launches|lunching|intakes?|intact|turrets?|programing|roaming|plating|batter|battered|bettery|robotic|motored)$/;
const COMMON = 3;

/** Letters to add, remove, change or swap to get from one word to the other, up to `most`. */
export function distance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    rows.push([i]);
    for (let j = 1; j <= b.length; j++) {
      let best = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        best = Math.min(best, rows[i - 2][j - 2] + 1);
      rows[i].push(best);
    }
  }
  return rows[a.length][b.length];
}

/** The question with its misspelled FTC words put right. `seen`: how often the library uses a word. */
export function correctSpelling(question: string, seen: (word: string) => number): string {
  // Code, names and rule numbers are what they are
  if (/```|[{};]/.test(question)) return question;
  return question.replace(/(?<![\w./'’-])[a-z]{3,}(?![\w./'’-]*[\d_(/])\b/gi, (typed, at: number) => {
    // "Zoe" is a name, not a zone
    if (/^[A-Z]/.test(typed) && !/(^|[.?!]\s+)$/.test(question.slice(0, at))) return typed;
    const word = typed.toLowerCase();
    if (/[A-Z]/.test(typed.slice(1)) || WORDS.includes(word) || REAL.test(word) || seen(word) >= COMMON) return typed;
    const most = word.length < 8 ? 1 : 2;
    let best: string | null = null;
    let least = most + 1;
    for (const right of WORDS) {
      if (right[0] !== word[0]) continue;
      const far = distance(word, right, most);
      // As far from two of them: no telling which
      if (far < least) [best, least] = [right, far];
      else if (far === least && far <= most && best !== null && !right.startsWith(best) && !best.startsWith(right))
        best = null;
    }
    return best !== null && least <= most ? best : typed;
  });
}

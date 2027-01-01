// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Which driving tab (Drive Sim or Drive Competition) runs the app's live clock. Only one can: a new one stops the old. */

export interface SimLiveTab {
  stop3d(): void;
}

let owner: SimLiveTab | null = null;

/** Stops whichever other driving tab holds the live clock (e.g. one hidden a moment ago). */
export function stopOtherSims(tab: SimLiveTab) {
  if (owner !== null && owner !== tab) owner.stop3d();
}

export function claimLive(tab: SimLiveTab) {
  owner = tab;
}

export function releaseLive(tab: SimLiveTab) {
  if (owner === tab) owner = null;
}

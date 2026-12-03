// Copyright (c) 2021-2026 Littleton Robotics
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Not a beta/alpha build: no welcome window, expiration notice, survey or feedback button. */
export const BETA_CONFIG: BetaConfig | null = null;

export type BetaConfig = {
  year: string;
  isAlpha: boolean;
  expiration: Date;
  surveyUrl: string | null;
};

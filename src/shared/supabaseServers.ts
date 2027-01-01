// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The Seattle Solvers Supabase projects, the only servers SolversScope connects to (publishable keys are public by
 * design). Server 0 also holds the leaderboard and the install counter. Used by Drive Competition multiplayer (hub) and the
 * one-time install count (main process).
 */
export const SUPABASE_SERVERS: readonly { url: string; anonKey: string }[] = [
  { url: "https://hottufjhotvydzzfhqdg.supabase.co", anonKey: "sb_publishable_QdWXwM2Niu8bLBu9J6gHNQ_XZDa6zyp" },
  { url: "https://zaspwoqqecwajlgisqgb.supabase.co", anonKey: "sb_publishable_aw95qArEbsnvcFFet3w2mQ_vobQjRLG" }
];

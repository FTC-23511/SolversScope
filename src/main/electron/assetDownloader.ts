// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

let statusText = "External downloads disabled. Using local assets.";

/** Standalone asset loop: Third-party downloads disabled. */
export async function startAssetDownloadLoop(updateCallback: () => Promise<void>) {
  await updateCallback();
}

/** Returns status of asset downloader. */
export function getAssetDownloadStatus() {
  return statusText;
}

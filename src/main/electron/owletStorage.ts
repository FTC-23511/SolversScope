// Copyright (c) 2021-2026 Littleton Robotics
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import { compareVersions } from "compare-versions";
import { app } from "electron";
import fs from "fs";
import path from "path";
import { INSTALLED_FILES } from "./ElectronConstants";
import getElectronPlatform from "./getElectronPlatform";

export const OWLET_STORAGE = path.join(app.getPath("userData"), "owlet");
const OWLET_BUNDLED_STORAGE = path.join(INSTALLED_FILES, "owlet", getElectronPlatform());

/**
 * Updates stored copies of owlet (CTRE's .hoot converter) from the ones shipped with the app. SolversScope never checks
 * for or downloads newer ones: only the build step does (npm run download-owlet).
 */
export async function copyBundledOwlet(): Promise<void> {
  // Create storage folder
  if (!fs.existsSync(OWLET_STORAGE)) {
    fs.mkdirSync(OWLET_STORAGE);
  }

  // Loop through bundled files
  let bundledFiles = await fs.promises.readdir(OWLET_BUNDLED_STORAGE);
  for (let i = 0; i < bundledFiles.length; i++) {
    let filename = bundledFiles[i];
    let bundledVersion = filename.split("-")[1];
    let compliancy = getCompliancy(filename);

    // Copy bundled file to storage folder
    let copy = async () => {
      await fs.promises.copyFile(path.join(OWLET_BUNDLED_STORAGE, filename), path.join(OWLET_STORAGE, filename));
      await fs.promises.chmod(path.join(OWLET_STORAGE, filename), 0o755);
    };

    // Look for stored version with same compliancy
    let storedFilenames = await fs.promises.readdir(OWLET_STORAGE);
    let storedFilename = storedFilenames.find((filename) => getCompliancy(filename) === compliancy);
    if (storedFilename !== undefined) {
      // Existing version found, check if bundled version is newer
      let storedVersion = storedFilename.split("-")[1];
      if (compareVersions(bundledVersion, storedVersion) > 0) {
        // Delete older version
        await fs.promises.unlink(path.join(OWLET_STORAGE, storedFilename));

        // Copy bundled version
        await copy();
      }
    } else {
      // No existing version with this compliancy, copy bundled version
      await copy();
    }
  }
}

/** Get compliancy string from filename (e.g. "C1"). */
function getCompliancy(filename: string): string {
  if (filename.endsWith(".exe")) {
    filename = filename.slice(0, -4);
  }
  let dashSplit = filename.split("-");
  if (dashSplit.length < 3) return "";
  return dashSplit[2];
}

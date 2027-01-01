// Copyright (c) 2021-2026 Littleton Robotics
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import crypto from "crypto";
import fs from "fs";

const FILENAME = "eng.traineddata.gz";
const URL = "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/" + FILENAME;
const SHA256 = "45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91"; // It ships in the installer

const response = await fetch(URL);
if (!response.ok) throw new Error("Download failed (" + response.status + ")");
const data = Buffer.from(await response.arrayBuffer());
if (crypto.createHash("sha256").update(data).digest("hex") !== SHA256) throw new Error(FILENAME + ": wrong hash");
fs.writeFileSync(FILENAME, data);

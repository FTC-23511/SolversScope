// Copyright (c) 2021-2026 Littleton Robotics
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import { exec, execFileSync } from "child_process";
import fs from "fs";
import path from "path";

const EMSCRIPTEN_VERSION = "4.0.12";
const EMSDK_DIR = path.resolve(".emsdk"); // Local copy of Emscripten, so nothing is installed on the machine
const EMSDK_REPOSITORY = "https://github.com/emscripten-core/emsdk.git";

/** Returns true if the "emcc" currently on the PATH is the right version. */
function systemEmccWorks() {
  try {
    return execFileSync("emcc", ["--version"], { encoding: "utf-8", shell: true, stdio: "pipe" }).includes(
      EMSCRIPTEN_VERSION
    );
  } catch {
    return false;
  }
}

/** Downloads Emscripten into .emsdk (needs only git and python) and returns the environment to run it with. */
function localEmscriptenEnv() {
  const run = (args, cwd) => execFileSync(args[0], args.slice(1), { cwd: cwd, stdio: "inherit", shell: true });
  const emsdkScript = path.join(EMSDK_DIR, process.platform === "win32" ? "emsdk.bat" : "emsdk");
  if (!fs.existsSync(emsdkScript)) {
    console.log("Emscripten not found, downloading it into .emsdk (one time, a few hundred MB)...");
    run(["git", "clone", "--depth", "1", EMSDK_REPOSITORY, EMSDK_DIR]);
  }
  const configPath = path.join(EMSDK_DIR, ".emscripten");
  const installedMarker = path.join(EMSDK_DIR, `.installed-${EMSCRIPTEN_VERSION}`);
  if (!fs.existsSync(installedMarker) || !fs.existsSync(configPath)) {
    run([`"${emsdkScript}"`, "install", EMSCRIPTEN_VERSION], EMSDK_DIR);
    run([`"${emsdkScript}"`, "activate", EMSCRIPTEN_VERSION], EMSDK_DIR);
    fs.writeFileSync(installedMarker, "");
  }
  return {
    ...process.env,
    EM_CONFIG: configPath,
    PATH: path.join(EMSDK_DIR, "upstream", "emscripten") + path.delimiter + process.env.PATH
  };
}

let emccEnv = process.env;
try {
  await new Promise(async (resolve, reject) => {
    // Find Emscripten (use the system one if it is the right version, otherwise a local copy)
    try {
      if (!systemEmccWorks()) emccEnv = localEmscriptenEnv();
    } catch (error) {
      console.error("Failed to set up Emscripten automatically. Is git and python installed?", error);
      reject();
      return;
    }

    // Create directories
    if (!fs.existsSync("bundles")) {
      fs.mkdirSync("bundles");
    }
    if (!fs.existsSync("lite/static/bundles")) {
      fs.mkdirSync("lite/static/bundles");
    }

    // Compile wasm
    let inPath, outPath;
    if (process.platform === "win32") {
      inPath = "src\\hub\\dataSources\\wpilog\\indexer\\wpilogIndexer.c";
      outPath = "bundles\\wpilogIndexer.js";
    } else {
      inPath = "'src/hub/dataSources/wpilog/indexer/wpilogIndexer.c'";
      outPath = "'bundles/wpilogIndexer.js' ";
    }
    exec(
      `emcc ${inPath} -o ${outPath} -sEXPORT_ES6 -sEXPORTED_FUNCTIONS=_run,_malloc -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF64,HEAPU32 -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=4294967296 -O3`,
      { env: emccEnv },
      (error, stdout, stderr) => {
        console.log(stdout);
        console.error(stderr);
        if (error === null) {
          // Copy to Lite bundles
          fs.copyFileSync("bundles/wpilogIndexer.js", "lite/static/bundles/wpilogIndexer.js");
          fs.copyFileSync("bundles/wpilogIndexer.wasm", "lite/static/bundles/wpilogIndexer.wasm");

          // Exit successfully
          resolve();
        } else {
          reject();
        }
      }
    );
  });
} catch (exception) {
  process.exit(1);
}

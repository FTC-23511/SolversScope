// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Update checks (signing, unpacking, going back): `npm run test:update`. Exits non-zero if any check fails. */

import { spawnSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import {
  chooseUpdate,
  installPackage,
  isBad,
  isIntact,
  isSafePath,
  markBad,
  markStarted,
  readManifest,
  sha256
} from "../../src/main/electron/update/updatePackage";

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) failed++;
  console.log((ok ? "ok    " : "FAIL  ") + name);
}
function throws(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch {
    return true;
  }
}

const keys = crypto.generateKeyPairSync("ed25519");
const KEY = keys.publicKey.export({ type: "spki", format: "der" }).toString("base64");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "solversscope-update-"));
let roots = 0;
const newRoot = () => path.join(temp, "root" + roots++);

function pack(version: string, base = 1, file = "bundles/main.js", key = keys.privateKey) {
  const content = Buffer.from("code of " + version);
  const data = zlib.gzipSync(content);
  const manifest = JSON.stringify({
    version,
    base,
    package: { name: "x.bin", size: data.length, sha256: sha256(data) },
    files: [{ path: file, size: content.length, sha256: sha256(content) }]
  });
  const signature = crypto.sign(null, Buffer.from(manifest), key).toString("base64");
  return { text: JSON.stringify({ manifest, signature }), data };
}
function install(root: string, version: string, base = 1) {
  const update = pack(version, base);
  installPackage(root, update.text, update.data, KEY);
}
const choose = (root: string, installed = "1.0.0", base = 1) => {
  const folder = chooseUpdate(root, installed, base, KEY);
  return folder === null ? null : path.basename(folder);
};
/** A process that has already ended: a start that never opened a window. */
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;
const setStarting = (root: string, version: string, pids: number[]) =>
  fs.writeFileSync(path.join(root, "state.json"), JSON.stringify({ starting: { version, pids } }));

// Signing
const good = pack("1.0.1");
check("a signed update is read", readManifest(good.text, KEY).version === "1.0.1");
check(
  "another key is refused",
  throws(() =>
    readManifest(pack("1.0.1", 1, "bundles/a.js", crypto.generateKeyPairSync("ed25519").privateKey).text, KEY)
  )
);
check(
  "a changed description is refused",
  throws(() => readManifest(good.text.replace("1.0.1", "1.0.9"), KEY))
);
check(
  "the app's own key refuses the test key",
  throws(() => readManifest(good.text))
);

// Unpacking
let root = newRoot();
const damaged = Buffer.from(good.data);
damaged[damaged.length - 1] ^= 1;
check(
  "a damaged download is refused",
  throws(() => installPackage(root, good.text, damaged, KEY))
);
check(
  "and a cut off one",
  throws(() => installPackage(root, good.text, good.data.subarray(0, 9), KEY))
);
check("nothing is left behind", !fs.existsSync(root) || fs.readdirSync(root).length === 0);
for (const bad of [
  "../x",
  "bundles/../../x",
  "/etc/x",
  "bundles\\x",
  "C:/x",
  "node_modules/x",
  "bundles/.x",
  "bundles",
  "bundles//x",
  "bundles/x.",
  "bundles/x:y"
]) {
  check("path refused: " + bad, !isSafePath(bad) && throws(() => readManifest(pack("1.0.1", 1, bad).text, KEY)));
}
check(
  "normal paths are fine",
  isSafePath("www/textures/apriltag-36h11/tag36_11_00030.png") && isSafePath("simRuntime/a/B.java")
);

// Choosing
check("no updates: the installer's code", choose(newRoot()) === null);
root = newRoot();
install(root, "1.0.1");
install(root, "1.0.10");
install(root, "1.0.9");
check("the newest is chosen, by number", choose(root) === "1.0.10");
check("one older version is kept", fs.existsSync(path.join(root, "1.0.9")) && !fs.existsSync(path.join(root, "1.0.1")));
fs.writeFileSync(path.join(root, "1.0.10/bundles/main.js"), "changed");
check("a changed file is noticed", !isIntact(path.join(root, "1.0.10"), 1, KEY));
check("and the older version runs instead", choose(root) === "1.0.9");
check("a newer installer wins", choose(root, "2.0.0") === null && !fs.existsSync(path.join(root, "1.0.9")));
root = newRoot();
install(root, "1.0.1", 1);
check("an update for another installer isn't used", choose(root, "1.0.0", 2) === null);

// Going back
root = newRoot();
install(root, "1.0.1");
install(root, "1.0.2");
setStarting(root, "1.0.2", [deadPid()]);
check("one failed start is forgiven", choose(root) === "1.0.2");
setStarting(root, "1.0.2", [process.pid, process.ppid, process.pid]);
check("starts still going on aren't failures", choose(root) === "1.0.2");
setStarting(root, "1.0.2", [deadPid(), deadPid()]);
check("two failed starts: back to the last one", choose(root) === "1.0.1" && isBad(root, "1.0.2"));
install(root, "1.0.2");
check("the failed version isn't tried again", choose(root) === "1.0.1");
install(root, "1.0.3");
check("but a newer one is", choose(root) === "1.0.3");
markBad(root, "1.0.3");
check("a crash while loading also goes back", choose(root) === "1.0.1");

// The "was updated" message
root = newRoot();
check("no message on the first run", !markStarted(root, "1.0.0"));
install(root, "1.0.1");
choose(root);
check("a message after an update", markStarted(root, "1.0.1"));
check("only once", !markStarted(root, "1.0.1"));
check(
  "a start that worked isn't counted",
  !fs.readFileSync(path.join(root, "state.json"), "utf-8").includes("starting")
);
check("no message after going back", !markStarted(root, "1.0.0"));

fs.rmSync(temp, { recursive: true, force: true });
console.log(failed === 0 ? "\nAll update checks passed" : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

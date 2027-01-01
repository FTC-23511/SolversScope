// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Fills SolversScope/<os>-<arch>/ (not committed) with the libraries the Ask tab runs its model with: `npm run ask:engine`.
 * They are llama.cpp v1.0.0's core libraries, taken from two pinned npm packages (nothing in those packages is run), and
 * koffi, which lets JavaScript call them. Left out on purpose: llama-common and llama-addon, which contain model
 * downloaders for Hugging Face and Docker. llama.cpp's own Mac download isn't used because it needs ggml-rpc, which opens
 * sockets. Every library kept is searched for networking code, and the script stops if it finds any.
 * Windows also gets node.exe (nodejs.org, pinned): the sealed process the model runs in there is a plain Node, because
 * Windows can only seal a process as it starts. It can use the network like any Node; the seal is what stops it.
 * Updating: change the versions + hashes, then compare llama.h with the structs in src/main/ask/AskEngine.ts.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import zlib from "zlib";

const REGISTRY = "https://registry.npmjs.org/";
const TARGETS = {
  "mac-arm64": [
    [
      "@node-llama-cpp/mac-arm64-metal",
      "3.22.5",
      "pAhnPPUEfSaE/tJgnBBjiWiPdtIymZ4H/uc0+u73upUaUdDTNhHVG9q6kjU6KIqs8FwZkgGfl5FaICigxVxwtA=="
    ],
    [
      "@koromix/koffi-darwin-arm64",
      "3.5.1",
      "zG+PeEzi0EKVWmN8dQZE8SYNmtrj95si2Lg5jqV+lh7QQDd4xTIAazkyS2iRTGMGpXfFNlvzC6V8nqND5ucZSA=="
    ]
  ],
  "win-x64": [
    [
      "@node-llama-cpp/win-x64-vulkan",
      "3.22.5",
      "L2HSCt1NtdDMW0WlECTa6YPEeNq2PCKnnhRDjt4digDd/PPWdjTJPLp3/ysq+hIpEmBR+95AcdDGvzrfEfdgcg=="
    ],
    [
      "@koromix/koffi-win32-x64",
      "3.5.1",
      "bQum9wgEKRQKlMSRdbt2AMFO14SJLgOqKiJUdoQLwQXu1Qx9nbj8lAVezayDk68ZbSSI+CyXLQYp0PD2OI06yg=="
    ]
  ]
};
const NODE = {
  version: "24.24.0",
  sha256: "48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e"
};
const KEEP = /^((lib)?ggml.*|(lib)?llama\.[a-z]+\.v.*)\.(dll|dylib|so)$|^koffi\.node$/;
/** Names a library must have in it to use the network. */
const NETWORK = [
  "getaddrinfo",
  "WS2_32",
  "ws2_32",
  "WINHTTP",
  "winhttp",
  "WININET",
  "libcurl",
  "NSURLSession",
  "CFSocket",
  "_socket\0",
  "_connect\0"
];

/** The files in a .tgz: [name, contents]. */
function* untar(data) {
  for (let at = 0; at + 512 <= data.length && data[at] !== 0; ) {
    const text = (from, length) => data.toString("latin1", at + from, at + from + length).replace(/\0.*$/s, "");
    const size = parseInt(text(124, 12), 8);
    if (text(156, 1) === "0" || text(156, 1) === "") yield [text(0, 100), data.subarray(at + 512, at + 512 + size)];
    at += 512 + Math.ceil(size / 512) * 512;
  }
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../SolversScope");
await Promise.all(
  Object.entries(TARGETS).map(async ([target, packages]) => {
    const files = new Map();
    for (const [name, version, sha512] of packages) {
      const response = await fetch(REGISTRY + name + "/-/" + name.split("/")[1] + "-" + version + ".tgz");
      if (!response.ok) throw new Error(name + ": " + response.status);
      const archive = Buffer.from(await response.arrayBuffer());
      if (crypto.createHash("sha512").update(archive).digest("base64") !== sha512)
        throw new Error(name + ": wrong hash");
      for (const [file, contents] of untar(zlib.gunzipSync(archive))) {
        const base = path.posix.basename(file);
        if (!KEEP.test(base)) continue;
        // koffi (which only runs what we tell it to) has a socket helper of its own that we never call
        const found = base === "koffi.node" ? undefined : NETWORK.find((word) => contents.includes(word, 0, "latin1"));
        if (found !== undefined) throw new Error(name + ": " + base + " has networking code (" + found.trim() + ")");
        files.set(base, contents);
      }
    }
    const folder = path.join(root, target);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    files.forEach((contents, base) => fs.writeFileSync(path.join(folder, base), contents, { mode: 0o755 }));
    console.log("SolversScope/" + target + ": " + files.size + " files, no networking code");
    if (target !== "win-x64") return;
    const response = await fetch("https://nodejs.org/dist/v" + NODE.version + "/win-x64/node.exe");
    if (!response.ok) throw new Error("node.exe: " + response.status);
    const node = Buffer.from(await response.arrayBuffer());
    if (crypto.createHash("sha256").update(node).digest("hex") !== NODE.sha256) throw new Error("node.exe: wrong hash");
    fs.writeFileSync(path.join(folder, "node.exe"), node);
    // Without one here, Node looks for it in the folders above, which the seal doesn't let it read, and stops
    fs.writeFileSync(path.join(folder, "package.json"), '{ "type": "commonjs" }\n');
    console.log("SolversScope/" + target + ": node " + NODE.version + " for the sealed process");
  })
);

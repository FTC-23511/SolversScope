// electron-builder beforePack hook: refuse to build an installer that would be missing fields/robots.
// The official FIRST CAD lives only in lite/static/bundledAssets (gitignored), so a fresh clone can't ship it.
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const REQUIRED = [
  "Field2d_20262027FTCFieldV1",
  "Field3d_20262027FTCFieldV1",
  "Field3d_BioBuzzSim",
  "Robot_BioBuzzHiveRed",
  "Robot_BioBuzzHiveBlue",
  "Robot_BioBuzzCad",
  "www/textures/biobuzz-sign.webp",
  "www/ask/library.json"
];

/** Installed apps update their own code (src/main/electron/update/): the installer must be one that updates can trust. */
function checkUpdates(root) {
  const { changedParts } = require("./update/base.cjs");
  const changed = changedParts();
  if (changed.length > 0) {
    throw new Error(
      "Parts that updates can't carry have changed: " +
        changed.join(", ") +
        ". Run `npm run update:base`, then `npm run compile`, and build again."
    );
  }
  const { version } = require("../package.json");
  const { base } = require("../src/main/electron/update/base.json");
  const read = (name) => fs.readFileSync(path.join(root, "bundles", name), "utf-8");
  if (
    !read("main.js").includes(`CODE_VERSION = "${version}"`) ||
    !new RegExp(`\\bbase\\s*[=:]\\s*${base}\\b`).test(read("launcher.js"))
  ) {
    throw new Error("bundles/ is older than package.json or base.json. Run `npm run compile` and build again.");
  }
}

exports.default = async function (context) {
  const root = path.join(__dirname, "..");
  checkUpdates(root);
  // Nothing that ships may have a known vulnerability (needs internet)
  execSync("npm run check:security", { cwd: root, stdio: "inherit" });
  // The Ask tab's engine: only where its process can be sealed off (Apple chip Macs, Windows and 64-bit Linux PCs)
  const engine = {
    "darwin-3": ["mac-arm64/koffi.node"],
    "linux-1": ["linux-x64/koffi.node", "linux-x64/node"],
    "win32-1": [
      "win-x64/koffi.node",
      "win-x64/node.exe",
      // Microsoft's C++ runtime, which a new PC may not have (copied from Visual Studio's redist folder)
      "win-x64-runtime/msvcp140.dll",
      "win-x64-runtime/vcruntime140.dll",
      "win-x64-runtime/vcruntime140_1.dll"
    ]
  }[context.electronPlatformName + "-" + context.arch];
  // The Mac app carries Ask's model. The Windows installer can't (2 GB limit): it joins the pieces published beside it
  if (context.electronPlatformName === "darwin") {
    const model = path.join(root, "SolversScope", "SolversScope.gguf");
    if (!fs.existsSync(model) || fs.statSync(model).size !== 3006359072) {
      throw new Error("Installer would be missing the Ask model. Put SolversScope.gguf in SolversScope/ (see README).");
    }
  }
  // Ask's offline Wikipedia
  if (engine !== undefined && !fs.existsSync(path.join(root, "data", "data.db"))) {
    throw new Error("Installer would be missing data/data.db. Run `npm run ask:wikipedia` (see README).");
  }
  for (const file of engine ?? []) {
    if (!fs.existsSync(path.join(root, "SolversScope", file))) {
      throw new Error("Installer would be missing SolversScope/" + file + ". Run `npm run ask:engine` (see setup.md).");
    }
  }
  if (!fs.existsSync(path.join(root, "docs", "build", "index.html"))) {
    throw new Error("Installer would be missing the documentation. Run `npm run docs:build-embed` (after `npm install` in docs/).");
  }
  const missing = REQUIRED.filter((name) => {
    const p = name.includes("/") ? path.join(root, name) : path.join(root, "lite", "static", "bundledAssets", name);
    return !fs.existsSync(p) && !fs.existsSync(path.join(root, "bundledAssets", name));
  });
  if (missing.length > 0) {
    throw new Error(
      "Installer would be missing assets: " + missing.join(", ") +
        ". Copy them into lite/static/bundledAssets/ (from a machine that has them) and build again."
    );
  }
};

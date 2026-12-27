// electron-builder beforePack hook: refuse to build an installer that would be missing fields/robots.
// The official FIRST CAD lives only in lite/static/bundledAssets (gitignored), so a fresh clone can't ship it.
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

exports.default = async function (context) {
  const root = path.join(__dirname, "..");
  // The Ask tab's engine: only Macs get it, because only there can its process be sealed off (AskEngine.lockDown)
  const target = { "darwin-3": "mac-arm64" }[context.electronPlatformName + "-" + context.arch];
  if (target !== undefined && !fs.existsSync(path.join(root, "askEngine", target, "koffi.node"))) {
    throw new Error("Installer would be missing the Ask engine. Run `npm run ask:engine` and build again.");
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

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
  "www/textures/biobuzz-sign.webp"
];

const YT_DLP = { win32: "yt-dlp.exe", darwin: "yt-dlp_macos", linux: "yt-dlp_linux" };

exports.default = async function (context) {
  const root = path.join(__dirname, "..");
  const missing = REQUIRED.filter((name) => {
    const p = name.includes("/") ? path.join(root, name) : path.join(root, "lite", "static", "bundledAssets", name);
    return !fs.existsSync(p) && !fs.existsSync(path.join(root, "bundledAssets", name));
  });
  const ytDlp = YT_DLP[context && context.electronPlatformName];
  if (ytDlp && !fs.existsSync(path.join(root, "node_modules", "youtube-dl-exec", "bin", ytDlp))) {
    missing.push("node_modules/youtube-dl-exec/bin/" + ytDlp + " (video download; download it from the yt-dlp releases)");
  }
  if (missing.length > 0) {
    throw new Error(
      "Installer would be missing assets: " + missing.join(", ") +
        ". Copy them into lite/static/bundledAssets/ (from a machine that has them) and build again."
    );
  }
};

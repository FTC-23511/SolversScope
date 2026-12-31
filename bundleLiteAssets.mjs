import fs from "fs";
import path from "path";

// Constants
const isDS = process.env.SOLVERSSCOPE_DISTRIBUTION === "LITEDS";
const bundledAssetsPath = "bundledAssets";
const liteAssetsPath = path.join("lite", "static", "bundledAssets");

// Nothing is downloaded: Lite only gets the bundled assets. Anything already in the Lite assets folder
// (for example field models added by hand) is left alone.
if (!isDS) {
  fs.mkdirSync(liteAssetsPath, { recursive: true });
  fs.cpSync(bundledAssetsPath, liteAssetsPath, { recursive: true });
}
console.log("Lite assets are ready.");

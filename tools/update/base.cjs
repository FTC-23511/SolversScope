// An update carries only bundles/, www/ and simRuntime/. Everything else it runs with comes from the user's installer:
// Electron, node_modules, models, Ask's sealed process and engine. src/main/electron/update/base.json numbers those parts.
// `npm run update:base` raises the number when they have changed. Installers with an older number don't take newer updates;
// their users are told to download the new installer.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "../..");
const FILE = path.join(ROOT, "src/main/electron/update/base.json");
const ASSETS = ["bundledAssets", "lite/static/bundledAssets", "SolversScope", "data"];
// Ask's model isn't on every computer that builds, so it counts by the hash the app expects
const MODEL = "src/shared/ask.ts";

const hash = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);

/** Names and sizes: reading gigabytes of models each time would be slow. */
function listing(folder) {
  const full = path.join(ROOT, folder);
  if (!fs.existsSync(full)) return "none";
  const files = fs
    .readdirSync(full, { recursive: true, withFileTypes: true })
    .filter((x) => x.isFile() && !x.name.startsWith("."))
    .map((x) => path.join(x.parentPath, x.name))
    // The app's own copy of a bundle, made when Ask runs from source
    .filter((x) => path.basename(x) !== "solversscopeProcess.js" && !/\.(part|gguf)$/.test(x))
    .map((x) => path.relative(full, x).split(path.sep).join("/") + " " + fs.statSync(x).size);
  return hash(files.sort().join("\n"));
}

function currentParts() {
  const { dependencies } = require(path.join(ROOT, "package.json"));
  const version = (name) => require(path.join(ROOT, "node_modules", name, "package.json")).version;
  const parts = { electron: version("electron") };
  parts.node_modules = hash(
    Object.keys(dependencies)
      .sort()
      .map((name) => name + " " + version(name))
      .join("\n")
  );
  for (const name of ["launcher.js", "solversscopeProcess.js", "solversscopeSeal.js"]) {
    // Without the base number itself, which is compiled into the launcher
    const code = fs.readFileSync(path.join(ROOT, "bundles", name), "utf-8");
    parts[name] = hash(code.replace(/\bbase\s*[=:]\s*\d+/g, "base"));
  }
  parts.model = /sha256: "(\w{16})/.exec(fs.readFileSync(path.join(ROOT, MODEL), "utf-8"))[1];
  for (const folder of ASSETS) parts[folder] = listing(folder);
  return parts;
}

/** The parts that differ from the ones base.json was made with. */
function changedParts() {
  const { contents } = JSON.parse(fs.readFileSync(FILE, "utf-8"));
  const current = currentParts();
  return Object.keys({ ...contents, ...current }).filter((name) => contents[name] !== current[name]);
}

module.exports = { changedParts };

if (require.main === module) {
  const changed = changedParts();
  const saved = JSON.parse(fs.readFileSync(FILE, "utf-8"));
  if (changed.length === 0) {
    console.log(`Nothing changed: still base ${saved.base}.`);
  } else {
    const first = Object.keys(saved.contents).length === 0;
    const base = first ? saved.base : saved.base + 1;
    fs.writeFileSync(FILE, JSON.stringify({ base, contents: currentParts() }, null, 2) + "\n");
    console.log(
      `Base ${base} (changed: ${changed.join(", ")}). Run npm run compile, then build and publish new installers.`
    );
  }
}

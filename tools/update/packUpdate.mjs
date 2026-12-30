// Makes the signed update of the version in package.json: `npm run update:pack` (compiles first). Writes
// dist/update/SolversScope-Update.json and SolversScope-Update-<version>.bin; `npm run update:publish` sends them out.
import crypto from "crypto";
import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import zlib from "zlib";

const require = createRequire(import.meta.url);
const { changedParts } = require("./base.cjs");
const root = path.join(import.meta.dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file));
// Another version or folder only for tests
const version = process.env.UPDATE_VERSION ?? JSON.parse(read("package.json")).version;
const out = process.env.UPDATE_OUT ?? path.join(root, "dist/update");
const keyFile = path.join(os.homedir(), ".config/solversscope/update-key.pem");

const changed = changedParts();
if (changed.length > 0) {
  console.error(
    `This version needs new installers, because an update can't carry: ${changed.join(", ")}.\n` +
      "Run npm run update:base and npm run compile, build and publish the installers, then pack the update again."
  );
  process.exit(1);
}
if (!fs.existsSync(path.join(root, "www/textures/biobuzz-sign.webp"))) {
  console.error(
    "www/textures/biobuzz-sign.webp is missing (not in git): pack on the computer that builds the installers."
  );
  process.exit(1);
}
if (!fs.existsSync(keyFile)) {
  console.error("The signing key is missing: " + keyFile);
  process.exit(1);
}

const names = ["bundles", "www", "simRuntime"]
  .flatMap((folder) =>
    fs
      .readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })
      .filter((x) => x.isFile())
      .map((x) => path.relative(root, path.join(x.parentPath, x.name)).split(path.sep).join("/"))
  )
  .filter((name) => !name.split("/").some((part) => part.startsWith(".")))
  // Tests, and what always comes from the installer
  .filter((name) => !/^bundles\/(test-|fit-log|launcher\.js|solversscopeProcess\.js|solversscopeSeal\.js)/.test(name))
  .sort();

const contents = names.map((name) => {
  const data = read(name);
  if (name !== "bundles/main.js" || process.env.UPDATE_VERSION === undefined) return data;
  return Buffer.from(data.toString("utf-8").replace(/CODE_VERSION = "[^"]*"/, `CODE_VERSION = "${version}"`));
});
if (!contents[names.indexOf("bundles/main.js")].includes(`CODE_VERSION = "${version}"`)) {
  throw new Error("bundles/main.js isn't version " + version + ": run npm run compile");
}

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const data = zlib.gzipSync(Buffer.concat(contents), { level: 9 });
const manifest = JSON.stringify({
  version,
  base: JSON.parse(read("src/main/electron/update/base.json")).base,
  package: { name: `SolversScope-Update-${version}.bin`, size: data.length, sha256: sha256(data) },
  files: names.map((name, i) => ({ path: name, size: contents[i].length, sha256: sha256(contents[i]) }))
});
const signature = crypto.sign(null, Buffer.from(manifest, "utf-8"), fs.readFileSync(keyFile)).toString("base64");

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, `SolversScope-Update-${version}.bin`), data);
fs.writeFileSync(path.join(out, "SolversScope-Update.json"), JSON.stringify({ manifest, signature }));
console.log(`Update ${version}: ${names.length} files, ${(data.length / 1e6).toFixed(1)} MB, in ${out}`);

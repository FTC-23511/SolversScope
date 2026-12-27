// Sends the packed update to every installed SolversScope: `npm run update:publish`. It goes on the "updates"
// pre-release, never "latest", so the README's releases/latest/download links keep pointing at the installers.
// Installed apps download it within the hour (or when next opened) and run it the time after that.
import fs from "fs";
import os from "os";
import path from "path";

const REPO = "FTC-23511/SolversScope";
const TAG = "updates";
const folder = path.join(import.meta.dirname, "../../dist/update");
const text = fs.readFileSync(path.join(folder, "SolversScope-Update.json"), "utf-8");
const manifest = JSON.parse(JSON.parse(text).manifest);
const token = fs.readFileSync(path.join(os.homedir(), ".config/solversscope/github-token"), "utf-8").trim();

async function github(url, options = {}) {
  const response = await fetch(url.startsWith("https:") ? url : `https://api.github.com/repos/${REPO}/${url}`, {
    ...options,
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", ...options.headers }
  });
  if (response.status === 404 && options.optional) return null;
  if (!response.ok) throw new Error(`GitHub answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return response.status === 204 ? null : response.json();
}

const publicUrl = `https://github.com/${REPO}/releases/download/${TAG}/`;
const live = await fetch(publicUrl + "SolversScope-Update.json", { cache: "no-store" });
if (live.ok) {
  const current = JSON.parse(JSON.parse(await live.text()).manifest).version;
  const number = (version) => version.split(".").reduce((sum, part) => sum * 1e4 + Number(part), 0);
  if (number(manifest.version) <= number(current)) {
    console.error(`Version ${current} is already out. Raise the version in package.json, then pack again.`);
    process.exit(1);
  }
}

const release =
  (await github("releases/tags/" + TAG, { optional: true })) ??
  (await github("releases", {
    method: "POST",
    body: JSON.stringify({
      tag_name: TAG,
      name: "Automatic updates",
      body: "Installed copies of SolversScope read these files by themselves. To install SolversScope, use the latest release instead.",
      prerelease: true,
      make_latest: "false"
    })
  }));

async function upload(name, data) {
  const old = release.assets.find((asset) => asset.name === name);
  if (old !== undefined) await github("releases/assets/" + old.id, { method: "DELETE" });
  await github(`https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: data
  });
}

// The description last: apps never see a version whose files aren't there yet
await upload(manifest.package.name, fs.readFileSync(path.join(folder, manifest.package.name)));
await upload("SolversScope-Update.json", text);

const check = await fetch(publicUrl + manifest.package.name);
if (!check.ok || (await check.arrayBuffer()).byteLength !== manifest.package.size) {
  throw new Error("The update was uploaded but can't be downloaded: look at the updates release on GitHub");
}
console.log(`Update ${manifest.version} is out.`);

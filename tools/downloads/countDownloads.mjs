// Counts SolversScope installer downloads from GitHub Releases (GitHub tracks each asset's download_count).
// Run on a developer machine, never from the app: SolversScope itself stays offline.
// Usage: npm run downloads [-- owner/repo]   (set GITHUB_TOKEN to avoid rate limits / read private repos)
import { execSync } from "node:child_process";

function defaultRepo() {
  try {
    const url = execSync("git remote get-url origin", { encoding: "utf8" }).trim();
    const m = url.match(/github\.com[:/]([^/]+\/[^/.]+)/);
    if (m) return m[1];
  } catch {}
  return null;
}

const repo = process.argv[2] ?? defaultRepo();
if (!repo) {
  console.error("Could not find the GitHub repo. Pass it as: npm run downloads -- owner/repo");
  process.exit(1);
}

const headers = { Accept: "application/vnd.github+json", "User-Agent": "solversscope-downloads" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

const releases = [];
for (let page = 1; ; page++) {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`, { headers });
  if (!res.ok) {
    console.error(`GitHub returned ${res.status} ${res.statusText} for ${repo}`);
    process.exit(1);
  }
  const batch = await res.json();
  releases.push(...batch);
  if (batch.length < 100) break;
}

// Only installers count; skip update manifests and checksums.
const isInstaller = (n) => /\.(dmg|exe|appimage|deb|rpm|zip|msi)$/i.test(n);
const platformOf = (n) => (/\.dmg$|mac/i.test(n) ? "Mac" : /\.exe$|\.msi$|win/i.test(n) ? "Windows" : "Linux");

let total = 0;
const byPlatform = {};
console.log(`Downloads for ${repo}\n`);
for (const r of releases) {
  const assets = r.assets.filter((a) => isInstaller(a.name));
  const sum = assets.reduce((s, a) => s + a.download_count, 0);
  total += sum;
  console.log(`${r.tag_name}${r.prerelease ? " (pre-release)" : ""}: ${sum}`);
  for (const a of assets) {
    console.log(`    ${a.name}: ${a.download_count}`);
    const p = platformOf(a.name);
    byPlatform[p] = (byPlatform[p] ?? 0) + a.download_count;
  }
}
console.log(`\nBy platform: ${Object.entries(byPlatform).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
console.log(`Total installer downloads: ${total}`);
if (releases.length === 0) console.log("(No releases published yet, so there is nothing to count.)");

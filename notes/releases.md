# Releases and automatic updates

```bash
# Build the installers. Build on a computer whose lite/static/bundledAssets/ is full: tools/checkShippedAssets.cjs
# (the beforePack hook) stops the build if a field, the HIVE models or the sign artwork is missing.
# The Mac build is signed ad hoc (build.mac.identity "-"): without it macOS kills the app at launch.
# On Apple Silicon the Windows installer needs Rosetta.
npx electron-builder build --mac dmg --arm64
npx electron-builder build --win nsis --x64

# Publish: GitHub Releases page of FTC-23511/SolversScope (public repo in the team org).
# The release asset swap can be done with the REST API and a token kept OUTSIDE the repo at ~/.config/solversscope/github-token (never commit it;
# there is no gh CLI on the dev Mac): delete the old asset, then POST the new file to uploads.github.com/repos/FTC-23511/SolversScope/releases/<id>/assets?name=<name>.
# Attach five files: SolversScope-Mac.dmg, SolversScope-Mac.002.dmgpart, SolversScope-Windows.exe, SolversScope-Windows-model.part1 and
# .part2 (how to make them: README, "Build the installers"). Upload to a draft first and run the "Installer check" action with its release id
# (tools/checkInstalledApp.mjs: every tab opens, Ask answers); publish only if it passes. With no version in the names, the README's
# releases/latest/download/<name> links keep working for every later release. Files over 100 MB can't be committed, so never put installers in git.

# Send a code update to every installed app (no new installer): raise "version" in package.json, then
npm run update:pack          # compiles, signs, writes dist/update/ (stops if the change needs new installers: npm run update:base)
npm run update:publish       # uploads to the "updates" pre-release. Reaches everyone, can't be undone: only when the user asks
npm run test:update          # signing, unpacking and going-back rules

# Count installer downloads (reads GitHub Releases' per-asset download_count; run on a dev machine, not in the app).
# It also prints the all-time totals saved in Supabase server 0 by supabase/downloads.sql (pg_cron fetches GitHub hourly
# and keeps each asset id's count, so replacing an installer, which resets GitHub's count, doesn't lose downloads).
npm run downloads            # or: npm run downloads -- owner/repo   (GITHUB_TOKEN optional)
```

- **Automatic updates** (`src/main/electron/update/`; mandatory, the user's choice: no setting and no question, only the "was updated" notice in `hub.ts`).
  `launcher.ts` is package.json's `main`: it runs `<userData>/updates/<version>/bundles/main.js` if that is newer than the installer, signed and intact, otherwise the
  installer's code (`npm start` skips it). `Updater.ts` checks GitHub's `updates` pre-release at launch and hourly and downloads for the next launch; `updatePackage.ts` has the format,
  Ed25519 check (every file is hashed at every launch) and going back (two starts without a window, or a crash while loading). Rules:
  - An update carries only `bundles/`, `www/`, `simRuntime/`. In main-process code use `INSTALLED_FILES` (ElectronConstants) for anything else, never `__dirname`: it breaks only in updated apps.
  - `APP_VERSION` is the running code's version; `app.getVersion()` is the installer's (the tabs file is named after it on purpose, so updates keep the tabs).
  - `base.json` numbers what updates can't carry (Electron, node_modules, models, launcher, Ask's process and engine). `update:base` raises it, the installer build and `update:pack` check it.
  - `solversscopeProcess.js` / `solversscopeSeal.js` always come from the installer, so an update can't weaken Ask's seal. Ask itself still contacts nothing.
  - The launcher can't be updated: keep it tiny. The private key is `~/.config/solversscope/update-key.pem`: never commit, print or replace it (the public half is built into every installer).
  - `updates` must stay a pre-release, or the README's `releases/latest` links break.
- **Overrides** in `package.json` and `docs/package.json` force safe versions of packages that only build the app or the docs, because
  electron-builder and Docusaurus still ask for vulnerable ones. `tar` 8 needs Node 22 or newer. When either tool updates, remove its
  overrides and run `npm audit`; keep only what is still needed. `html-minifier-terser` (docs) has no safe version yet.

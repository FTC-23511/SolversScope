# CLAUDE.md - SolversScope Developer Guide

Welcome to **SolversScope**, custom-developed for **FTC Team 23511 Seattle Solvers**. SolversScope is a high-performance robot diagnostics, log review/analysis, and 3D/2D field data visualization application built on Electron, TypeScript, and Three.js.

---

## 🚀 Common Commands

### Development
```bash
# Ensure Node.js is in PATH (if using NVM on macOS):
export PATH="/System/Volumes/Data/Users/brandon/.nvm/versions/node/v26.13.1/bin:$PATH"

# Install dependencies
npm install

# Compile TypeScript code (using Rolldown)
npm run compile

# Launch SolversScope in development mode
npm start
```

### Packaging & Distribution
```bash
# Build the installers. Build on a computer whose lite/static/bundledAssets/ is full: tools/checkShippedAssets.cjs
# (the beforePack hook) stops the build if a field, the HIVE models or the sign artwork is missing.
# The Mac build is signed ad hoc (build.mac.identity "-"): without it macOS kills the app at launch.
# On Apple Silicon the Windows installer needs Rosetta.
npx electron-builder build --mac dmg --arm64
npx electron-builder build --win nsis --x64
npx electron-builder build --linux AppImage deb --x64   # on Linux (WSL works)
# Linux needs: the same Electron as the other systems (updates are made for the version in base.json, don't pin another), icons named
# "<size>x<size>.png", and toolsets.appimage 1.x (the default runtime needs libfuse2, which new Ubuntus don't have).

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

---

## 📁 Repository Structure & Key Architecture

- **`src/main/electron/main.ts`**: Electron main process entry point, window management (`SolversScope`), native menus, and file dialogs.
- **`src/main/electron/update/`**: automatic code updates (`launcher.ts` is the installed app's entry point), see **Automatic updates** below.
- **`src/main/electron/assetLoader.ts`**: Assets loading manager (loads 3D fields, robot CAD models, joysticks from bundled assets and user asset folders).
- **`src/hub/hub.ts`**: Hub UI controller for tabs, sidebar, timeline playback, and state tracking.
- **`src/shared/renderers/Field3dRendererImpl.ts`**: Three.js 3D Field visualizer with PBR materials, soft shadow maps, orbit camera controls, and robot/game piece managers.
- **`src/shared/renderers/Field2dRenderer.ts`**: Canvas-based 2D Field visualizer with zoom/pan, pose tracking, heatmaps, and swerve module velocity vectors.
- **`src/shared/physics/PhysicsEngine.ts`**: 6-DoF rigid body mechanics engine with RK4 integration, aerodynamic drag, Magnus spin force, and non-linear impulse bouncing.
- **`src/shared/physics/TeleopController.ts`**: WASD translation and QE turning teleop driver controller for real-time code testing. (Not used by the app; the Drive Competition tab has its own input handling.)
- **`src/shared/physics/ShotLaunch.ts` / `ShotErrorModel.ts` / `ShotLab.ts`**: shooter launch state + spin modes, the 13-source shot error model with Monte Carlo + error budget, and the Shot Lab runner/log writer (`/SolversSim/ShotLab`).
- **`src/shared/physics/DriveSim.ts` / `DriveShooting.ts`**: drivetrain physics (mecanum/swerve/tank wheel limits, traction, BRAKE-mode stops (`brakeDecel`, used whenever slowing down except while another robot shoves it: `DriveState.pushed`), battery sag + drain, walls, HIVE-leg collisions) and shooting on the move. The footprint is the team CAD's frame (`RobotConstants.DRIVETRAIN`, from the robot repo's `RobotGeometry`: 17.27 x 14.66 in, its middle `frameOffset` ahead of the pose point = axle midpoint); always use `robotCorners` / `backToPose` / `footprintRadius`, never `length / 2` around the pose. Drive Competition's 3D display records and drives the timeline like a live robot (`window.selection.setLiveConnected`), see **Drive Competition = the auto sim's field** below.
- **`src/shared/physics/ShotCalibration.ts`**: fits restitution (drop test) and drag coefficient (measured shots) for the Shot Lab "Calibrate game piece" section; fits are stored per piece in `ShotLabConfig.calibration`.
- **`src/shared/physics/RobotConstants.ts`**: the one file for numbers measured on the real robot and pieces (drivetrain, battery, shooter, flywheel, mechanisms, piece mass/drag/bounce, loose-ball contact, shot error), each group with a `source` ("estimate" until measured). `DEFAULT_DRIVETRAIN`, `DEFAULT_SHOOTER`, Shot Lab's default shooter, `TYPICAL_ERROR_MODEL`, `BIOBUZZ.pieces`, `TeleopWorld` piece grams and `PiecePhysics` contact numbers all read it: never hard-code a measurable number elsewhere. Pure data (type-only imports) so anything can import it. Saved tab configs keep their old numbers.
- **`src/shared/physics/mechanism/`**: motor fitting and mechanism models (portions Copyright Horizon FTC 36596, BSD-3: keep the notice in each file and `licenses/Horizon (FTC 36596).txt`, the license requires it): `LeastSquares`, `FirstOrderFit` (motor free speed / time constant / friction from a log, with warnings, including one for negative friction), `GapReport` (sim-vs-real markdown), `MechanismPlants` (`Mechanism1DofPlant`, `PositionalServoPlant`), `HubVelocityLoop` (REV hub PIDF). `FlywheelModel.ts` combines them with `FLYWHEEL` constants (spin-up, shot recovery). `npm run fit -- <log.rlog|csv> --power <key> --velocity <key> [--volts <key>] --compare flywheel|drive|turret` (`tools/fit/fitLog.ts`) writes `<log>.fit.md`.
- **CELL mouths** (`GamePresets.cellMouth`): a BIOBUZZ CELL is scored only through its tilted mouth (geometry from the robot repo's Constants: pivot 43.95 in, 30° tilt). `PhysicsEngine` counts a hit when the piece crosses the mouth plane inward inside its rectangle; `ShotLab.placeRobotForCell` keeps the robot on the mouth side.
- **Auto Check tab** (`src/shared/physics/AutoShotCheck.ts`, `src/hub/autoShotExtract.ts`, `AutoCheckController`/`AutoCheckRenderer`): when a robot-sim log opens, it pulls each launch out of the log (`RealOutputs/Sim/Launch/count` + `Field/Pollen` tracks) and re-flies it in SolversScope physics three ways: no spin, with Magnus spin, and Monte Carlo with every Shot Lab error source turned on. Results go to `/SolversSim/AutoCheck/*` and the Telemetry .md report.
- **Sim/telemetry tabs**: `src/hub/controllers/{ShotLab,DriveSim,Telemetry}Controller.ts` + `src/shared/renderers/{ShotLab,DriveSim,Telemetry}Renderer.ts`; shared settings panel in `src/hub/controllers/SimForm.ts`; Monte Carlo runs off the UI thread in `src/hub/shotLabWorker.ts`.
- **`src/shared/physics/GamePresets.ts`**: season presets. `BIOBUZZ` (2026-27) holds HIVE CELLs, FLOWERS, zones, frame legs and pieces from Competition Manual TU10. Sim frame: center origin, +X toward the blue wall, +Y away from the audience. Logged positions are converted to FTC's traditional frame (`simToLogTranslation`) so they line up on the official `Field2d/Field3d_20262027FTCFieldV1` assets. Those come from FIRST's field CAD and are not committed: they live in `lite/static/bundledAssets/` (gitignored, with `Field3d_BioBuzzSim` and `Robot_BioBuzzHive*`), which `package.json` build.files ships in installers (build on a machine where it is filled) and which `assetLoader.ts` also reads (`DOWNLOADED_LITE_ASSETS`).
- **`www/solvers-theme.css`**: the SolversScope theme layer (color tokens for light/dark, loaded after the upstream CSS). Change the accent here to re-brand; canvas/WebGL renderers read the same tokens via `src/shared/themeColors.ts`.
- **`icons/`**: Application icons and branding assets for FTC Team 23511 Seattle Solvers.

---

## ⚙️ Key Conventions & Coding Standards

1. **Standalone & Offline Privacy**:
   - SolversScope runs in standalone offline mode. Third-party telemetry and external tracking calls are disabled. All robot data (NT4, Phoenix, RLOG, FTC Dashboard) runs locally.
     CTRE's `.hoot` converters (owlet) come only from the build (`npm run download-owlet`); the app copies them (`owletStorage.ts`) and never checks for newer ones: don't add that back.
   - User count: an installed (packaged) app sends one message on its first launch (`src/main/electron/installCount.ts`): a random id, mac/windows/linux and the version, to `dl_register_install` on server 0 (`supabase/downloads.sql`). Marked done in `<userData>/install.json`; retried next launch if offline; `npm start` never sends. That is the "users" number `npm run downloads` prints. Nothing more may be added to it (it is in PRIVACY.md).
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
   - The one exception is Drive Competition multiplayer (`src/hub/multiplayer/`): Supabase Realtime, only ever the team's two projects in the team account (`SUPABASE_SERVERS` in `src/shared/supabaseServers.ts`, publishable keys: `hottufjhotvydzzfhqdg` = server 0, which also carries the online count + lobby list, and `zaspwoqqecwajlgisqgb` = server 1). Each project has its own message limit, so each new field goes on the reachable server with the fewest fields (`pickServer`, `srv` in the lobby ad); a server whose lobby can't be opened is skipped for 5 min (`markServerBad`, e.g. a paused free project). Add a project to `SUPABASE_SERVERS` for more room (free plan: 2 projects per account; don't use extra accounts). There is no URL/key setting (old saved overrides are deleted on start); don't add one. Multiplayer only needs Realtime public access on (no tables). The leaderboard is the one database use: server 0 has the tables + functions in `supabase/leaderboard.sql` (run it in that project's SQL editor; RLS on with no policies, the app only calls the `lb_*` SECURITY DEFINER functions). The user/download counter (`supabase/downloads.sql`, same project) is the other: the app calls only `dl_register_install` (once per computer, see the user count note above), the database fetches GitHub's raw download counts itself, and `npm run downloads` reads `dl_totals()`. Never send log data over it.
   - **Leaderboard tab** (`TabType.Leaderboard`, Alt+R, `LeaderboardController` builds everything in `renderer19`; renderer is a no-op): account = username only, tied to this computer by a random id + secret in localStorage (`src/hub/leaderboard/Leaderboard.ts`; no name = "Unknown user"; names unique by exact match on the server). `MultiplayerSession.watchMatchEnd` reports a match only if your robot was on the field in pregame and the match reached "post"; `computeMatchResult` (`src/shared/physics/MatchStats.ts`) gives outcome + points contributed (own park + HIVE points by hit share + even GARDEN share). Solo and multiplayer boards are separate: `MatchResult.mode` is "multi" if another person was on the field during the match, else "solo"; the server keeps one `lb_stats` row per player per mode and `lb_top` / `lb_me` take `p_mode` (the tab's Solo / Multiplayer toggle). Results queue in localStorage and upload via `lb_submit` (dedupe key, value checks, 45/hour cap). Add a stat in both `STATS` (Leaderboard.ts) and `lb_stat_value` / `lb_me` (SQL).

2. **TypeScript & Bundling**:
   - Code is written in modern TypeScript (`strict` mode).
   - Bundled using **Rolldown** (`npm run compile`).

3. **File Licensing**:
   - Standard Littleton Robotics & FTC Team 23511 Seattle Solvers header notice applies to source files.

---

## 🤖 Running the team's robot code (BioBuzz-2026 repo sim)

The robot repo's sim runs the real OpModes on a simulated field and writes RLOGs that SolversScope opens:

```bash
# In the BioBuzz-2026 repo (v1.5 branch): runs the real AutoMax / AutoMaxBlue for the 30 s AUTO period
./gradlew.bat :TeamCode:simAuto -Pauto=AutoMax       # or -Pauto=AutoMaxBlue
```

With SolversScope open, the log opens in it automatically (the runner writes `%TEMP%/solversscope-log-path.txt`, which
SolversScope watches). Per-computer setup:
- The team robot CAD (`Robot_BioBuzzCad`, "BioBuzz CAD") is bundled in `bundledAssets/` (committed) and required by the build check. `www/layouts/biobuzz-sim.json` names it. Users can still pick another robot with File → Import Robot CAD…; if it is missing, a sim log asks once per session for a robot CAD (see **Robot CAD** below).
- The tipping-HIVE field (`Field3d_BioBuzzSim`, `Robot_BioBuzzHiveRed/Blue`) comes from the robot repo's
  `sim/solversscope/make_field_model.py` and lives only in `%APPDATA%/SolversScope/userAssets` (FIRST CAD: never commit it).
- No layout import needed: when a BioBuzz sim log opens and the field tabs are empty, `src/hub/simLayout.ts` adds
  the team's sim tabs (`www/layouts/biobuzz-sim.json`, a copy of the robot repo's `sim/solversscope/layout.json`;
  re-copy it when that file changes) and plays the run from the auto's START.

---

## 🎨 Seattle Solvers branding & telemetry reports

- **Look:** `www/solvers-theme.css` uses seattlesolvers.com's design tokens (gold `#f2ce00` on `#0b0a06` / cream `#fcf9de`,
  square corners) and its fonts, bundled in `www/fonts/` (Orbitron, Inter, Azeret Mono; SIL OFL). Logo:
  `www/symbols/solvers-logo.svg`. The 2D sim canvases use the same palette (alliance red/blue kept).
- **Telemetry reports:** Telemetry tab → ● Record (marks a window) → ⬇ Download .md. Built by `src/hub/telemetryReport.ts`,
  saved through the `export-telemetry-report` main-process message.
- **Plain mode:** View → Plain Mode (`plainMode` pref) hides the SolversScope tabs from New Tab, closes
  open ones, and skips the Auto Check tab on sim logs (`SOLVERS_TAB_TYPES` in `TabType.ts`, `removeSolversTabs` in `simLayout.ts`).
- **Random match:** the robot-code sim is a perfect robot, so Auto Check also flies each logged shot once with a fresh
  draw of the error model (`simulateRandomMatch`) and writes the misses to `/SolversSim/AutoCheck/Match/*`
  (POLLEN positions + 4 red trail slots); `simLayout.addMatchMissesSource` adds them to the sim 3D view. "🎲 New
  random match" rerolls. Don't draw misses as red balls: BioBuzz has red NECTAR.
- **Real misses vs the random match:** the robot repo's `simAuto` / green-arrow runs now give every launch a seeded shooter
  error (`BioBuzzSim.useShotError`, logged as `Sim/Launch/shotError`), so a miss is a real ball that never loads the CELL and the
  HIVE tips only on what is physically in it (186 g rule, `BioBuzzField`). When a log has that flag Auto Check reports the log's own
  hits/misses and draws no random match. Older (perfect-robot) logs still get the random match; `src/hub/missMask.ts` then hides
  the real ball of each missed shot (`Field/PollenById`, one slot per ball id) so the CELL doesn't also show it.
  A perfect-shooter log with no `Field/PollenById` can't have a ball hidden, so then the random match draws nothing in the 3D view
  (`canHideMissedBalls`): never draw a miss next to the log's own ball (that shows duplicate POLLEN). The robot repo's `RunAutos` now turns
  the shooter error on by default (`BioBuzzSim.useShotError`, `-Dsim.shot=...`, `-Dsim.shotSeed=<n>`), and its idle intake frame bumps loose balls.
- **Field detail (sign + AprilTags):** `field3d/FtcFieldDetail.ts` (main thread, after the worker loads the field). In every render
  mode it puts the BIOBUZZ plate artwork (`www/textures/biobuzz-sign.webp`, not committed; a drawn plate is the fallback) on the HIVE
  frame's two "Panel Sticker" plates and the real BIOBUZZ AprilTags on the four white "Goal April Tag" plates under the HIVEs
  (36h11, four 3.25 in tags per plate with the FTC SDK's cluster IDs and spacing: RED SCORING 30-33, RED AUDIENCE 34-37, BLUE
  AUDIENCE 38-41, BLUE SCORING 42-45; textures come from `www/textures/apriltag-36h11/`). The sim's HIVE bars are separate robot models
  (`Robot_BioBuzzHive*`), so `loadRobot.ts` also passes tag plates through and `RobotManager` calls `applyAprilTagPlate` on them. In cinematic mode only it also puts a
  puzzle-tile texture with thick seams on the floor ("carpet" meshes; seams on 24 in multiples). `OptimizeGeometries.ts` keeps the
  plates as separate "sign" / "aprilTag_<first id>" meshes. Tag plates have the tags only on the face toward the tiles: `mapAprilTagPlate` splits the plate into two draw groups (`groupFacesByFront`), tags on the lower face and plain white on the upper face and rim. GLTFLoader renames nodes ("am-5883: Panel Sticker" becomes
  "am-5883_Panel_Sticker"), so match plates on the original name with `getMeshLabel` (`userData.name`), never on `mesh.name`.
  The sign art is drawn in code as a fallback: replace `makeSignCanvas` with the official artwork when it is available.
- **HIVEs before a sim log opens:** the sim 3D tabs' own field (`TIPPING_FIELD_ID`, "BioBuzz Sim Field") has no HIVE bars (the log tips them), so with no
  sim log open it was an empty field. `syncFieldToLog` (simLayout.ts; called from hub `restoreState`, `set-assets` and when the log is cleared) keeps those
  tabs on the normal FTC field (bars built in) until a sim log is open and the sim field is installed, then on the sim field. The sim field and the
  `Robot_BioBuzzHive*` models must be in SolversScope's own userAssets folder.
- **FLOWER pickup animation:** `src/hub/flowerAnim.ts` (run from `simLayout.maybeApplySimLayout`, not in plain mode). The robot sim moves a POLLEN from a FLOWER
  into the robot in one tick (`<id> SCORED->HELD pollinator-wedge`) and the balls above drop one slot in that same tick. This replays it as
  motion in a copy of `Field/Pollen` (`/SolversSim/Anim/FlowerPollen`, which the 3D views draw; `defaultPollenKey()` / `usePollenSource` keep
  them pointed at it): the ball taken starts rolling the moment the wedge touches it (the sim's pickup time, not earlier), out of the FLOWER's
  bottom along the floor and up into the robot over 0.15 s, ending where `Field/HeldPollen` draws it, and the balls above glide down a slot.
  `/SolversSim/Anim/FlowerHeld` is the hold with that spot left out until the ball arrives (so it isn't drawn twice). While a roll or glide is in progress the copy is sampled every 5 ms (the log has 20 ms samples), and the roll is one curve that speeds up the whole way like a ball rolling downhill (`rollEase`), about 0.4 s long (it may overlap the next pickup's; the hold spots wait for each arrival, and a roll is cut short only if the robot launches first). `Field/Pollen` has no ball ids, so balls are found by position (FLOWER columns from the first
  frame; the taken ball is the lowest in the column the wedge faces). It only draws; the log's data is untouched.
- **Live score:** `src/hub/liveScore.ts` computes the AUTO score at the playhead for a robot-code sim log (HIVE TIP 20 from the
  `Sim/Hive/{red,blue}Tips` counters, LEAVE 3 / PARK 5 from the robot pose against the wall and the alliance LOADING ZONE; Table 10-2).
  `Field3dController.getCommand` adds `liveScore` to the command and `Field3dRenderer.updateScoreHud` draws the FTC-style scoreboard
  (`div.field-3d-score` in `renderers.css`). Works per run under a merge prefix, so Multi Field panes each show their own.
- **Drive Competition = the auto sim's field:** `DriveSimController` owns a hidden normal `Field3dController` whose sources come from the
  3D Field tab of `www/layouts/biobuzz-sim.json` (`loadLayoutTab` / `applyFieldState`), with `RealOutputs/Field/*` remapped to
  `/SolversSim/Drive/Field/*` (Pose keeps `/SolversSim/Drive/Pose`). So the field (`TIPPING_FIELD_ID` when installed), robot CAD,
  HIVE models and graphics level are the auto sim's own; `DriveSimRenderer` hosts a normal `Field3dRenderer` (from the `renderer3`
  template) plus a DOM HUD. Displaying 3D auto-starts recording + the live clock (deferred with `setTimeout`, stopped by a watchdog
  when the tab stops asking for frames, and skipped when a robot already owns the live connection). The moving parts are
  `src/shared/physics/TeleopWorld.ts`, a port of the robot repo's `BioBuzzField`/`BioBuzzSim` numbers (HIVE bar torque model, FLOWER
  stacks, GARDEN POLLEN, 3 NECTAR per up CELL, intake mouth + pollinator wedge geometry, held queue). `npm run test:sim` checks the same
  tuning the Java test does (8 POLLEN tip a HIVE, 7 don't, 3 NECTAR + 3 POLLEN do). A hit shot glides in from the mouth and becomes a piece in the CELL that weighs the
  bar; when the bar tips, pieces in the CELL that swings down roll out of its mouth (`rollPieces`), fall (`updateLoose`) and rest on the
  floor. All loose pieces run through `src/shared/physics/PiecePhysics.ts`, which copies the robot sim's `GamePiecePhysicsConfig` numbers (gravity,
  floor/wall/obstacle restitution 0.55, ball-ball 0.68 with friction 0.6, robot 0.3, rolling decel 28 in/s^2, rest 2 in/s, 5 ms substeps, 3 contact
  iterations): the robot's CAD chassis + floor wedges push balls (wedges are not solid while the intake is on and has room), balls collide with
  each other, the walls, `BIOBUZZ.obstacles` and the HIVE solids (below). The HUD's controller light is `padIconSvg`/`padMessage` (DriveSimRenderer) fed by
  `DriveSimController.updatePadStatus`. `BIOBUZZ.obstacles` are the robot's solids (both frame bars, the four FLOWER feet), from the robot repo's `BioBuzzField.world()`. `Log.putPose3d` writes the HIVE poses. Controls: keyboard (WASD or up/down arrows to drive, left/right arrows to turn, Space shoot, Shift or X intake) or the gamepad
  (RB shoot, X intake, LB precise clear, Y fast clear, always full speed). No reverse/eject: POLLEN never leave a robot except
  by being shot (the `reverse` input flag stays in the protocol and is ignored). Not ported:
  flywheel spin-up, turret park/goal lock, the operator gamepad, FLOWER roll animation, loose-piece bumping. `Intake.ts` is the old
  2D intake (tests only).
- **Auto Check tuning:** each shot also gets where it crosses the CELL mouth (with spin) and the exit speed that
  centers it (`centeringExitSpeed`), with its hit chance under match error ("Tune" column, "With tuned speeds" card).
- **3D backdrop:** `src/shared/renderers/field3d/SolversArena.ts`: a beach at an orange sunset around every 3D field (and so the
  Drive Competition): sunset sky dome (sun toward -Y in the arena frame, clouds, far islands), moving ocean with the sun's glitter path, a sand
  island with a foam line and the palms' long shadows, and ~22 procedural palm trees. All procedural shaders/geometry (no image files),
  same look in every theme; each shader does its own filmic curve and haze (`fog: false`). The scene fog is a light warm haze.
- **Multisim tab (`TabType.MultiField`) / Compare Runs:** up to 3 3D fields side by side in one tab (`MultiFieldController` /
  `MultiFieldRenderer`; each pane wraps a normal `Field3dController` / `Field3dRenderer`, built from the
  `controller3` / `renderer3` templates). File → Compare Runs (Ctrl+Alt+O) or the tab's button loads up to 3 logs
  merged under `/Log0..2` (aligned at the auto start) and builds one pane per run (`src/hub/compareRuns.ts`).
  `sendAllPreferences` finds File/App menu items by label, so new menu items are safe.
  "Choose run…" / "Choose runs…" open an in-app run picker (`src/hub/runPicker.ts`, folder listing in
  `src/main/electron/runsFolder.ts`): checkboxes, up to 3, starts in the last opened log's folder or a
  `<home>/*/TeamCode/build/sim`. One run fills that field (`load-run-into-field` → `queueRunForField`); 2–3 make
  the tab show exactly those (`load-runs-into-tab` → `beginCompare(files, uuid)`). Both go through
  `deliverChosenRuns` in main.ts. Pose lists hide behind "Details".
- **User guide:** `www/guide/guide.md` (the one copy; plain language for new members), shown in the app by
  `www/guide/index.html` (Help → How to Use SolversScope, F1; `open-guide` message with a section id, e.g. the
  Multi Field "?" opens `#compare`). Update it when a feature's buttons or wording change. `HOW_TO_USE.md` points to it.
- **Camera POV tab:** `CameraPovController` (camera mount form in inches/degrees, presets, Sources panel wrapping a normal `Field3dController`,
  filled once from the first 3D Field tab) + `CameraPovRenderer` (a `Field3dRenderer`). The controller adds `povCamera` to the 3D command;
  `Field3dRendererImpl` then forces the fixed-camera branch and mounts the camera on `primaryRobotGroup` (robot frame, roll/pitch/yaw degrees,
  pitch positive looks down). `TabType.CameraPov` (Alt+B) is in `SOLVERS_TAB_TYPES`; templates `controller18` / `renderer18` in `hub.html`.
- **Keep it simple for new members:** prefer buttons that do the whole job (Choose run…, Compare Runs) over
  drag-and-drop, plain-language status text, and views that show results on open (Shot Lab runs once on open).
- **Theme:** black and gold by default. "Match System" (the old default) also shows dark; only Preferences → Light
  gives the light theme (`solversThemeSource` in `main.ts`).
- **Robot CAD:** when a sim log's robot is on a generic model (stock Drive Base/KitBot) or a missing one,
  `simLayout.ts` switches to an installed team CAD (BioBuzz CAD first). With none installed, it asks once per session
  (`src/main/electron/robotCad.ts`): the chosen .glb is copied into userAssets as a robot. "Don't ask again" is
  saved in the `skipRobotCadPrompt` pref.
- **Drive Competition multiplayer:** Play panel at the top of the Drive Competition form (Solo / Multiplayer toggle, online count, lobby
  roster, Robot & online). `src/shared/physics/MatchWorld.ts` runs a match (one 90 s driving period, no AUTO: `AUTO_SECONDS` = 0, players keep their sticks; up to
  4 robots, Table 10-2 scoring incl. CELL balls, GARDEN, G421 PIN foul) on one `TeleopWorld` (now multi-robot: `PieceHolder`,
  `updateBodies`, `toSnapshot`/`applySnapshot`); robot-robot contact is `RobotCollisions.ts`. Bots are driven by `BotBrain.ts`: a personality re-rolled each match, utility options (balls, FLOWERs, misses in the
  air, shooting spots, defense, park) picked by softmax with commitment + reaction hesitation, A* + Chaikin smoothing +
  pure pursuit with Ornstein-Uhlenbeck stick wobble, reach checks, stuck recovery. Network:
  `src/hub/multiplayer/Online.ts` (lazy supabase-js, presence channel `solversscope-online` = online count + lobby ads,
  lobby channels) and `MultiplayerSession.ts` (matchmaking: 4 players per lobby/field, a full lobby sends the next player to a new one ("Field N"); join order is "after everyone already here" so clock skew can't steal a seat; host = first joined; snapshots carry the host's join time `hj` so a second "host" after a dropped connection steps down; field number = lowest free when the lobby opens, in the lobby ad; 30 s wait then bots, host snapshots 5 Hz to everyone + shot events. Message budget: the Supabase limit counts sends AND deliveries, averaged over ~1 min, one limit for all lobbies (free plan measured: ~140/s fine, ~220/s gets "Too many messages per second"), so each player's inputs go only to the host on their own uplink channel (`solversscope-up-<lobby>-<player>`, `sendToHost` / `listenTo`), and only when needed: the player runs a "ghost" of its robot through the same `stepDrive` the host uses (sticks carried on at their sent rate `sr` for up to 0.3 s, `carrySticks`, same on the host) and sends when the robot is >1 in / 2° off it, a button changes, or 0.5 s passed. A full field is ~38 messages/s (was 78) at the same accuracy. All rates halve for 10 s after a "Too many messages" notice; `LobbyChannel` reopens a channel the server drops. Other robots are drawn through `PoseSmoother` (DriveSimController `drawState`): corrections fade over 0.15 s, normal motion isn't delayed. each client authoritative for its own robot's pose, host hand-off). Except: a client's own robot takes the host's pose outside a match and when a match starts or the lobby reopens (`applySnapshot`), and the host ignores a client pose sent with an old match start (`ms` in the input message) or outside a match, so every robot starts the next match on its start spot. Each player's id in a lobby is `getPlayerId()` (`Online.ts`): a random id per app window (sessionStorage), NOT the per-install `clientId` (that one is only the online-count presence key). Sharing one id made several windows on one computer collapse into one lobby member that shared one robot, so never use `clientId` as a lobby/player id. Each robot has its own `drivetrain`: a player's Drive Competition settings travel in their input messages (`encodeDrivetrain`; `decodeDrivetrain` clamps to the form's limits), bots use `RobotConstants`. Each also has a `model` (robot CAD asset name, `config.robotModel`, picked in the Play panel, also used solo): only the name travels, others draw it if installed, else the layout's team CAD. If the server can't be reached the session is
  local (you + bots). `DriveSimController` ticks the match from a `setInterval` while multiplayer (so it keeps running
  when the tab is hidden) and draws other robots as `/SolversSim/Drive/Robots/<k>/Pose` + alliance rings `/Rings/*`; the
  scoreboard gets a `MatchBoard` (`liveScore.ts`). Bump `PROTOCOL` in `Online.ts` when message formats change.
  Turrets: `DriveShooting.ts` `aimYawDeg` / `stepTurret` (calibration = Drive Competition → Turret, range/speed; 0 = fixed shooter),
  every robot's CAD parts written as `.../Components/0..3` Pose3d (turret, hood, intake, pollinator from
  `RobotModelParts.ts`, the robot repo's `MODEL_*` pivots) with Component sources after each robot. After a match
  nothing restarts until every player presses Play again (`again`, sent to the host); then `MatchWorld.backToLobby` (bots leave, field restocked, phase pregame) and the usual lobby wait runs again. `npm run test:mp` (`test/multiplayer/`, ~75 s, needs internet) runs 9 headless players against the team server: 4-player fields, a full field sends people to a new one, one host each, clock skew, plus messages/s per field (must stay under 45) and how closely each robot is seen; `MP_BAD_SERVER=1` pretends server 1 is down (every field must then open on server 0; only the "spread over both projects" check fails). Run it after changing `src/hub/multiplayer/`. Back-to-back runs can see the last run's lobbies for a few seconds. `npm run test:sim` plays a full 4-bot match (scores, tips, no stuck bots, no robot overlap).
- **Drive Sim = the team's own TeleOp code** (`TabType.RobotSim`, Alt+O; `TabType.DriveSim` is the Drive **Competition** tab, enum values are saved in
  layouts so never reorder them). The robot project is built with its own Gradle wrapper (init script only, no project files changed) and its OpModes
  run unchanged on the real FTC SDK in a desktop JVM; SolversScope is the world. There are no built-in controls or robot behaviors: never add any.
  - `simRuntime/` (Java, shipped as an extraResource): emulates the hubs at `LynxUsbDevice` and the I2C chips at register level; compiled against the
    project's SDK on first use. `src/main/robotSim/RobotSimHost.ts` (no Electron) builds, launches and clocks it, inside the utilityProcess
    `robotSimProcess.ts`; `src/main/electron/robotSim.ts` owns one per window plus the dialogs, `cadParts.ts` + `glbSplit.ts` split a .glb into moving parts (`npm run test:cad`).
  - `src/shared/physics/robotsim/`: `RobotSetup.ts` (hardware description, config XML, `setupProblems`), `RobotSim.ts` (0.25 ms physics),
    `MotorCatalog.ts`, `TeamRobot.ts` (the team robot, defaults), `messages.ts` (hub <-> process). Estimates are in `RobotConstants.EMULATOR`.
  - UI: `RobotSimController.ts` / `RobotSimRenderer.ts`, `robotHardware.ts` (Hardware page), `cadPartPicker.ts`, `simField.ts` (auto sim's 3D sources),
    `simLive.ts` (one driving tab owns the live clock). Logs to `/SolversSim/RobotSim`. Runs only with a gamepad connected; unplugging stops the OpMode.
  - Link = JSON lines on the JVM's stdin/stdout: in `s` (sensors), `pad`, `init`, `start`, `stop`; out `hello`, `ready`, `out` (motor/servo commands),
    `state`, `tel`, `log`, `fatal`. Closing stdin ends the JVM.
  - Conventions: inches/degrees/lb in the setup, SI in the engine. `flip` false = the shaft turning counter-clockwise (looking at it) moves the mechanism
    in its `MECHANISM_KINDS` positive direction. Servos: the part is at `atPos` when the pulse is `atUs`. CAD part = turn about `cad.pivot`, carried by `cad.on`.
  - Each motor/servo has its own specs: `DevicePort.model` = catalog id (`MotorCatalog.ts`), "custom" (numbers in `spec`) or "" (not chosen: it doesn't turn).
    Never guess a model from the configuration file, it only names the brand. Encoders, odometry pods and sensors have model + spec fields too.
  - Drive motors are 312 RPM 1:1 to match the measured 65.3 in/s (the robot repo's CAD notes say 6000 RPM at 12.2:1, which is far too fast);
    the flywheel's 6000 RPM matches its measured 2700 ticks/s. `test:sim` checks both.
  - The team robot's `launchDeg` 78 / `efficiency` 0.62 (`TeamRobot.ts`) are fitted to the robot code's measured SHOT_MAP; `test:sim` flies those 13 shots.
    Shots only score from in front of a CELL's mouth, so test there, not from the start spot.
  - Not simulated: webcam images, Limelight targets, radio delay.
  - Tests: `test/sim/robotSimTests.ts` (part of `npm run test:sim`) and `npm run test:robotsim -- <robot project> [OpMode]`, which runs real code with no app
    (env: `TEST_PADS` `[[s,{index:value}],...]`, `TEST_SECONDS`, `TEST_INIT`, `TEST_EVERY`, `TEST_SETUP` = saved setup .json, `SIM_CACHE`, `V=1`).
    Dev runs of the app share your real SolversScope folder: pass `--user-data-dir=<folder>` when testing so saved tabs aren't touched.
- **Ask tab** (`TabType.Ask`, Alt+A, `AskController` builds everything in `renderer21`): a general assistant (any topic, by the user's choice: don't narrow it to SolversScope) that also answers questions about the log and app; IBM's Granite 4.2 3B (6-bit) running locally. The user wants everything of Ask's that people can see (files, folders, the model) called SolversScope. Rules that must
  stay true: the model only ever gets text and gives text; its only abilities are the read-only lookups in `src/hub/ask/askTools.ts` (never add one that writes,
  opens files or reaches outside the app); answers are shown as plain text with links removed; no chat or log data leaves the computer.
  Chats are never saved: they live in memory and end with the window or the app (`endModel` in `src/main/electron/ask.ts`; `test:ask` checks that nothing in Ask stores them).
  - Filter (`src/hub/ask/askFilter.ts`): checks each question before the model gets it and each answer before it is shown; the rules in `prompt.ts` (Granite's chat format) cover what words can't.
    Homework is allowed (the user's choice). The word list (`askFilterWords.ts`) and test examples (`test/ask/filterExamples.ts`) are base64 on purpose:
    **never write an inappropriate word in the code, tests, output or chat.** After changing the rules, also ask the real model ordinary school questions: too strict a wording made it refuse history.
  - Model file: `ASK_MODEL` in `src/shared/ask.ts` (IBM's own GGUF, SHA-256), named `SolversScope.gguf`. Installers up to 1.3.1 had another
    model, which this code can't talk to: its hash is in `base.json` (`model`), so those apps are told to get the new installer. The old file is deleted (`removeOldModel`, `installer.nsh`). The user picks the file; `src/main/electron/ask.ts` copies it to
    `<userData>/SolversScope`, checks the hash, blanks the web addresses and chat template in its description (`cleanModel`) and owns the one model process (closed after 5 idle min).
    Releases carry the model: inside the Mac app (`SolversScope/`, gitignored, read from `Resources/SolversScope`), and for Windows as two pieces
    beside the installer that `tools/installer.nsh` joins into `<userData>/SolversScope`. GitHub and NSIS stop at 2 GB a file, so the DMG is segmented (README).
    **Ask contacts nothing, ever** (the user's rule): no download, no addresses, no update check. Don't add one back. `test:ask` fails if network code or an address appears in it.
    The model isn't fine-tuned either: that would need outside tools and downloads, which the user turned down.
  - `src/main/ask/solversscopeProcess.ts` (utilityProcess) + `AskEngine.ts`: calls llama.cpp's C API through koffi. Before the model is read, `lockDown` (macOS `sandbox_init`) refuses the
    whole process everything except: reading the engine, the model and macOS's own libraries, and the graphics chip. No network (localhost too), programs, other apps, clipboard, keychain,
    file writes or user files, and it can't be undone. **No lock, no model:** the engine refuses to run where it can't be locked. Never add an
    exception.
  - **Windows seal** (`src/main/ask/windowsSeal.ts`): a running process can't lock itself, so `solversscopeSeal.ts` (utilityProcess) starts the same `solversscopeProcess.js`
    in a shipped `node.exe` born inside an AppContainer with no capabilities (no network, no user files), with child processes refused and a one-process
    job with every UI limit (clipboard, desktop). It talks only through its stdin/stdout pipes. `lockDown` refuses unless the token says it is in such a
    container. `sealedModel.ts` grants the container read access to the engine folder and the model, and restarts on the processor alone if the graphics
    driver ends the process before any answer. `solversscopeSeal.ts` runs in Electron, which refuses `koffi.view` (plain Node allows it, so the sandbox test can't notice): only the **Installer check** action tests Ask in the installed app. `npm run test:ask-sandbox-windows -- <engine folder> <model.gguf>` tries the ways out; run it (GitHub
    Actions → **Windows checks**, or push to `windows-test`) after touching the seal, Electron's version, Node's version or the engine.
  - **Linux seal** (`src/main/ask/linuxSeal.ts`): `solversscopeSeal.ts` starts the shipped `node` (pinned, x64 only), and `solversscopeProcess.js` seals itself in two steps. `confine`
    (Landlock) leaves only the engine, the model and the system's libraries readable, then restarts in place (`process.execve`), because Landlock only covers the calling thread and what it
    starts; the restart also forbids io_uring, which would get around seccomp. `shutForGood` (seccomp, all threads) leaves a short list of system calls after the engine's libraries are loaded and
    before the model is read. Needs Linux 5.13+. The processor only: graphics drivers need too much of the system. Not hidden: whether a path exists. If a new Node or engine
    version hangs or stops, find the refused call (`SECCOMP_RET_LOG` in a scratch copy, then `dmesg`) and only allow it if it can't reach anything outside the process.
    Run `npm run test:ask-sandbox-linux -- <engine folder> <model.gguf>` (4 s) after touching the seal, Node's version or the engine.
  - macOS: `npm run test:ask-sandbox -- <engine folder> <model.gguf>` tries about 27 ways out, each also run unlocked to prove the attempt itself works. Run it after touching the lock,
    Electron or the engine. A locked process can't open its output file, so test scripts print once before creating the engine.
  - FTC library (`src/hub/ask/library.ts`, lookup `search_ftc`): `www/ask/library.json` (committed) is built by `npm run ask:library -- <ftcdocs clone> <FtcRobotController clone> <gamemanual0/gm0 clone> <frc-docs clone>`
    from `tools/ask/library/` (`rules/*.md` = every manual rule in our own words, `basics.md`, `tools.md` = software teams use such as Pedro Pathing 3, Road Runner, SolversLib, `java.md` = Java for FTC (every code block compiled against the SDK: do that again after editing one), `version.json`), FTC Docs, SDK samples, `MotorCatalog` and `RobotConstants`.
    Game Manual 0 is CC BY-NC 2.0 (fine while SolversScope is free; take it out before ever selling anything) and WPILib's docs are CC BY 4.0: keep `licenses/Game Manual 0.txt` and
    `licenses/WPILib Docs.txt`. Pedro Pathing's docs and CTRL ALT FTC have no license, so don't copy them:
    `tools.md` is in our own words, with code checked against the library itself. Update it when Pedro changes its API. `npm run ask:library` with no folders rebuilds after editing only our own pages.
    New tool names also go in `TOOL_NAMES` in `library.ts`, or the app won't search for them.
    **After a Team Update: edit the rules files and `version.json`, then rebuild.** FIRST doesn't allow its manual to be redistributed: never put its text or PDF in the repo;
    "Add official manual…" reads the user's own PDF on their computer (`manualText.ts` in `askManualWorker`, kept in IndexedDB).
    The app, not the model, decides when to search (`isFtcQuestion`, plus a second try when it says it doesn't know): the model is too small to do it reliably. Titles matter most in
    the search, so write them the way a student would ask. `npm run ask:questions -- <engine> <model>` has the model write everyday questions for each of our sections
    (`tools/ask/library/questions.json`, by hash of the text, so only changed ones are redone, about 4 s each); the search matches against them. Order: ask:library, ask:questions, ask:library.
    `test/ask/exam.json` holds questions with answers: tune on "tune" only, keep "final" for the last check. Answers that claim "no rule" get a warning added (`NO_RULE`).
  - The user's own files (drop box in the tab): `fileStore.ts` reads files, folders and PDFs in the app and keeps their text in IndexedDB (`ask-files`); `userFiles.ts` cuts them into
    sections and `FileIndex` picks the ones that fit a question, which the app hands over as a `search_files` lookup made for the model. The model still opens nothing. With no files its prompt
    is exactly the same as without this. Switching a file off or removing it also drops the turns that used it (`AskChat.setFiles`). A dropped Competition Manual becomes the manual. Beside the box, logs still open as logs.
  - Offline Wikipedia (`src/main/ask/wikipedia.ts`, `data/data.db`, gitignored, 479 MB, required by the build check): the introduction and about half of every section of
    48,684 top articles, built by `npm run ask:wikipedia -- <wikipedia_en_top_nopic zim from Kiwix> [report]` (`tools/ask/wikipedia/`, about 5 min; the user's limit is 500 MB, give or take 75).
    SQLite with a full-text index, read by the main process, never by the model's. The app decides when to look (`general.ts`: `isFactQuestion`, `isAboutLog`), after the FTC and log checks.
    `filterWords.ts` (base64, same rule as the Ask filter) leaves out articles and paragraphs; `SCHOOL` in `buildWikipedia.ts` lists health and history articles that must stay. CC BY-SA 4.0: keep `licenses/Wikipedia.txt`.
    `npm run test:ask-general -- search` (seconds) or `-- <engine> <model> [final|hard]`: 49 of 60 right with it, 37 without (2026-12-27).
  - Sums (`src/hub/ask/calculator.ts`): `workOut` answers the sums, conversions and dates in a question before the model does; `findWrongSum` checks every "sum = number" it
    writes, and `AskChat.write` has it go on from the right number. It must stay a parser (never `eval`), and leave a sum alone when unsure: a wrong "correction" is worse than none.
  - Thinking switches itself on by how hard the question is (`difficulty` in `general.ts`; the user's choice, no setting), hidden from the user: none for finding one fact or when the app
    worked the sum out, some for weighing, judging or picking a case, most for several steps, and a second try always thinks. Granite would go on for minutes, so `AskChat.write` ends it after
    `THOUGHT` characters and makes it answer. "Low effort" is quicker but got easy puzzles wrong. About 22 tokens/s on an M3.
  - Asked to write an FTC program (`wantsProgram` in `ftcCode.ts`), it starts from the closest of the complete programs in `tools/ask/library/programs.md` and its answer is made to begin with the
    code. `fixFtcCode` then adds the package and imports and puts common slips right (made-up packages, `rightTrigger`, `hardwareMap` used before the OpMode runs, which crashes at INIT). On its own the
    model got 0 of 11 programs to compile. Compile every program in that file against the SDK after editing it, and write new ones in the same style.
  - The model starts and reads its instructions at the first letter typed (`AskController.warmUp`).
  - A general question that found nothing in the FTC library goes on to Wikipedia, then the model's memory. Questions about rules or the user's robot never do (`isOurGame`).
  - `npm run test:ask-exam -- <engine> <model> [sets]` runs `test/ask/exam.json` on the real model. Compare with a run from before the change: scores swing by 1-2.
  - Engine files: `npm run ask:engine` fills `SolversScope/<os>-<arch>` (gitignored, required by the build check) from hash-pinned npm packages (plus Windows'
    `node.exe` from nodejs.org; Microsoft's C++ runtime DLLs go by hand in `SolversScope/win-x64-runtime`, see README), leaving out
    `llama-common` (it has downloaders) and refusing any library with networking code. The structs in `AskEngine.ts` must match that llama.cpp version's `llama.h`.
  - Tests: `npm run compile && npm run test:ask` (lookups, prompt safety, shipped process has no network code) and
    `npm run test:ask-model -- SolversScope/mac-arm64 <model.gguf> <sim log.rlog>` (real questions with answers worked out from the log; run it after changing prompts or lookups).
- **HIVE solids:** `GamePresets.hiveSolids(angles)` builds the HIVE as solids balls bounce off, ported from the robot repo's
  `BioBuzzField.hive()/addTray()/frame()`: each CELL tray (floor, walls, roof panels, closed inner end, brace rods; open only at
  the mouth), the beam, the frame's sloped legs and crossbar (`src/shared/physics/FieldSolids.ts`: exact sphere-vs-prism contact).
  Shots get them through `FieldGeometry.solids` (`ShotLab.shotField`; the Drive Competition and matches pass the live bar angles as
  `game.hiveAngles`), loose balls through `stepPieces(..., elements)` (substeps keep a ball under 0.5 in per step so it can't
  tunnel through the 0.25 in walls). `measureMiss` (the aim solver) flies without them on purpose. Without these, balls flew
  through the trays.
- **Physics checks:** `npm run test:sim` (`test/sim/simTests.ts`). Run it after changing anything in `src/shared/physics/`.

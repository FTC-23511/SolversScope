# Look, 3D views and tabs

- **Look:** `www/solvers-theme.css` uses seattlesolvers.com's design tokens (gold `#f2ce00` on `#0b0a06` / cream `#fcf9de`,
  square corners) and its fonts, bundled in `www/fonts/` (Orbitron, Inter, Azeret Mono; SIL OFL). Logo:
  `www/symbols/solvers-logo.svg`. The 2D sim canvases use the same palette (alliance red/blue kept).
- **Theme:** black and gold by default. "Match System" (the old default) also shows dark; only Preferences → Light
  gives the light theme (`solversThemeSource` in `main.ts`).
- **Keep it simple for new members:** prefer buttons that do the whole job (Choose run…, Compare Runs) over
  drag-and-drop, plain-language status text, and views that show results on open (Shot Lab runs once on open).
- **User guide:** `www/guide/guide.md` (the one copy; plain language for new members), shown in the app by
  `www/guide/index.html` (Help → How to Use SolversScope, F1; `open-guide` message with a section id, e.g. the
  Multi Field "?" opens `#compare`). Update it when a feature's buttons or wording change. `HOW_TO_USE.md` points to it.
- **Plain mode:** View → Plain Mode (`plainMode` pref) hides the SolversScope tabs from New Tab, closes
  open ones, and skips the Auto Check tab on sim logs (`SOLVERS_TAB_TYPES` in `TabType.ts`, `removeSolversTabs` in `simLayout.ts`).
- **Telemetry reports:** Telemetry tab → ● Record (marks a window) → ⬇ Download .md. Built by `src/hub/telemetryReport.ts`,
  saved through the `export-telemetry-report` main-process message.
- **Field detail (sign + AprilTags):** `field3d/FtcFieldDetail.ts` (main thread, after the worker loads the field). In every render
  mode it puts the BIOBUZZ plate artwork (`www/textures/biobuzz-sign.webp`, not committed; a drawn plate is the fallback) on the HIVE
  frame's two "Panel Sticker" plates and the real BIOBUZZ AprilTags on the four white "Goal April Tag" plates under the HIVEs
  (36h11, four 3.25 in tags per plate with the FTC SDK's cluster IDs and spacing: RED SCORING 30-33, RED AUDIENCE 34-37, BLUE
  AUDIENCE 38-41, BLUE SCORING 42-45; textures come from `www/textures/apriltag-36h11/`). The sim's HIVE bars are separate robot models
  (`Robot_BioBuzzHive*`), so `loadRobot.ts` also passes tag plates through and `RobotManager` calls `applyAprilTagPlate` on them. In cinematic mode only it also puts a
  puzzle-tile texture with thick seams on the floor ("carpet" meshes; seams on 24 in multiples). `OptimizeGeometries.ts` keeps the
  plates as separate "sign" / "aprilTag\_<first id>" meshes. Tag plates have the tags only on the face toward the tiles: `mapAprilTagPlate` splits the plate into two draw groups (`groupFacesByFront`), tags on the lower face and plain white on the upper face and rim. GLTFLoader renames nodes ("am-5883: Panel Sticker" becomes
  "am-5883_Panel_Sticker"), so match plates on the original name with `getMeshLabel` (`userData.name`), never on `mesh.name`.
  The sign art is drawn in code as a fallback: replace `makeSignCanvas` with the official artwork when it is available.
- **3D backdrop:** `src/shared/renderers/field3d/SolversArena.ts`: a beach at an orange sunset around every 3D field (and so the
  Drive Competition): sunset sky dome (sun toward -Y in the arena frame, clouds, far islands), moving ocean with the sun's glitter path, a sand
  island with a foam line and the palms' long shadows, and ~22 procedural palm trees. Bark and leaf texture is drawn in the palm shader from the `surf` vertex attribute
  (position on the part, kind, id); detail must fade out before it is smaller than a pixel, or the bumps turn into a checkerboard. All procedural shaders/geometry (no image files),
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
- **Camera POV tab:** `CameraPovController` (camera mount form in inches/degrees, presets, Sources panel wrapping a normal `Field3dController`,
  filled once from the first 3D Field tab) + `CameraPovRenderer` (a `Field3dRenderer`). The controller adds `povCamera` to the 3D command;
  `Field3dRendererImpl` then forces the fixed-camera branch and mounts the camera on `primaryRobotGroup` (robot frame, roll/pitch/yaw degrees,
  pitch positive looks down). `TabType.CameraPov` (Alt+B) is in `SOLVERS_TAB_TYPES`; templates `controller18` / `renderer18` in `hub.html`.

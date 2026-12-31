# Auto Check, sim logs and the robot repo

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
- **Auto Check tuning:** each shot also gets where it crosses the CELL mouth (with spin) and the exit speed that
  centers it (`centeringExitSpeed`), with its hit chance under match error ("Tune" column, "With tuned speeds" card).
- **Live score:** `src/hub/liveScore.ts` computes the AUTO score at the playhead for a robot-code sim log (HIVE TIP 20 from the
  `Sim/Hive/{red,blue}Tips` counters, LEAVE 3 / PARK 5 from the robot pose against the wall and the alliance LOADING ZONE; Table 10-2).
  `Field3dController.getCommand` adds `liveScore` to the command and `Field3dRenderer.updateScoreHud` draws the FTC-style scoreboard
  (`div.field-3d-score` in `renderers.css`). Works per run under a merge prefix, so Multi Field panes each show their own.
- **FLOWER pickup animation:** `src/hub/flowerAnim.ts` (run from `simLayout.maybeApplySimLayout`, not in plain mode). The robot sim moves a POLLEN from a FLOWER
  into the robot in one tick (`<id> SCORED->HELD pollinator-wedge`) and the balls above drop one slot in that same tick. This replays it as
  motion in a copy of `Field/Pollen` (`/SolversSim/Anim/FlowerPollen`, which the 3D views draw; `defaultPollenKey()` / `usePollenSource` keep
  them pointed at it): the ball taken starts rolling the moment the wedge touches it (the sim's pickup time, not earlier), out of the FLOWER's
  bottom along the floor and up into the robot over 0.15 s, ending where `Field/HeldPollen` draws it, and the balls above glide down a slot.
  `/SolversSim/Anim/FlowerHeld` is the hold with that spot left out until the ball arrives (so it isn't drawn twice). While a roll or glide is in progress the copy is sampled every 5 ms (the log has 20 ms samples), and the roll is one curve that speeds up the whole way like a ball rolling downhill (`rollEase`), about 0.4 s long (it may overlap the next pickup's; the hold spots wait for each arrival, and a roll is cut short only if the robot launches first). `Field/Pollen` has no ball ids, so balls are found by position (FLOWER columns from the first
  frame; the taken ball is the lowest in the column the wedge faces). It only draws; the log's data is untouched.
- **HIVEs before a sim log opens:** the sim 3D tabs' own field (`TIPPING_FIELD_ID`, "BioBuzz Sim Field") has no HIVE bars (the log tips them), so with no
  sim log open it was an empty field. `syncFieldToLog` (simLayout.ts; called from hub `restoreState`, `set-assets` and when the log is cleared) keeps those
  tabs on the normal FTC field (bars built in) until a sim log is open and the sim field is installed, then on the sim field. The sim field and the
  `Robot_BioBuzzHive*` models must be in SolversScope's own userAssets folder.
- **Robot CAD:** when a sim log's robot is on a generic model (stock Drive Base/KitBot) or a missing one,
  `simLayout.ts` switches to an installed team CAD (BioBuzz CAD first). With none installed, it asks once per session
  (`src/main/electron/robotCad.ts`): the chosen .glb is copied into userAssets as a robot. "Don't ask again" is
  saved in the `skipRobotCadPrompt` pref.

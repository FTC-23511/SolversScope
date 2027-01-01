# Drive Sim (the team's own TeleOp code)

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
  - `RobotSimView` (pose, balls, HIVEs, shot trail) is already in the log's field frame: log it as it is. Turning it again put the robot and balls 90 degrees around the field from the HIVEs.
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

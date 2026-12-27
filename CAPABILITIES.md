# SolversScope Capabilities

SolversScope is the robot log viewer, field visualizer, and simulator built for **FTC Team 23511 Seattle Solvers**. This is a plain list of what it can do.

---

## Look at your robot's data

- Open robot logs and replay them with a timeline (play, pause, scrub, speed up).
- Connect live to a running robot (NetworkTables, Phoenix, RLOG, FTC Dashboard).
- Graph any number from the log on line graphs, tables, and a log-fields list.
- Plot values against each other, view statistics, and mark points on the timeline.
- View joystick/gamepad inputs, console output, and swerve module states.
- Open several logs at once and merge them.
- Export data and take screenshots/video clips.
- Works offline; nothing about your robot data leaves your computer.

## See the field

- **3D Field:** a full 3D view of the BIOBUZZ field with your robot, game pieces, and the tipping HIVEs, with realistic lighting and shadows.
- **2D Field:** a top-down view with zoom/pan, robot trails, heatmaps, and swerve wheel arrows.
- Official FTC field model, team robot CAD ("BioBuzz CAD"), real AprilTags and field signs.
- Choose how fancy it looks (simple to cinematic).
- Import your own robot CAD models.
- **Camera POV:** see what a camera mounted on your robot would see.
- **Multisim / Compare Runs:** run up to 3 autos, or pick runs you already have, and watch them side by side or overlaid on one field, lined up at the start of auto, with their numbers compared.

## Replay the robot code's simulation

- Open logs from the BioBuzz-2026 robot-code sim (AutoMax / AutoMaxBlue) and they load automatically.
- Sim tabs set themselves up for you; playback starts at the auto's start.
- **Live score** scoreboard during playback (HIVE tips, leave, park).
- FLOWER pickup animations and HIVEs that tip as POLLEN and NECTAR go in.
- See where shots missed, with the real misses shown in the log.

## Check your shots (Auto Check)

- Pulls every launch out of a sim log and re-flies it in SolversScope physics:
  - without spin,
  - with spin,
  - and thousands of times with realistic errors.
- Reports hits, misses, and hit chance for each shot.
- Suggests exit speeds that would center a shot in the CELL mouth.
- Shows a "random match" of what a real, imperfect robot might do.

## Shot Lab

- Test shooter settings (speed, angle, spin) on the field with realistic physics: drag, spin curve, and bouncing.
- See an error budget showing which error sources cost you the most shots.
- Calibrate a game piece from a drop test and measured shots.
- Runs once when opened so you see results right away.

## Drive Sim

- Run your own TeleOp code, unchanged, on a simulated robot (needs a controller, your robot project and Android Studio).
- Set up your robot's motors, servos, gears, sensors and battery.
- Make the parts of your own CAD move with your code.
- See your telemetry and errors, and test one motor or servo at a time.

## Drive Competition

- Drive a simulated robot on the field with the keyboard or a gamepad.
- Intake, shoot, collect FLOWERs, score into HIVEs, and tip them.
- Realistic drivetrain behavior (mecanum, swerve, tank), battery sag, braking, walls, and collisions.
- Shoot while moving; turret aiming supported.
- Loose balls bounce, roll, and bump into each other and the robot.
- Choose your robot model and tune drivetrain settings.

## Play against others

- **Multiplayer:** up to 4 robots per field, matched automatically, with bots filling empty spots.
- A 90-second match with full scoring and fouls.
- See how many people are online and join a lobby.
- **Leaderboard:** solo and multiplayer boards, tracked by a username you pick.

## Ask

- Ask questions about the open log, SolversScope, FTC rules, code or anything else.
- Looks up general facts in an offline Wikipedia (about half of each top article), with no internet.
- The AI model comes with SolversScope, runs on your computer and never uses the internet.
- Searches a built-in library: this season's rules in our own words, FTC Docs, SDK samples, Game Manual 0 and more.
- Keeps things suitable for students: turns down inappropriate questions and removes inappropriate answers. Homework help is fine.
- Add the official Competition Manual PDF to search its exact words.

## Tune your mechanisms

- Fit motor and flywheel numbers from a real log (free speed, response time, friction).
- Compare simulation to the real robot and get a plain-language gap report.
- Model flywheel spin-up and recovery after each shot.
- One central file holds all real-robot measurements so every tool uses the same numbers.

## Reports

- **Telemetry tab:** record a window of time, then download a Markdown report.
- Sim-vs-real comparison reports.

## Ease of use

- Built-in **user guide** (Help → How to Use SolversScope, or F1) written for new members.
- Big buttons that do the whole job (Choose run…, Compare Runs).
- **Plain Mode** hides the extra Solvers tabs for a simpler app.
- Black-and-gold Seattle Solvers theme, plus a light theme option.
- Installers for Mac (Apple chips) and Windows (64-bit).
- Updates itself in the background, and goes back by itself if a new version can't start.

## Privacy

- No tracking.
- The only things sent online: one anonymous install count on first launch, and multiplayer/leaderboard data when you choose to use those.
- It looks on GitHub for new versions and downloads them; nothing about you is sent with that.
- Log data is never uploaded.

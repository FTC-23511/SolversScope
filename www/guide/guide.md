# How to Use SolversScope

SolversScope lets you **watch, check and compare robot runs** without the robot. You open a _log_ (a recording of
everything the robot did) and SolversScope plays it back on a 3D field, checks every shot, and shows the numbers.

This guide is for everyone on the team, including people who have never used it. Every section says **what it's for**
and then **exactly what to click**.

**In this guide:** [Words you'll see](#words) · [Get it running](#install) · [Open a run](#open) ·
[Watch a run in 3D](#watch) · [Compare runs side by side](#compare) · [Check an auto's shots](#autocheck) · [Robot camera view](#camerapov) ·
[Try a shot (Shot Lab)](#shotlab) · [Test your robot code (Drive Sim)](#robotsim) · [Drive a match (Drive Competition)](#drivesim) · [Ask about a run](#ask) · [Save a report](#report) ·
[Something looks wrong](#help)

<a id="words"></a>

## Words you'll see

| Word              | What it means                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Run** / **log** | One recording of the robot, saved as a file (usually `.rlog`). One auto = one log.                                                       |
| **Sim**           | A pretend match. Our robot code runs on the computer instead of the robot and records a log.                                             |
| **Auto**          | The 30-second autonomous part of the match. AutoMax, AutoPro, TwoTip, etc. are our autos.                                                |
| **HIVE / CELL**   | The tipping goal in BioBuzz. Each HIVE has CELLs; the **mouth** is the open side the POLLEN goes into.                                   |
| **Timeline**      | The bar across the top with seconds on it. It's the "video scrubber" for the run.                                                        |
| **Tab**           | Each view (3D Field, Auto Check, Shot Lab…) is a tab along the top, like a web browser.                                                  |
| **Magnus**        | Spin on the ball curves its flight. Backspin makes it float a little.                                                                    |
| **Match error**   | Real robots aren't perfect: battery sag, flywheel wobble, aim error… SolversScope adds these in to show what a _real_ match would score. |

<a id="install"></a>

## Get it running

**Easiest: the installer.** Everything is inside it, nothing to set up.

- **Mac (Apple chip: M1 or newer, not Intel):** download `SolversScope-Mac.dmg` **and** `SolversScope-Mac.002.dmgpart` into the same folder, open the `.dmg`, drag SolversScope to **Applications**, then the first time macOS blocks it:
  double-click it and close the warning, then go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**.
- **Windows:** download `SolversScope-Windows.exe` and both `SolversScope-Windows-model` files into the same folder, then run the `.exe`. If SmartScreen warns, click **More info**, then **Run anyway**.

**Updates install by themselves.** SolversScope downloads new versions in the background and uses them the next time you open it.
You'll see "SolversScope was updated to version …". To look right away, choose **Check for Updates…** in the menu. If a button for a new version appears at the top
of the window, that one needs a new installer: press it to open the download page.

**To change the code, run from source** (once per computer):

1. Install **Node.js** (the LTS version from nodejs.org) and **Git**.
2. Get the code (`git clone https://github.com/FTC-23511/SolversScope.git`), then in a terminal run
   `cd SolversScope`.
3. Make sure `lite/static/bundledAssets` (the official fields, not in git) is in the folder; ask a teammate for a copy.
   Copy `data` too, if you want Ask to look up facts in Wikipedia.
4. In a terminal in that folder, run these commands, one at a time:
   - `npm install` (installs what it needs)
   - `npm run ask:engine` (gets what the Ask tab needs)
   - `npm run compile` (builds the app)
   - `npm start` (opens SolversScope)

After the first time, just run `npm start`. If someone pushed updates, run `git pull` and `npm run compile` first.

<a id="open"></a>

## Open a run

**Our sim runs are already on your computer** if you have built the robot code. They're in:

`BioBuzz-2026-auto\TeamCode\build\sim\`

For example `AutoMax.rlog`, `AutoMaxBlue.rlog`, `TwoTipRed.rlog`, `ThreeTipRed.rlog`.

**To open one:** File → **Open Log(s)…** (or Ctrl+O), go to that folder, pick a file, click Open.

When you open one of our sim runs, SolversScope sets everything up by itself: the 3D field, the graphs, and the
Auto Check tab. It starts playing from the beginning of the auto.

**To make a new sim run** of an auto: in the robot code folder, run
`./gradlew.bat :TeamCode:simAuto -Pauto=AutoMax` (change `AutoMax` to the auto you want). If SolversScope is open, the
new run opens in it automatically.

<a id="watch"></a>

## Watch a run in 3D

Click the **3D Field** tab.

- **Play / pause:** the ▶ button at the top right, or the space bar.
- **Jump to a moment:** click anywhere on the timeline. Drag on it to scrub.
- **Zoom the timeline:** scroll on it.
- **Move the camera:**
  - drag with the left mouse button to spin around,
  - drag with the right mouse button to slide,
  - scroll to zoom in and out.
- **Second view:** click **+** and pick **3D Field**. The new tab plays the same run, with its own camera angle.

What you're seeing: our robot (the team CAD model, or the one you imported), the POLLEN balls, the HIVEs tipping, and a **yellow arc** for the last
shot.

**Live score:** the top of the 3D Field has a small scoreboard laid out like the FTC match display (blue half on the left, red half on the right; the **Scoreboard** button at the bottom right hides it): Blue | Red totals, a
table of LEAVE & PARK / HIVE / FLOWER / GARDEN / FOUL, and an AUTO countdown clock at the bottom. It adds up the points
as the run plays: HIVE TIP +20 each, LEAVE +3, PARK +5. LEAVE and PARK are really judged at the end of AUTO, so they show up the moment the robot earns them and then stay (they never switch off again). FLOWER, GARDEN and FOUL stay 0 (they only score in TELEOP, and the sim has
one robot, so the other alliance stays at 0). The score follows the timeline, so scrubbing back lowers it too.

<a id="compare"></a>

## Compare runs side by side

Use this to answer "which auto is better?", for example a 2-tip auto next to a 3-tip auto, or red next to blue. Up to
**three** runs play **in one window, at the same time**, lined up so their autos start together.

**Run autos and compare them (Multisim):**

1. Add a **Multisim** tab: click **+** at the top right → Multisim.
2. Press **▶ Run autos…**. It lists the autos in your robot code (the ones in `RunAutos.java`).
   **Robot code** at the top picks which code runs: **Your checkout** (the robot project as it is on your
   computer, unsaved changes included) or any **branch** (as committed, e.g. `v1.5`). Branches run from a copy inside
   the project's `build` folder, so your own checkout is never changed. Ticking an auto picks it from the branch
   shown, so you can tick AutoMax, switch to another branch and tick AutoMax again to compare the two versions.
3. **Tick** up to three and press **Run**. The robot code sim runs each one (the first time also builds the code, so
   it can take a minute or two; **Cancel** stops it). When they finish, they play side by side from the auto's START.
4. **Overlay** puts every robot on one field: run A as itself, the others as see-through robots in their color, so
   you can see exactly where the paths split. Press it again to go back to side by side.
5. The **Compare** panel under the fields shows each run's numbers in its color (A gold, B blue, C pink):

   - **Scoring:** shots, scored, missed, hit rate, HIVE tips.
   - **Timing:** first and last shot and the last leg change (seconds after START), and time spent stopped.
   - **Driving:** path length, top speed, average speed while moving (during the 30 s auto).
   - **Now:** each robot's leg, speed and scored / shots at the playhead, and how far B and C are from A.

   B and C also show their difference from A, e.g. `(+2)`: green when it's better, red when it's worse. Press
   **Compare** to hide or show the panel.

Multisim uses the robot project whose runs you last opened. If it can't find it, open one run from that project with
**Choose runs… → Change folder…** (its `TeamCode\build\sim` folder) once.

**Runs you already have (just tick boxes):**

1. Add a **Multisim** tab: click **+** at the top right → Multisim.
2. Press **Choose runs…**. A list of your runs opens, newest first. Type in the search box to find one.
3. **Tick** up to three runs and press **Show**. The tab shows exactly the runs you ticked, one field each.

To swap just one field, press **Choose run…** under that field and **double-click** a run.

The list starts in your robot code's runs folder. If it's empty or wrong, press **Change folder…** and pick the
folder with your `.rlog` files. **Browse files instead…** opens the normal Windows file window (there, hold **Ctrl**
to pick more than one).

**From the File menu:**

1. File → **Compare Runs (up to 3)…** (or Ctrl+Alt+O).
2. Hold **Ctrl** and click two or three log files, then click Open.
3. A **Compare** tab opens with one field per run. Press ▶ to play them together.

Each field has its own camera, so you can look at them from different angles. **Details ▸** under a field shows what it
draws and which field model it uses (you can switch seasons there, e.g. BioBuzz and DECODE). The ✕ removes a field.

<a id="camerapov"></a>

## See what the robot's camera sees (Camera POV)

The **Camera POV** tab (🎥, Alt+B, or New Tab) shows the field through a camera mounted on the robot while the auto
plays: use it to check what a webcam, Limelight or driver view would see.

1. Open a run. The tab fills itself from your 3D Field tab (**Sources ▸** shows what it draws).
2. Move the camera with the sliders or type numbers: **Forward / Left / Height** in inches from the robot's center
   and **Turn left (yaw) / Look down (pitch) / Tilt (roll)** in degrees. **Field of view** and the image shape
   (4:3, 16:9, 1:1) match your real camera.
3. **Presets…** jumps to a common spot (front, rear, sides, low intake, shooter, chase, top-down). **Reset** goes back
   to the start. **Copy settings** copies the numbers so you can paste them into the robot code.

The view follows the robot as the auto plays; use the timeline as usual.

<a id="autocheck"></a>

## Check an auto's shots

Click the **Auto Check** tab (✅). It runs by itself when you open a sim run.

Our robot sim assumes a **perfect robot**. Auto Check flies every shot again with real-world problems added, so you
see what the auto would really score.

**The cards across the top, left to right:**

| Card                  | What it tells you                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| **Robot-code sim**    | What our robot code's sim scored. Perfect robot.                                                    |
| **Re-flown, no spin** | The same shots in SolversScope's physics. Should match the card before it.                          |
| **With Magnus**       | The same shots with the ball's spin. Shots near the edge of the mouth can miss.                     |
| **With match error**  | What to **expect in a real match**, plus a range ("6–12" means most matches land between 6 and 12). |
| **With tuned speeds** | What it _could_ score if each shot's speed were adjusted (see the Tune column).                     |

**The table:** one row per shot.

- **Chance in:** how often that shot goes in during a real match.
- **Crosses the mouth:** how far from the middle of the CELL's mouth the ball goes in. "Low" means near the bottom lip.
- **Tune:** how much to change the exit speed to center that shot, and the chance it would have then.

**This random match:** your robot sim is a perfect robot, so its replay looks the same every time. Auto Check also
plays a **random match**: every shot once, with fresh random errors, like a real match where some shots just miss.
Misses show on the **3D Field** with a **red trail** and land where they would really go. Press **🎲 New random
match** to roll another one; each is different, and over many rolls they average out to the "With match error" card.

The gold box above the table sums it up in one sentence. The error settings it uses come from the **Shot Lab** tab.

> Treat the Tune numbers as a direction ("we're aiming low, aim higher"), then confirm on the real robot.

<a id="shotlab"></a>

## Try a shot (Shot Lab)

Click **+** → **Shot Lab**. It runs once when it opens, so you see results right away.

- Change the **robot position**, **exit speed** or **hood angle** on the left, then press **Run**.
- **Solve** finds the exit speed that hits the center of the target.
- **Hit rate** (top left card) is how many shots out of 300 go in with match error.
- The **side view** shows the ball's path; the **target plane** shows where each shot landed (green = in, red = miss).
- **Error sources** (bottom left) turns each real-world problem on or off. **Run + error budget** shows which one hurts
  the most.

<a id="robotsim"></a>

## Test your robot code (Drive Sim)

The **🤖 Drive Sim** tab (**Alt+O**) runs **your own TeleOp code** on a simulated robot, on the same 3D field the auto sim
uses. SolversScope doesn't know what any button does: only your code does. If your code doesn't map a button, nothing
happens, just like on the real robot.

**You need:**

- **A controller, plugged in.** Without one the tab stays covered and nothing runs. Click the SolversScope window and
  press any button on the controller so it's found. If you unplug it while driving, the OpMode stops.
- **Your robot code project** on this computer, and **Android Studio** (SolversScope uses its Java to build your code).
  Your code is not changed.

### Drive it

1. On the **Drive** page, look under **Robot code**. SolversScope picks a project if it finds one. For another one press
   **Choose project…** and pick the folder with `gradlew` in it.
2. Press **Build**. If your code has a mistake, the error shows here. Press **Build** again every time you change your
   code or the ports.
3. Under **Driver Station**, choose your OpMode.
4. Press **INIT**, then **▶ START**. **■ STOP** ends it.
5. Your telemetry shows under the buttons. Messages and errors from your code are on the **Log** page.

**Two controllers:** press **Start + A** for gamepad1 or **Start + B** for gamepad2, like on the Driver Station. With one
controller, use this to try the second driver's buttons.

**New match** restocks the field, reloads the robot and puts it on its start spot. **Put robot back** only moves the
robot. Your code isn't told, like when you pick up the real one. **Start spot** picks the alliance side, or your own spot.

### Set up your robot (Hardware page)

The simulator has to know how your robot is built. It starts with the auto sim's robot (and your Drive Competition
settings, if that tab is open). To start from something else, use the **Copy settings…** list: the auto sim's robot, the
Drive Competition tab, a configuration in your project, a file, or **An empty robot**.

The box at the top lists what is **still to do**. Then work down the page:

1. **Ports:** every motor, servo and sensor, its name in your code, and the port it's plugged into. For each motor and
   servo, pick its **model**. That fills in its RPM, gearbox, encoder counts, torque and current. If yours isn't listed or a
   number is different, type over it. The configuration file doesn't say which motor or servo you have, so an imported one
   won't turn until you pick it. **Use this motor for every drive wheel** copies one drive motor to the others.
2. **Motors, gears and moving parts:** each thing that moves, which motor or servo turns it, the **gear ratio**, which way
   it turns, and its hard stops. Drive wheels, turret, hood, flywheel, intake and arms all go here.
   The yellow **Top speed** line shows how fast each part ends up. If it isn't close to your real robot, a motor or gear
   ratio is wrong.
3. **Encoders:** only the encoder ports that are wired to something other than their own motor, and which encoder it is.
4. **Sensors:** where each sensor is, what it watches and its numbers, such as the odometry pods' model.
5. **Balls:** the intake, the path through the robot, stoppers and the shooter.
6. **Weight and power:** weight, size and battery.

You can't change the hardware while an OpMode is running. If you change the ports, press **Build** again.

**Test one motor or servo:** stop the OpMode, open the device under **Ports** and drag its **Test** slider. A motor runs
until you let go and shows its power, current and speed. A servo stays where you put it until you press **Off**. If a
part turns the wrong way here, fix its **Direction** or your code before you drive.

**Save setup…** saves this whole page to share with a teammate. **Save configuration…** saves just the robot
configuration file.

### Make your CAD move

Import your robot with **Import robot CAD…** on the Drive page. A CAD you import is drawn in one piece until you say what
moves:

1. On the **Hardware** page open **Motors, gears and moving parts** and press **Choose moving parts in the CAD…**.
2. Name a part (for example _Turret_), then click its pieces on the robot. Click a piece again to take it out.
3. Press **+ Another moving part** for the next one, and **Save moving parts** when you're done. Your original CAD is kept.
4. Open each mechanism's **In the CAD** section and check its **Moving part**, its pivot and what it turns about. A hood
   should **ride on** the turret.

If it says the CAD is one solid piece, export it from your CAD program again as an assembly.

### Good to know

- Everything is logged under `/SolversSim/RobotSim` (motor power, current and speed, positions, battery), so you can
  graph it in a Line Graph tab.
- Wheels slip, the battery sags, motors stall, and the hub cuts the motors if the battery drops too low. The simulator
  is only as good as the numbers on the Hardware page, and some smaller ones (friction, sensor noise) are estimates.
  Measure your robot and check that it matches.
- **Not simulated:** camera pictures, Limelight targets (your code sees no targets), and radio or Wi-Fi delay. Still test
  those on the real robot.
- The view pauses if a real robot is connected.

<a id="drivesim"></a>

## Drive a match (Drive Competition)

This is the quick driving game: the buttons are already set up and it doesn't use your code. To test your code, use the
[Drive Sim](#robotsim).

Click **+** → **Drive Competition**, then click on the field. You drive on **the same 3D field the auto sim uses**: same
field, same robot CAD, same graphics level, and the HIVEs really tip. (Pick **2D top-down** under _Display_ for a flat
view.)

| Key           | Does                                                                                  |
| ------------- | ------------------------------------------------------------------------------------- |
| **W A S D**   | drive (robot-centric: **W** = toward the intake; **↑ ↓** also drive forward and back) |
| **← →**       | turn                                                                                  |
| **Space**     | shoot (hold to keep firing)                                                           |
| **Shift / X** | intake (hold)                                                                         |
| **F**         | field-centric on/off                                                                  |
| **R**         | reset the robot                                                                       |
| **C**         | new match (restock the field, robot back to its start)                                |

**Gamepad** (the same buttons as the team's TeleOp): left stick drives, right stick turns, **RB** shoots (hold to keep
firing), **X / □** intake (there is no reverse: balls only leave the robot when you shoot them; you always drive at full speed), **LB** precise clear (fires
what you hold, each ball when it will score), **Y / △** fast clear, **PS / touchpad** cancel, **Back** reset the robot,
**Start** new match. Squeezing a trigger stops a clear.

Like a real robot, yours holds at most **4** POLLEN. Every shot uses one up. Get more by holding the intake and driving
over floor POLLEN (missed shots, the GARDEN's four), or by pushing the front of the robot into a **FLOWER**'s bottom
opening. The frame bars under the HIVEs and the FLOWER feet are solid, so you can't drive through them. A shot that
scores lands in the CELL and **its weight goes on the HIVE**: about 8 POLLEN (186 g) tips it, as on the field. When the
HIVE tips, whatever is in the CELL that swings down **rolls out and lands on the floor** (you can pick the POLLEN back
up). If it says **"No solution from here"**, drive in front of the CELL's open side.

**Turret:** the turret always turns to aim at your alliance's up CELL, leading the shot when you're moving, and fires
once it's on target. The **Turret** settings hold its calibration (how far it turns each way and how fast; they start
from the robot repo's numbers). Set either to 0 if your turret isn't calibrated yet: it then stays straight ahead and
you aim with the robot, like a fixed shooter.

Loose POLLEN and NECTAR **behave like balls**: your robot shoves them ahead of it, they roll to a stop, bounce off the
walls, the frame bars and the FLOWER feet, and collide with each other. Turn the intake on (**Shift** / **X**) and the
balls go in the mouth instead of being pushed (when you have room).

**Controller light** (top right of the field): grey = no controller found, **amber = connected**, **green and glowing =
input arriving** (its sticks and buttons light up as you press them). If it stays grey, plug the controller in and press
any button on it (browsers hide a controller until then), and click the SolversScope window so it has focus.

The 3D display records to the log (`/SolversSim/Drive/...`) as you drive, so the Telemetry and graph tabs can read it.
It turns off if a robot is connected, since only one thing can drive the timeline.

<a id="multiplayer"></a>

### Play a match with others (Multiplayer)

At the top of the Drive Competition's side panel, switch **Solo** to **Multiplayer**. Under the switch you see **how many people
are online in SolversScope** right now.

- You join a lobby that has room, or start a new one if every lobby is full. A field holds up to **4 players**, 2 on
  red and 2 on blue. Once a field is full, the next player gets a new field (the panel says which one, e.g.
  **Field 2**), and so on. You are put on an alliance when you join, and the list in the panel shows who is on which side
  (**YOU** marks you). Players don't have names: a **RED** or **BLUE** tag floats over every robot so you can tell
  teammates from opponents at a glance (yours has a white outline).
- The first player in a lobby waits **30 seconds** for others. After that, **bots fill the empty spots**. They use the
  team's robot CAD. If you're the host you can press **Start now with bots** instead of waiting.
- A match is **1:30 of driving**: you drive your robot the whole time (there's no AUTO, so nothing takes over your
  robot). The scoreboard is the same one as for an auto run, now with both alliances: PARK (in your LOADING ZONE at the
  end), HIVE (20 per TIP, 1 per ball left in an up CELL at the end), GARDEN, FOUL. Holding an opponent against a wall or
  the frame for 3 seconds is a PIN foul.
- The bots play like people, and no two the same: each match every bot gets its own style (fast or careful, shoots from
  far or up close, shoots each pair or waits for four, some play defense, some chase your missed shots). They spread out
  around the field, team up with their teammate, and park at the end.
- Every player drives **their own robot**: the Drive Competition's drivetrain settings (speed, acceleration, braking, size, ...) and the robot CAD picked under **Robot & online** (also used in Solo). Others see your CAD if they have the same robot installed, otherwise the team CAD.
- Robots **bump and shove each other** like on a real field.
- When the match ends the results stay up. Press **Play again** (or **Enter**, or **Start** on a gamepad) for another
  round. Once every player in the lobby has pressed it, you're back in the lobby: the bots leave, new players can join
  the empty spots, and the next match starts after the same wait as the first one (or right away with **Start now with
  bots**). Not playing again? Press **Leave**.
- If someone leaves during a match, a bot takes over their robot. If the host leaves, the match keeps going.
- **Leave** (or switching back to **Solo**) takes you out of the lobby. **Reset robot** doesn't work in a match.
- **New match** (or **C**, or **Start** on a gamepad): after a match it's the same as **Play again**. If it's only you
  and bots, it also ends a match early and takes you back to the lobby to wait for a new one. When other people are
  playing it's greyed out until the match ends (it can't restart their match).

**Server:** multiplayer only uses the Seattle Solvers server, which is built in, so it works right away (there's no
setting to change it). If the server can't be reached, Multiplayer still works: it's you and three bots. To stop
SolversScope from counting you as online, untick **Count me as online** under **Robot & online**.

<a id="leaderboard"></a>

### Leaderboard

Every multiplayer match you play from start to finish is added to your stats. There are two separate leaderboards:
**🤖 Solo** for matches with only you and bots, and **👥 Multiplayer** for matches where at least one other person
played. Pick one with the buttons under your account. Your stats and ranks there are for that board only. Open the
**🏆 Leaderboard** tab with the button in the Play panel, from New Tab, or with **Alt+R**.

- **Account:** type a username and press **Create account**. That's all it asks for. Nobody else can have the exact
  same name. Until you make one, your matches still count and you show as **Unknown user**. Your account lives on this
  computer, so you can't sign in to it from another one. **Change name** renames it.
- **Your stats** (top of the tab): your totals, averages and bests, each with where you rank among all players
  ("Top 12% · #3 of 25"). Click a card to see that leaderboard.
- **Leaderboards:** pick a stat (wins, points contributed, best match, win rate, CELL hits, accuracy, HIVE TIPs, ...).
  Your row is highlighted, even if you're outside the top 50. Win rate, averages and accuracy only rank you after a few
  matches or shots.
- **Points contributed** = your own park points + your share of your alliance's HIVE points (by your CELL hits) + an
  even share of its GARDEN points.
- A match doesn't count if you joined partway through, left early, or ended it with **New match**. Matches played
  offline wait on your computer and upload the next time the server can be reached.

<a id="ask"></a>

## Ask about a run (Ask)

Click **+** → **Ask** (or press **Alt+A**) and type a question. It can be about anything: general questions, robotics,
help with code, FTC rules ("How many points is a HIVE tip worth?"), the open log ("When did we miss?") or SolversScope
("How do I compare two runs?").

- **Clear chat** erases the chat. Chats are never saved: closing the window or quitting SolversScope erases them too.
- **The model** comes with SolversScope: it is already inside the Mac app, and the Windows installer adds it when both
  `SolversScope-Windows-model` files are in the same folder as the installer. If Ask says it is missing on Windows, press
  **Choose the model file…** and choose either of those two files (keep them in one folder); SolversScope joins them. Ask never downloads anything.
- **FTC questions:** Ask searches a library that comes with SolversScope: this season's rules in our own words (from manual
  version TU15, December 24, 2026), FTC Docs, the SDK's sample code, motor and sensor numbers,
  software teams use (Pedro Pathing, Road Runner, SolversLib, FTC Dashboard, Limelight and more), Java for FTC,
  Game Manual 0 (building, wiring and mechanisms) and WPILib's pages on control theory. Under the answer,
  **It read** lists the rules it used. The manual changes during the season and the model can misread a rule, so look
  the rule up in the current manual before you rely on it.
- **Give it your own files:** drag robot code, notes or PDFs into the **Drop files here** box (or press **Choose files…**), then
  ask, such as "What does my Launcher class do?". A whole folder works, such as your `teamcode` folder. Untick a file to stop
  Ask reading it, or press **✕** to remove it; your own copy isn't touched. The files stay on this computer, and are there next
  time. Ask reads the parts that fit your question, not a whole long file at once, so name the file or ask about one thing.
  Drop a newer copy to replace one: it doesn't notice when you change the original. Word files need saving as a PDF first,
  and it can't read pictures or scanned pages.
- **Add official manual…** lets Ask search FIRST's exact words too. Get the Competition Manual PDF from FIRST,
  press the button and choose the file. It stays on your computer. Do it again after a Team Update.
- **General facts:** for questions about history, science, places, people and so on, Ask first looks in an offline Wikipedia
  that comes with SolversScope: about half of each of Wikipedia's top articles, without the ones that aren't suitable for school.
  **It read** lists the articles. It is a copy from December 2026, so it doesn't know anything newer.
- **How did the run go?** With a log open, ask "What went wrong in this run?" or "How did the auto go?". SolversScope goes through the
  whole log first (battery, loop time, shots, flywheel, path, HIVE tips and error messages) and Ask tells you what stands out.
- **Spelling:** a misspelled FTC word ("pnuematics") is still looked up.
- **Follow-up questions** work: "How long can you pin a robot?", then "What is the penalty for it?".
- **It checks itself:** if an answer about the rules has a number or rule that wasn't in what Ask read, it answers again. If the number is still
  there, a note under the answer says to check it in the manual. It can't catch every mistake.
- **Math:** SolversScope works out sums, unit conversions ("450 mm in inches"), wheel speeds, encoder ticks, gear ratios and days itself, and corrects wrong sums that it
  can spot in an answer. Still check homework.
- **School-appropriate:** Ask turns down inappropriate questions and removes inappropriate answers. Homework is fine. The
  filter can make mistakes: if it stops a normal question, ask it another way. Nothing it stops is saved or reported.
- **Click a time** in an answer to jump there on the timeline.
- **Whose model it is:** SolversScope runs Granite 4.2, an open model by IBM (Apache 2.0 license).
- **Robot code:** ask for a TeleOp or an auto ("Write a TeleOp with mecanum drive and a claw"). Ask starts from programs that are known to compile, checks its own code for names that the FTC SDK doesn't have, and fixes what it finds. Still build it in Android Studio, change the names to yours and test with the wheels off the ground.
- **It thinks when it needs to:** easy questions are answered right away. For harder ones Ask works the answer out first, which can take up to a minute.
- **Check it:** it is a small AI model and it makes mistakes. Open **Looked up** under an answer to see the data it used,
  and look at the log yourself before changing anything on the robot.
- General answers come from the offline Wikipedia and from what the model learned in training, so it doesn't know recent news,
  and facts can still be wrong.
- It runs on your computer and can only read the open log, this guide, the FTC library, the offline Wikipedia and the files you gave it. It can't open other files, change anything or use the
  internet.
- **It is sealed off.** macOS or Windows blocks the model from the internet, your files, other apps and the clipboard before
  it reads anything. It sees only your question and what SolversScope looks up for it.
- It needs a Mac with an Apple chip or a 64-bit Windows PC, with 8 GB of memory or more (16 GB is better). On Windows it
  uses the graphics card when it can, and the processor (slower) when it can't.

<a id="report"></a>

## Save a report

To share results with the team, use the **Telemetry** tab (📟):

1. Press **● Record**, play the part of the run you care about, then press it again to stop. (Skip this to report the
   whole log.)
2. Press **⬇ Download .md** and choose where to save it.

The report includes the Auto Check results when the log is a sim run.

<a id="help"></a>

## Something looks wrong

| What you see                               | What to do                                                                                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A plain gray robot instead of ours         | SolversScope asks you to **choose your robot's CAD** (a `.glb` file). Pick it once and it's remembered. "Use Default Robot" is fine too.                                                                            |
| The HIVEs don't tip                        | The installer has the tipping HIVE models built in. Running from source? Check that `lite/static/bundledAssets` has `Robot_BioBuzzHiveRed` and `Blue`, or rebuild them with the robot code's `make_field_model.py`. |
| A field shows "No run here yet"            | Press **Choose run…** under it and pick one or more logs.                                                                                                                                                           |
| I only want the plain app                  | View → **Plain Mode**. Untick it to get the SolversScope tabs back.                                                                                                                                                 |
| The app is light instead of black and gold | App → Preferences → Theme → **Black & Gold**.                                                                                                                                                                       |
| Nothing happens when I press play          | Click the timeline first, or open a log (File → Open Log(s)…).                                                                                                                                                      |
| Ask says the model is missing (Windows)    | In Ask, press **Choose the model file…** and choose either `SolversScope-Windows-model` file (keep both in one folder).                                                                                             |
| Something else                             | Ask in the software channel, with a screenshot.                                                                                                                                                                     |

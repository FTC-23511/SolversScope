# SolversScope Setup Guide

This guide takes you from a blank computer to watching your own robot, with your own CAD, running your own code, in
SolversScope. Do the parts in order. Each part ends with a **check** so you know it worked before you go on.

**Parts:**
[1. What you need](#1-what-you-need) ·
[2. Install and start SolversScope](#2-install-and-start-solversscope) ·
[3. Add your robot's CAD](#3-add-your-robots-cad) ·
[4. The field](#4-the-field) ·
[5. Get your code's data into SolversScope](#5-get-your-codes-data-into-solversscope) ·
[6. Draw your robot on the field](#6-draw-your-robot-on-the-field) ·
[7. Fix common problems](#7-fix-common-problems)

For what each tab does after you are set up, see the [user guide](www/guide/guide.md) (in the app: **Help → How to Use
SolversScope**, or **F1**).

---

## 1. What you need

| You need                  | Why                                                                      |
| ------------------------- | ------------------------------------------------------------------------ |
| **Node.js** (LTS)         | Only to run from source. The installer needs nothing.                    |
| **Git**                   | Only to run from source: downloads the SolversScope code.                |
| Your **robot code**       | The thing that makes the data SolversScope shows.                        |
| Your **robot's CAD**      | So you see _your_ robot, not a gray box. Optional, but worth doing.      |

You do **not** need a robot to use SolversScope. You can use a log file or our robot-code simulator.

---

## 2. Install and start SolversScope

**Easiest: use the installer.** Every field, robot model and layout is already inside it.

Download them from the [Releases page](https://github.com/FTC-23511/SolversScope/releases/latest).

- **Mac (Apple Silicon: M1 or newer, not Intel):** download `SolversScope-Mac.dmg` **and** `SolversScope-Mac.002.dmgpart` into one folder, open the `.dmg` and drag SolversScope to **Applications**. The first
  time, macOS blocks it: double-click it and close the warning, then go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**.
- **Windows:** download `SolversScope-Windows.exe` and both `SolversScope-Windows-model` files into one folder, then run the `.exe`. If SmartScreen warns, click **More info**, then **Run anyway**.

After that, SolversScope updates itself: new versions download in the background and start the next time you open it.

**To change the code, run from source instead.** Do this once per computer, one command at a time. It also needs
**Node.js** and **Git** from the table above.

```bash
git clone https://github.com/FTC-23511/SolversScope.git
cd SolversScope
npm install        # installs dependencies and copies the committed assets (takes a few minutes)
npm run ask:engine # gets the libraries the Ask tab needs
npm run compile    # builds the app
npm start          # opens SolversScope
```

The official FTC field and the tipping-HIVE sim field are FIRST CAD and are not in git. Copy the
`lite/static/bundledAssets` folder from a teammate's computer into yours before `npm start`.

Ask's offline Wikipedia, `data/data.db`, is not in git either: copy the `data` folder the same way. Ask works
without it, but gets more general facts wrong.

After the first time, you only need `npm start`. If someone pushed an update, run `git pull`, then `npm run compile`,
then `npm start`.

**If you use Node through NVM on a Mac** and the terminal says `npm: command not found`, add Node to your path first
(the version number in your folder may differ):

```bash
export PATH="$HOME/.nvm/versions/node/<your version>/bin:$PATH"
```

**Build your own installer:** see the README ("Build the installers").

**Mac only:** if macOS says SolversScope "quit unexpectedly" when you open a copy you built yourself, run this once:

```bash
codesign --force --deep --sign - /Applications/SolversScope.app && xattr -cr /Applications/SolversScope.app
```

> **Check:** a black and gold window opens. If the window is light, go to **App → Preferences → Theme → Black & Gold**.

**Two settings worth knowing now:**

- **View → Plain Mode** hides the Seattle Solvers sim tabs (Auto Check, Shot Lab, Drive Sim, Drive Competition, Ask, and so on) and gives you
  the standard viewer. Turn it off to get them back.
- SolversScope works **offline** and never sends your logs anywhere. It goes online only for Drive Competition (multiplayer,
  the online count and the leaderboard), a one-time anonymous user count, and the video tool it offers to download. See
  [`PRIVACY.md`](PRIVACY.md).

---

## 3. Add your robot's CAD

SolversScope draws your robot from a **`.glb`** file (a 3D model in "glTF binary" format). You export your CAD, add it
once, and SolversScope remembers it.

### 3a. Export your CAD to `.glb`

Pick the path that matches the CAD program you use.

**Onshape (recommended path):**

1. In Onshape, right-click your main assembly → **Export...**.
2. Set the format to **STEP** and click **Export**. Wait for the download (a few minutes).
3. Download **CAD Assistant** (free, from opencascade.com) and open the STEP file in it. Wait for it to load.
4. Click the **Save** icon, choose a location, and change the format dropdown to **glb**.
5. Click the **gear icon** and turn on **Merge faces within the same part**. This keeps the file small.
6. Click **Save** and wait for it to finish.

Do not use Onshape's own glTF export. It makes very large files that are slow to load.

**Fusion 360 or SolidWorks:** export glTF/GLB if your version has it. If not, export STEP and follow steps 3 to 6
above.

**Tips for a good model:**

- Remove tiny parts (screws, nuts, wires) before exporting. A model under about 300,000 triangles loads fast.
- Export the robot **at the origin**, with the **front of the robot pointing along the model's +X direction** and
  the **bottom on the floor**. You can fix small mistakes in step 3c.
- If you want the turret, hood or arm to **move** with your code, export those as separate files. This is advanced, see
  [3d](#3d-moving-parts-turret-hood-intake-arms).

### 3b. Add the `.glb` to SolversScope

Use whichever of these is easiest:

- **First time you open a robot-code sim log:** if your robot is drawn as a plain gray model, SolversScope asks _"No
  robot CAD found"_. Click **Choose CAD…** and pick your `.glb`. It is copied into your assets folder and remembered.
  (Tick **Don't ask again** only if you never want this prompt.)
- **Any time:** **File → Import Robot CAD…**, then drop your `.glb` on the dialog or click **Browse**.

> **Check:** open the **3D Field** tab. In the robot dropdown you can pick your robot by name, and it appears on the
> field. At this point it is **one solid piece**: it drives around, but the turret, hood and intake do not move. To make
> them move, see [3d](#3d-moving-parts-turret-hood-intake-arms).

### 3c. Fix the position and rotation

A new model is imported with a 90 degree rotation about X (CAD programs use Y up, SolversScope uses Z up). If your
robot is sideways, tilted, or floating, edit its `config.json`:

1. **App → Show Assets Folder** (on Windows this is `%APPDATA%\SolversScope\userAssets`, on Mac it is
   `~/Library/Application Support/SolversScope/userAssets`).
2. Open your robot's folder (it is named `Robot_<your name>`) and open `config.json`.
3. Change `rotations` and `position`, **save**, then restart SolversScope. Fix **rotation first, then position**,
   because the rotation is applied first. Do it by trial and error: change one number, check the 3D view, repeat.

```json
{
  "name": "My Robot",
  "isFTC": true,
  "disableSimplification": true,
  "rotations": [{ "axis": "x", "degrees": 90 }],
  "position": [0, 0, 0],
  "cameras": [],
  "components": []
}
```

| Field                   | What it does                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `name`                  | The name shown in the robot dropdown. Must be unique.                                                |
| `isFTC`                 | Keep `true`. Puts the robot on FTC fields.                                                           |
| `rotations`             | A list of turns, applied in order. Each is an `axis` (`x`, `y`, `z`) and `degrees`.                  |
| `position`              | Shift in **meters** `[x, y, z]`, applied after the rotation. Lower the robot with a negative `z`.    |
| `disableSimplification` | `true` stops SolversScope from removing small parts to save speed. Keep it on for FTC robots.        |
| `cameras`               | Fixed camera views from the robot. Leave empty at first.                                             |

**How to tell it is right:** put the robot on the **Axes** 3D field (it shows the field origin). The robot's center
should sit on the origin, its wheels on the floor, and the **front** of the robot along the +X axis (the red line).

### 3d. Moving parts (turret, hood, intake, arms)

**A model you drag in is one solid piece.** It moves around the field with the robot's pose, but the turret, hood,
intake and arms stay frozen where they were in your CAD, and the wheels do not spin. To make a part move, you turn it
into a **component**. Do this **after** parts 3a to 3c work, because it takes real time.

Our team robot (`Robot_BioBuzzCad`, included in the installer) is the working example. It has a body plus four components: the **turret** (with
everything that rotates with it), the **hood**, the **intake arm**, and the **pollinator arm**. Copy its layout from
the `Robot_BioBuzzCad` folder in the robot repo's `TeamCode/src/test/java/org/firstinspires/ftc/teamcode/sim/solversscope` folder.

**Terms:**

- **Component:** a part with its own `.glb` that moves relative to the robot body.
- **Pivot:** the point a part turns around (the center of the turret's axle, the hood's hinge, and so on).
- **Robot frame:** the numbers every component uses. Meters, origin on the floor under the robot's center, **+X toward
  the front (the intake), +Y to the left, +Z up**.

**Step 1: split your CAD into files.**

| File          | Contains                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------- |
| `model.glb`   | Everything fixed to the chassis, and **none** of the moving parts.                                          |
| `model_0.glb` | First moving part, with everything that moves with it (the turret plus the launcher mounted on it).         |
| `model_1.glb` | Second moving part (for example the hood), and so on: `model_2.glb`, `model_3.glb`, …                       |

Rules that prevent most mistakes:

- A part that rides on another moving part goes **in that part's file** (the flywheel moves with the turret, so it is in
  the turret's file), unless it also moves by itself, like the hood. Parts are numbered by the order you list them in
  `config.json`, and that order never changes.
- **Every file is exported in the same robot frame as the body**, with the part left in its resting position. Do not
  recenter a part on its own pivot. SolversScope moves the pivot for you in step 2.
- Remove a moving part from `model.glb` completely, or you will see two copies of it.

For a CAD file that is not already split, the easiest way is to export one glTF of the whole robot, then split it by part
in **Blender** (select the parts, export the selection as `.glb`). Our `make_cad_model.py` does this with a script,
`blender --background --python make_cad_model.py -- Solvers.gltf Robot_BioBuzzCad`, and is a good template.

**Step 2: list each part in `config.json`.** Add one entry to `components` per part, **in the same order as the
files**: the first entry is `model_0.glb`, the second is `model_1.glb`, and so on.

```json
"components": [
  { "zeroedRotations": [], "zeroedPosition": [0.003861, 0.0, -0.25908] },
  { "zeroedRotations": [], "zeroedPosition": [-0.048362, 0.0, -0.320015] }
]
```

`zeroedPosition` is how SolversScope moves the part so its **pivot sits on the origin** (the number is **minus** the pivot's
position, in meters). That is what lets your code say "rotate this part by 30 degrees" without knowing where it sits.
Our turret pivots at 0.152 in behind the robot's center and 10.2 in up, which is why its entry is `[0.003861, 0, -0.25908]`
(0.152 in is 0.003861 m, and 10.2 in is 0.25908 m). `zeroedRotations` is only needed if a part's turning axis is not
one of the model's axes. Most parts leave it empty.

**Step 3: check each part, one at a time.** Do not skip this: it is much faster than debugging a finished robot.

1. Have your code (or a short test) log a **zeroed** pose for each part, as a `Pose3d[]` with one entry per component
   (all zeros).
2. Select that array as the **component poses** in the 3D Field tab, and switch the field to **Axes**.
3. The parts should sit exactly where they do on your robot. If a part sits in the wrong place, its
   `zeroedPosition` is wrong. Fix it, restart SolversScope, and look again.
4. Now log a small rotation for one part (for example 30 degrees of yaw for the turret). It should turn **around its own
   axle**. If it swings around some other point, the `zeroedPosition` pivot is wrong.

**Step 4: log the real poses from your code.** For each part, log a `Pose3d` at its **pivot** (in the robot frame above)
with the rotation your mechanism is at right now. Log them all together as one `Pose3d[]`, **in the same order as the
`components`**. Our sim logs this array as `RealOutputs/Field/RobotComponents`.

| Part                     | Where to put the pivot pose                       | Rotation to log                                                    |
| ------------------------ | ------------------------------------------------- | ------------------------------------------------------------------ |
| Turret (`model_0`)       | On the turret's vertical axle, at any height on it | `Rotation3d(0, 0, turretYaw)` (turns left when positive)           |
| Hood (`model_1`)         | On the flywheel axle, which **turns with** the turret | `Rotation3d(0, hoodAngle, turretYaw)`                           |
| Intake arm (`model_2`)   | On the arm's shaft                                | `Rotation3d(0, pitch, 0)` (positive lowers the rollers)            |
| Pollinator arm (`model_3`) | On the arm's shaft                              | `Rotation3d(0, pitch, 0)` (positive lowers the far end)            |

(If the Pose3d type is new to you, it is a position `x, y, z` in meters plus a `Rotation3d(roll, pitch, yaw)` in radians,
from the AdvantageKit/WPILib geometry classes your logging library provides.)

**Step 5: show them in SolversScope.** In the 3D Field tab, drag the `Pose3d[]` field onto the **Robot components**
(component poses) slot. If you added the components but nothing moves, the array is empty, in the wrong order, or not
selected.

> **Important, how the real robot and the sim differ:** the sim logs `Field/RobotComponents` from the **sim's model of the
> mechanisms**, using the constants `BioBuzzSimConfig.MODEL_*` (turret pivot 10.2 in up, hood hinge 2.056 in ahead of the
> turret axis and 12.599 in up, intake and pollinator pivots, and so on). Your CAD pivots **must match those constants**, or
> the parts turn around the wrong point. A **real robot log** has no such array unless your robot code also logs one. To
> see the turret and hood move on a real log, add the `Pose3d[]` logging in step 4 to the robot code, using the turret and
> hood **encoder angles**.

**Wheels:** wheels spin only if each wheel is its own component and your code logs a pose for it (a rotation about the
axle). Most teams skip this, because the body moving already shows the drive.

**Do not move pieces with the CAD.** Balls, shots and the intake mouth come from the sim's physics and its constants,
not from the CAD. The CAD only decides what is drawn. If the picture and the numbers disagree (a ball leaves from a
spot that is not the launcher), fix the sim constant or the CAD pivot, whichever is wrong.

The long reference for this is `docs/docs/more-features/custom-assets/index.md`, under "Articulated Components".

### 3e. Keep CAD with your robot code (optional, recommended for teams)

So everyone gets the same model without copying files, put the `Robot_<name>` folder in your robot-code repository, then
on each computer choose **App → Use Custom Assets Folder** and pick the **parent** folder that holds it. Updating the
CAD is then just a `git pull`.

---

## 4. The field

You do nothing for the fields. The official 2026-2027 FTC field and the tipping-HIVE sim field are inside the installer
and SolversScope uses them automatically. They come from FIRST's CAD and are **not** stored in git, so never commit them
(in a source checkout they live in `lite/static/bundledAssets/`).

Check **App → Asset Download Status...** if a field is missing. The 3D Field tab's field dropdown lists every field it
found.

**Tipping HIVEs (Seattle Solvers sim only):** the sim field with HIVE bars that tip is also built in, so robot-code
sim runs show the HIVEs tipping with nothing to set up. (To rebuild that field after the robot repo changes, run
`python3 make_field_model.py`, which is in the robot repo's `TeamCode/src/test/java/org/firstinspires/ftc/teamcode/sim/solversscope` folder.
It writes a `userAssets` folder: copy the three `Field3d_` / `Robot_` folders it made into SolversScope's
`userAssets` folder or `lite/static/bundledAssets/`, then restart.)

---

## 5. Get your code's data into SolversScope

SolversScope draws whatever your robot code **logs**. There are three ways to get data in. Start with **5A**, since it
needs no robot.

### 5A. Run your code in the simulator (no robot needed)

Our robot repository can run the real autos on a simulated field and write a log (`.rlog`). This is the fastest way to
see your code.

1. Open a terminal in the **robot code repository**.
2. Run one auto:

   ```bash
   ./gradlew :TeamCode:simAuto -Pauto=AutoMax          # Mac / Linux
   ./gradlew.bat :TeamCode:simAuto -Pauto=AutoMax      # Windows
   ```

   Change `AutoMax` to the auto you want (`AutoMaxBlue`, `AutoPro`, and so on). The first run builds the code, which can
   take a couple of minutes.
3. **If SolversScope is already open**, the log opens in it by itself and starts playing from the auto's START.
   Otherwise open it yourself: **File → Open Log(s)…** (Ctrl+O) and pick the file in
   `<robot repo>/TeamCode/build/sim/` (for example `AutoMax.rlog`).
4. The first time, if your robot is a gray model, choose your CAD (step 3b).

SolversScope automatically adds the Seattle Solvers sim tabs for these logs: **3D Field**, **Auto Check** (re-flies every
shot with real-world error), and graphs.

**Run and compare autos from inside SolversScope:** add a **Multisim** tab (**+** → Multisim), press **▶ Run autos…**,
tick up to three autos (or the same auto on two branches), and press **Run**. They play side by side.

**In Android Studio:** the green arrow next to a method in `RunAutos.java` does the same thing as `simAuto`.

> **What the sim is:** your real OpModes run on a computer against a model of the field. It is a **perfect robot** until
> you turn on shooter error. It tells you whether the code's logic and routes work, not exactly how the real robot
> will behave. Auto Check adds real-world error so you can see how many shots to expect in a match.
>
> **The sim also changes a few constants** so the exact-geometry sim matches the real robot: the rear and our FLOWER
> offsets are set to zero, and the far-side PRESET shot is replaced with the solved shot. Keep that in mind when sim and
> robot results disagree.

### 5B. Open a log from a real robot

If your robot code records a log, copy the file to your computer and open it: **File → Open Log(s)…**. SolversScope
reads these FTC-friendly formats:

| Format                   | Where it comes from                                                      |
| ------------------------ | ------------------------------------------------------------------------ |
| **RLOG** (`.rlog`)       | PsiKit (an AdvantageKit-style logging library for FTC). Our sim writes this. |
| **WPILOG**               | Koala Log, FateWeaver and others.                                        |
| **Road Runner** (`.log`) | Road Runner's log files.                                                 |
| **REVLOG, CSV**          | REV Hub logs, and any spreadsheet export.                                |

Open the file, then add fields to graphs and views by **dragging them from the left sidebar**. Everything your code
logged shows up in that list.

### 5C. Watch a live robot

1. Connect your laptop to the robot's Wi-Fi.
2. **App → Preferences** and set the **Robot Address** (for FTC Dashboard this is the Control Hub's IP, usually
   `192.168.43.1`).
3. **File → Connect to Robot** and pick the live source your code uses (**FTC Dashboard** or **RLOG Server**).
4. The window title says "Searching" until it connects, then data streams in. The red arrow button locks the view to
   the live time; click it to scroll back through what you already recorded.

> **Competition rule R704:** do not run FTC Dashboard or any live telemetry over Wi-Fi at competitions. Use a live
> connection for **practice only**. At competition, record a log and open it afterward.

---

## 6. Draw your robot on the field

SolversScope needs a **pose** (x, y, heading) from your code to know where to put the robot. If you ran the Seattle
Solvers sim (5A), this is already set up for you. For your own code or logs:

1. Open a log, then open a **3D Field** (or **2D Field**) tab.
2. Drag your robot's **pose** field from the left sidebar onto the tab's **Robot** list. (A 2D pose is x, y, heading.
   A 3D pose also has height and tilt.)
3. In the tab's dropdowns, pick your **robot** (from step 3) and the **field** (the 2026-2027 FTC field).
4. **Coordinate system:** FTC fields use the standard FTC coordinates by default (center of the field is 0,0, with the
   field turned the FTC way). Pedro Pathing and Road Runner poses usually need a conversion. If the robot appears in
   the wrong spot or mirrored, open the tab's settings and change the coordinate system. See
   `docs/docs/more-features/coordinate-systems.md`.
5. Check the **units**. SolversScope draws in meters. If your pose is in inches, set the field's unit option so the
   numbers are converted, or the robot will look tiny or far away.

> **Check:** press play. The robot should drive where it drove in real life, facing the way it was facing. If it drives
> backward or sideways, the heading offset or the coordinate system is wrong.

---

## 7. Fix common problems

| What you see                                | What to do                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `npm: command not found`                    | Install Node.js, or add it to your path (see part 2).                                                        |
| `npm install` fails, or a field is missing  | Installer: reinstall it. Source: check `lite/static/bundledAssets`, then **App → Asset Download Status...**.                   |
| Robot is a plain gray model                 | Add your CAD (part 3b). **Use Default Robot** is fine if you do not have a `.glb`.                           |
| Robot is sideways, tilted, or floating      | Edit `rotations` and `position` in `config.json` (part 3c), then restart.                                    |
| Robot is huge or tiny                       | The model is in the wrong units. Export in meters, or scale it in your CAD program before exporting.         |
| Robot is in the wrong place or mirrored     | Check the pose field, its units, and the coordinate system (part 6).                                         |
| Nothing happens when you press play         | Click the timeline first, or make sure a log is open (**File → Open Log(s)…**).                              |
| HIVEs do not tip                            | Installer: reinstall it. Source: check that `lite/static/bundledAssets` has the HIVE models (part 4).        |
| Ask says the model is missing (Windows)     | In Ask, press **Choose the model file…** and choose either `SolversScope-Windows-model` file (keep both in one folder). |
| Ask says "The model stopped" (Windows)      | Versions 1.2.0 and 1.2.1 have a bug: install 1.2.2 or newer. Otherwise close some programs and ask again.    |
| `simAuto` does not open the log             | Open SolversScope **first**, then run `simAuto` again, or open the `.rlog` by hand.                          |
| A field shows "No run here yet"             | Press **Choose run…** under that field and pick a log.                                                       |
| Live connection stays on "Searching"        | Check the Wi-Fi, the robot address, and that your code is actually streaming.                                |
| Something else                              | Ask in the software channel with a screenshot.                                                               |

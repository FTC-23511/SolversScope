# SolversScope

**SolversScope** is a robot diagnostics, log review/analysis, and simulation data visualization application
custom-developed and maintained by **FTC Team 23511 Seattle Solvers**. It reads logs in WPILOG, Hoot (CTRE), REVLOG
(REV Robotics), Road Runner, CSV, NI DS log, and RLOG file formats, plus live robot data using NT4, Phoenix, RLOG, or
FTC Dashboard streaming.

Features:
- 6-DoF rigid body physics engine with stochastic error models and non-linear impulse bouncing
- Drive Sim: runs your own TeleOp code on a simulated robot (motors, gears, sensors, battery) on the 3D field, with a real controller
- Drive Competition, a driving game with bots and online matches: **WASD** (move), **← →** (turn), **Space** (shoot), **Shift** or **X** (intake)
- Ask: answers questions about the open log, FTC rules or anything else with an AI model that runs on your computer, without internet, and looks up general facts in an offline Wikipedia
- Shot Lab, Auto Check, Telemetry reports, Multisim run comparison, Camera POV
- Flexible graphs and charts, 2D and 3D field views with the Seattle Solvers CAD robot
- Synchronized match video, joystick views, swerve vectors, console review, log statistics
- Export to CSV and WPILOG

---

## Install (nothing else to set up)

Every field, robot model, layout and texture is inside the installer. Open it and go.

| Computer | File | First launch |
| -------- | ---- | ------------ |
| **Mac** (Apple Silicon: M1 or newer, macOS 13 or newer; not Intel Macs) | [**SolversScope-Mac.dmg**](https://github.com/FTC-23511/SolversScope/releases/latest/download/SolversScope-Mac.dmg) and [**SolversScope-Mac.002.dmgpart**](https://github.com/FTC-23511/SolversScope/releases/latest/download/SolversScope-Mac.002.dmgpart) | Put both in the same folder, open the `.dmg` and drag SolversScope to **Applications**. The first time, macOS blocks it because it is not notarized: double-click it and close the warning, then go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**. |
| **Windows** (64-bit) | [**SolversScope-Windows.exe**](https://github.com/FTC-23511/SolversScope/releases/latest/download/SolversScope-Windows.exe), [**model part 1**](https://github.com/FTC-23511/SolversScope/releases/latest/download/SolversScope-Windows-model.part1) and [**model part 2**](https://github.com/FTC-23511/SolversScope/releases/latest/download/SolversScope-Windows-model.part2) | Put all three in the same folder and run the `.exe`. If SmartScreen warns, click **More info**, then **Run anyway** (it is not code-signed). It installs for your user only; no admin rights needed. |

The extra files carry the 3 GB model for the **Ask** tab (GitHub limits each file to 2 GB). After installing you can delete the downloads. Ask needs 8 GB of memory or more.

You do not need a robot. Open a log file, or drive in Drive Competition.

The installer includes the Seattle Solvers robot CAD. To use a different robot, choose **File → Import Robot CAD…** (see [`setup.md`](setup.md), part 3).

All downloads, with release notes, are on the [Releases page](https://github.com/FTC-23511/SolversScope/releases). After you install it, SolversScope [updates itself](#automatic-updates). For **Linux**, Vihaan ported SolversScope: get [the v1.1.0 AppImage](https://github.com/FTC-23511/SolversScope/releases/download/v1.1.0/SolversScope-Linux.AppImage) (it is older than the current Mac and Windows installers).

Needs more than the install:
- **Drive Competition multiplayer and the leaderboard:** an internet connection.
- **Drive Sim (your own TeleOp code):** a controller, your robot-code project and Android Studio on that computer.
- **Multisim and running autos from the app:** the team's robot-code repository checked out on that computer.

---

## Build and run from source

Needs **Node.js** (LTS) and **Git**.

```bash
npm install          # also copies the committed assets into lite/static/bundledAssets
npm run ask:engine   # the libraries the Ask tab runs its model with
npm run compile      # builds the app (Rolldown)
npm start            # opens SolversScope in development mode
```

From source, the Ask tab asks for its model once: press **Choose the model file…** and pick `SolversScope.gguf`, or
either `SolversScope-Windows-model` file with the other one in the same folder. For general facts it also uses the offline Wikipedia
in `data/data.db`, which is not in git (see "Build the installers"). Ask works without it, but gets more facts wrong.

The official FTC field, the tipping-HIVE sim field and the HIVE models are FIRST CAD. They are **not in git**: keep
them in `lite/static/bundledAssets/` (gitignored). `npm start` and the installers both read that folder.

### Build the installers

Build on a computer where `lite/static/bundledAssets/` is full. The build stops with a list of anything missing
(`tools/checkShippedAssets.cjs`), so an installer can never ship without its fields.

```bash
npx electron-builder build --mac dmg --arm64      # Mac DMG (Apple Silicon); signed ad hoc so it launches
npx electron-builder build --win nsis --x64       # Windows installer; on a Mac this needs Rosetta
```

The Windows installer also needs Microsoft's C++ runtime in `SolversScope/win-x64-runtime/` (`msvcp140.dll`, `vcruntime140.dll`,
`vcruntime140_1.dll` from Visual Studio's `VC\Redist` folder; the **Windows checks** action on GitHub saves them as a download).

Both need Ask's offline Wikipedia, `data/data.db` (not in git: copy it from a teammate, or build it). To build it,
download the newest `wikipedia_en_top_nopic` file from https://download.kiwix.org/zim/wikipedia/ (about 3 GB) and run
`npm run ask:wikipedia -- <that file>`. You can delete the download afterwards.

The Mac build also needs the model at `SolversScope/SolversScope.gguf` (copy it from a teammate, or from `Contents/Resources/SolversScope` in the installed app). Publish the DMG in
pieces (`hdiutil segment -segmentSize 1900m -o SolversScope-Mac <the dmg>`) and the model for Windows as
`split -b 1900m` pieces named `SolversScope-Windows-model.part1` / `.part2`.

Before publishing, upload the files to a draft release and run the **Installer check** action with the release's id. It installs
SolversScope on a Windows machine, opens every tab and asks Ask two questions. To also check that it updates itself, add both files of a test update
(`UPDATE_VERSION=<higher version> npm run update:pack`) to the draft, and delete them again before publishing.

### Automatic updates

Installed copies (Mac and Windows) update their own code. SolversScope looks for a newer version when it opens and every
hour, downloads it in the background (a few MB), and runs it the next time it opens. Users can't turn this off; all they
see is "SolversScope was updated to version …". If a version can't start on a computer, that computer goes back to the last one
that worked. This started with 1.3.0: anyone on 1.2.3 or older has to install once more by hand.

To send an update to everyone:

1. Raise `version` in `package.json`.
2. `npm run update:pack` compiles and signs the update into `dist/update/`.
3. Try it first, then run `npm run update:publish`. It reaches every open app within the hour, and there is no "undo": to
   fix a bad update, publish a higher version.

An update carries only `bundles/`, `www/` and `simRuntime/`. A new Electron or `node_modules` version, robot or field model, or Ask
engine or process needs new installers. `update:pack` notices and stops; then run `npm run update:base` and `npm run compile`, and
build and publish the installers **before** packing and publishing the update. Users of older installers then get a button that
opens the Releases page. Publish the update after every installer release too, so people who already have SolversScope get it.

Updates go on the `updates` pre-release on GitHub. Don't delete it or mark it as the latest release.

**The signing key** is `~/.config/solversscope/update-key.pem` on the release computer. Apps refuse any update it didn't sign.
Keep a private backup (a password manager, for example) and never put it in git or share it: whoever has it can run code on every
user's computer, and if it is lost, nobody can be updated without installing again.

`npm run test:update` checks the signing, unpacking and going-back rules.

---

Installers are written to `dist/`. Do not publish them publicly: they contain FIRST's field CAD.

If a locally built Mac copy says it "quit unexpectedly", run:

```bash
codesign --force --deep --sign - /Applications/SolversScope.app && xattr -cr /Applications/SolversScope.app
```

---

## Documentation

- [`CAPABILITIES.md`](CAPABILITIES.md): a plain list of everything SolversScope can do
- [`www/guide/guide.md`](www/guide/guide.md): the user guide for new members (in the app: **Help, How to Use SolversScope**, or **F1**)
- [`setup.md`](setup.md): add your robot's CAD, run your code's sim, fix common problems
- [`MCP_CINEMATIC_SHOTS.md`](MCP_CINEMATIC_SHOTS.md) and [`tools/solverscope-mcp/README.md`](tools/solverscope-mcp/README.md): render cinematic clips of replays with the SolversScope MCP server
- [`PRIVACY.md`](PRIVACY.md): what is (and isn't) sent online
- [`CONTRIBUTING.md`](CONTRIBUTING.md): how to contribute
- [`CLAUDE.md`](CLAUDE.md): developer guide to the code layout and conventions

## License

SolversScope is open source under the [GNU AGPL, version 3 or later](LICENSE). You may use, change and share it, but if you
share a changed version, or let people use one over a network, you must offer them its source code under the same license.

It is based on software by Littleton Robotics, whose BSD license notice is in [`LICENSE`](LICENSE) and must stay. Libraries,
the AI model and reference texts keep their own licenses, listed in [`licenses/`](licenses).

For questions, feedback, or support, contact FTC Team 23511 Seattle Solvers at **software@seattlesolvers.com**.

# CLAUDE.md - SolversScope

Robot log viewer, field visualizer and simulator for **FTC Team 23511 Seattle Solvers** (Electron, TypeScript, Three.js; based on an
upstream viewer whose license notice must stay). This page has the commands and the rules that must not be broken. **Before changing an
area, read its notes file**: they hold the reasons, numbers and traps.

| Working on                                                                            | Read                         |
| ------------------------------------------------------------------------------------- | ---------------------------- |
| Where code lives, physics files, constants, presets                                   | `notes/code-map.md`          |
| Installers, publishing, automatic updates, download count                             | `notes/releases.md`          |
| Anything that touches the network, user count, Supabase, leaderboard                  | `notes/privacy-online.md`    |
| Ask tab: model, seal, filter, FTC library, Wikipedia, exams                           | `notes/ask.md`               |
| Drive Competition, bots, multiplayer, HIVE solids, loose balls                        | `notes/drive-competition.md` |
| Drive Sim (runs the team's real OpModes)                                              | `notes/drive-sim.md`         |
| Auto Check, sim logs, robot repo's `simAuto`, live score, robot CAD                   | `notes/auto-check.md`        |
| Theme, 3D backdrop, field detail, Multisim, Camera POV, user guide, telemetry reports | `notes/ui.md`                |

When a feature changes, update its notes file, not this page.

## Commands

```bash
export PATH="/System/Volumes/Data/Users/brandon/.nvm/versions/node/v26.13.1/bin:$PATH"   # if node isn't found
npm install
npm run compile        # Rolldown
npm start              # shares your real SolversScope folder: add -- --user-data-dir=<folder> when testing
npm run format         # license headers + prettier (check-format only checks)
```

| Test                                                                        | Run after changing                                |
| --------------------------------------------------------------------------- | ------------------------------------------------- |
| `npm run test:sim`                                                          | `src/shared/physics/`                             |
| `npm run test:ask` (compile first)                                          | Ask's code                                        |
| `npm run test:ask-search` (seconds), then `test:ask-model`, `test:ask-exam` | Ask's prompts or lookups (arguments in the notes) |
| `npm run test:ask-sandbox`, **Windows checks** (GitHub)                     | the seal, Electron, Node or the engine            |
| `npm run test:mp` (needs internet)                                          | `src/hub/multiplayer/`                            |
| `npm run test:robotsim -- <robot project>`, `test:cad`                      | Drive Sim, CAD splitting                          |
| `npm run test:update`                                                       | `src/main/electron/update/`                       |

## Rules

**Privacy and network**

- The app works offline: no telemetry, no tracking. The only outside contacts are the one-time install count, the update check, and the
  team's two Supabase projects (multiplayer, leaderboard). Add no others, and never send log data.
- Ask contacts nothing, ever: no downloads, addresses or update checks. Its model only gets and gives text, its lookups are read-only,
  chats are never saved, and it doesn't run where it can't be locked down. Never add an exception.
- Never write an inappropriate word in code, tests, output or chat: the filter lists stay base64.

**Publishing**

- `npm run update:publish` reaches every user and can't be undone: only when the user asks. Publish a release only after the
  **Installer check** passes on its draft.
- Never commit, print or replace anything in `~/.config/solversscope/` (update key, GitHub token). Keep the update launcher tiny.
- In main-process code, find files with `INSTALLED_FILES`, never `__dirname` (it breaks only in updated apps), unless they are in
  `bundles/`, `www/` or `simRuntime/`.
- Never commit installers, FIRST's field CAD, or the text or PDF of FIRST's manual. Keep every file in `licenses/`.

**Code**

- Strict TypeScript. Every source file has the Littleton Robotics & Seattle Solvers header.
- Numbers measured on the robot or game pieces live only in `src/shared/physics/RobotConstants.ts`.
- `TabType` values are saved in layouts: never reorder them. `TabType.RobotSim` is Drive Sim, `TabType.DriveSim` is Drive Competition.
- Drive Sim has no built-in controls or robot behaviors, and never guesses a motor model.
- Raise `PROTOCOL` in `Online.ts` when multiplayer messages change. Never use `clientId` as a player id.
- Field frame in the sims: origin at the center, +X toward the blue wall, +Y away from the audience. Logged positions are converted
  with `simToLogTranslation`.

**Look and wording**

- Colors come from the tokens in `www/solvers-theme.css` (black and gold; canvases read them through `themeColors.ts`).
- Write for new members: one button that does the whole job, plain words. When buttons or wording change, update `www/guide/guide.md`.
- After a Team Update, edit `tools/ask/library/rules/` and `version.json`, then run `npm run ask:library`.

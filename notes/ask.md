# Ask tab (local model)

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
    file writes or user files, and it can't be undone. **No lock, no model:** the engine refuses to run where it can't be locked (Linux says why). Never add an
    exception.
  - **Windows seal** (`src/main/ask/windowsSeal.ts`): a running process can't lock itself, so `solversscopeSeal.ts` (utilityProcess) starts the same `solversscopeProcess.js`
    in a shipped `node.exe` born inside an AppContainer with no capabilities (no network, no user files), with child processes refused and a one-process
    job with every UI limit (clipboard, desktop). It talks only through its stdin/stdout pipes. `lockDown` refuses unless the token says it is in such a
    container. `sealedModel.ts` grants the container read access to the engine folder and the model, and restarts on the processor alone if the graphics
    driver ends the process before any answer. `solversscopeSeal.ts` runs in Electron, which refuses `koffi.view` (plain Node allows it, so the sandbox test can't notice): only the **Installer check** action tests Ask in the installed app. `npm run test:ask-sandbox-windows -- <engine folder> <model.gguf>` tries the ways out; run it (GitHub
    Actions → **Windows checks**, or push to `windows-test`) after touching the seal, Electron's version, Node's version or the engine.
    `npm run test:ask-sandbox -- <engine folder> <model.gguf>` tries about 27 ways out, each also run unlocked to prove the attempt itself works. Run it after touching the lock,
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
  - `codeCheck.ts` then checks the program without a compiler: names against `sdkNames.json` (from the SDK's own jars: `npm run ask:sdk -- <JDK bin> <jars>`, again when the
    SDK's version changes), undeclared variables and methods, decimals in an int. What it finds goes back to the model once (`FIX_PROGRAM`); the better of the two programs is shown.
    It must stay silent when unsure: `test:ask` runs it on every program in the library, which all compile. `npm run test:ask-programs` compiles what the model writes with the real compiler.
  - Rules answers (`factCheck.ts`): a number or rule number that isn't in what it read, the chat or the question has it answer once more, then a note says what to check. It can only
    tell that a number came from nowhere, not that the right number was used for the wrong thing.
    `fixSeason` corrects the season when the model calls it by an older year: change `SEASON` there for a new season. In the exams the second try never turned a wrong answer into a right one, so it is only a safeguard.
  - `spelling.ts` puts misspelled FTC words right for where to look only (`meant` in `AskChat.ask`); the model reads the question as typed. Only words on its list are ever put in.
  - Follow-ups (`isFollowUp` in `general.ts`) after an FTC question are searched together with the question before. A rule number that doesn't exist is answered as such (`unknownRules`).
  - "What went wrong?" / "How did it go?" (`runCheck.ts`): the app goes through the whole log and hands over the result as `check_run`. That name isn't in the model's list of functions, so the
    instructions (and every other answer) stay as they were.
  - `robotMath.ts` works out wheel speed, encoder ticks for a distance and gears when a question gives every number, next to `workOut`. It says nothing when a number could mean two things.
  - Letting the model choose from more search results was considered and not built: the search already finds the right section for nearly every exam question (`npm run test:ask-search`, seconds).
  - The model starts and reads its instructions at the first letter typed (`AskController.warmUp`).
  - A general question that found nothing in the FTC library goes on to Wikipedia, then the model's memory. Questions about rules or the user's robot never do (`isOurGame`).
  - `npm run test:ask-exam -- <engine> <model> [sets]` runs `test/ask/exam.json` on the real model (about 6 s a question: name only the sets you need while working). Compare with a run from before the change: scores swing by 1-2.
  - Engine files: `npm run ask:engine` fills `SolversScope/<os>-<arch>` (gitignored, required by the build check) from hash-pinned npm packages (plus Windows'
    `node.exe` from nodejs.org; Microsoft's C++ runtime DLLs go by hand in `SolversScope/win-x64-runtime`, see README), leaving out
    `llama-common` (it has downloaders) and refusing any library with networking code. The structs in `AskEngine.ts` must match that llama.cpp version's `llama.h`.
  - Tests: `npm run compile && npm run test:ask` (lookups, prompt safety, shipped process has no network code) and
    `npm run test:ask-model -- SolversScope/mac-arm64 <model.gguf> <sim log.rlog>` (real questions with answers worked out from the log; run it after changing prompts or lookups).

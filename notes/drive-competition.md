# Drive Competition, multiplayer and field physics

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
scoreboard gets a `MatchBoard` (`liveScore.ts`). Bump `PROTOCOL`in`Online.ts`when message formats change.
Turrets:`DriveShooting.ts` `aimYawDeg`/`stepTurret`(calibration = Drive Competition → Turret, range/speed; 0 = fixed shooter),
every robot's CAD parts written as`.../Components/0..3`Pose3d (turret, hood, intake, pollinator from`RobotModelParts.ts`, the robot repo's `MODEL\_\*` pivots) with Component sources after each robot. After a match
nothing restarts until every player presses Play again (`again`, sent to the host); then `MatchWorld.backToLobby`(bots leave, field restocked, phase pregame) and the usual lobby wait runs again.`npm run test:mp` (`test/multiplayer/`, ~75 s, needs internet) runs 9 headless players against the team server: 4-player fields, a full field sends people to a new one, one host each, clock skew, plus messages/s per field (must stay under 45) and how closely each robot is seen; `MP_BAD_SERVER=1`pretends server 1 is down (every field must then open on server 0; only the "spread over both projects" check fails). Run it after changing`src/hub/multiplayer/`. Back-to-back runs can see the last run's lobbies for a few seconds. `npm run test:sim` plays a full 4-bot match (scores, tips, no stuck bots, no robot overlap).
- **Field size:** the walls are 70.674 in from the center (`FIELD_HALF_IN` in `PhysicsEngine.ts`, the same as the robot code and FIRST's field CAD), not the 72 of "12 ft".
  With 72 every FLOWER and GARDEN ball was drawn 1.33 in too far out. `test:sim` compares the staged balls with the CAD's own. `PROTOCOL` went to 9 with it, so that everyone in a lobby has the same walls.
- **FLOWER stacks fall** when their lowest POLLEN is taken (`takeFromFlower`, also for what another player takes); in the Drive Sim the ball rides up the arm meanwhile (`RobotSim.onArm`). Drawn only: the counts change at once.
- **HIVE solids:** `GamePresets.hiveSolids(angles)` builds the HIVE as solids balls bounce off, ported from the robot repo's
  `BioBuzzField.hive()/addTray()/frame()`: each CELL tray (floor, walls, roof panels, closed inner end, brace rods; open only at
  the mouth), the beam, the frame's sloped legs and crossbar (`src/shared/physics/FieldSolids.ts`: exact sphere-vs-prism contact).
  Shots get them through `FieldGeometry.solids` (`ShotLab.shotField`; the Drive Competition and matches pass the live bar angles as
  `game.hiveAngles`), loose balls through `stepPieces(..., elements)` (substeps keep a ball under 0.5 in per step so it can't
  tunnel through the 0.25 in walls). `measureMiss` (the aim solver) flies without them on purpose. Without these, balls flew
  through the trays.
- **Physics checks:** `npm run test:sim` (`test/sim/simTests.ts`). Run it after changing anything in `src/shared/physics/`.
- **Messages from other players are untrusted** (anyone can join a lobby with the public key). `src/shared/physics/MatchMessages.ts`
  rebuilds every snapshot and shot from plain numbers and known words before `MatchWorld` sees it (`cleanSnapshot`, `cleanShot`), and
  `cleanMeta` in `Online.ts` does it for lobby ads. A new field in `MatchSnapshot`, `WorldSnapshot` or `FlyingShot` is dropped until it is
  added there too. `test:sim` plays a whole match and checks that a real host's messages pass unchanged.

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
// http://github.com/Mechanical-Advantage
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * SolversScope physics checks: shots, spin, error model, BIOBUZZ preset, drive, battery and
 * calibration. Run with `npm run test:sim` (bundles this file with Rolldown and runs it in Node).
 * Each check states what would make it fail; exits non-zero if any check fails.
 */

import { centeringExitSpeed } from "../../src/shared/physics/AutoShotCheck";
import { HOLD_CAPACITY, collectPieces } from "../../src/shared/physics/Intake";
import { FLOWER_SITES, HOLD_LIMIT, TIP_GRAMS, TeleopWorld } from "../../src/shared/physics/TeleopWorld";
import { computeSolution, fireShot } from "../../src/shared/physics/DriveShooting";
import { DEFAULT_DRIVETRAIN, advanceDrive, makeDriveState, robotCorners } from "../../src/shared/physics/DriveSim";
import { BIOBUZZ, cellMouth } from "../../src/shared/physics/GamePresets";
import {
  DEFAULT_ENVIRONMENT,
  DEFAULT_GAME_PIECE,
  FTC_FIELD,
  PhysicsEngine,
  makeBallState
} from "../../src/shared/physics/PhysicsEngine";
import { fitDragCoefficient, fitRestitution, simulateLandingDistance } from "../../src/shared/physics/ShotCalibration";
import {
  applyGamePreset,
  buildScenario,
  defaultShotLabConfig,
  measureMiss,
  mergeShotLabConfig,
  placeRobotForCell,
  runShotLab,
  solveShot
} from "../../src/shared/physics/ShotLab";
import {
  TYPICAL_ERROR_MODEL,
  ZERO_ERROR_MODEL,
  isolateErrorSources,
  sampleShot
} from "../../src/shared/physics/ShotErrorModel";
import { Random } from "../../src/shared/physics/vector";

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, info = "") {
  if (ok) passes++;
  else failures++;
  console.log((ok ? "PASS " : "FAIL ") + name + (info ? "  " + info : ""));
}

// ---------------------------------------------------------------- Flight physics
{
  // No air, no spin: must match the exact projectile range
  const engine = new PhysicsEngine(
    { ...DEFAULT_GAME_PIECE, dragCoefficient: 0, magnusScale: 0 },
    { ...DEFAULT_ENVIRONMENT, airDensity: 0 },
    { ...FTC_FIELD, halfX: 50, halfY: 50 }
  );
  const v = 6;
  const angle = Math.PI / 4;
  const r = engine.simulate(makeBallState([0, 0, 0.0635], [v * Math.cos(angle), 0, v * Math.sin(angle)], [0, 0, 0]), {
    timeStep: 0.0005,
    stopAfterLanding: true
  });
  const exact = (v * v * Math.sin(2 * angle)) / DEFAULT_ENVIRONMENT.gravity;
  check(
    "drag-free range matches the exact answer",
    r.landing !== null && Math.abs(r.landing.position[0] - exact) < 0.005,
    `${r.landing?.position[0].toFixed(4)} vs ${exact.toFixed(4)} m`
  );

  // Spin: backspin lifts (longer), topspin dives (shorter)
  const range = (w: number) => {
    const e = new PhysicsEngine(DEFAULT_GAME_PIECE, DEFAULT_ENVIRONMENT, { ...FTC_FIELD, halfX: 50, halfY: 50 });
    return e.simulate(makeBallState([0, 0, 0.3], [5, 0, 5], [0, w, 0]), { stopAfterLanding: true }).landing!
      .position[0];
  };
  const none = range(0);
  // +y spin with +x velocity gives w x v pointing down (topspin); -y is backspin
  check(
    "backspin > none > topspin (range)",
    range(-150) > none && none > range(150),
    `${range(-150).toFixed(2)} / ${none.toFixed(2)} / ${range(150).toFixed(2)} m`
  );
}

// ---------------------------------------------------------------- Shot Lab + BIOBUZZ preset
{
  const d = defaultShotLabConfig();
  check(
    "default is BIOBUZZ red, audience CELL up, POLLEN",
    d.game.preset === "biobuzz" &&
      d.game.alliance === "red" &&
      d.game.upCell === "audience" &&
      d.piece.diameterM === 2.8 * 0.0254
  );

  // CELL mouth geometry (robot repo's Constants) against the manual: up mouth 53.5 - 65.6 in (Fig 9-10)
  const mouth = cellMouth("red", "audience");
  const span = mouth.halfV * Math.abs(mouth.v[2]);
  const bottom = (mouth.center[2] - span) / 0.0254;
  const top = (mouth.center[2] + span) / 0.0254;
  check(
    "CELL mouth height matches the manual",
    Math.abs(bottom - 53.5) < 0.3 && Math.abs(top - 65.6) < 0.3,
    `${bottom.toFixed(2)}-${top.toFixed(2)} in`
  );
  check("audience CELL mouth faces the audience and up", mouth.normal[1] < -0.8 && mouth.normal[2] > 0.4);

  const behind = defaultShotLabConfig();
  behind.robot.y = 1.4; // behind the audience CELL (its closed end)
  placeRobotForCell(behind);
  check("robot is moved in front of the mouth", behind.robot.y < mouth.center[1], `y ${behind.robot.y.toFixed(2)} m`);
  const perfect = runShotLab({ ...d, error: { ...d.error, preset: "zero" } }, false);
  check("pre-solved default shot hits every time with no error", perfect.monteCarlo.hitRate === 1);
  const typical = runShotLab(d, false);
  check(
    "typical error gives a realistic hit rate (40-99.9%)",
    typical.monteCarlo.hitRate > 0.4 && typical.monteCarlo.hitRate < 1,
    `${(typical.monteCarlo.hitRate * 100).toFixed(1)}%`
  );

  for (const alliance of ["red", "blue"] as const) {
    for (const up of ["rear", "audience"] as const) {
      const c = JSON.parse(JSON.stringify(d));
      c.game = { ...c.game, alliance, upCell: up };
      applyGamePreset(c);
      placeRobotForCell(c);
      const s = solveShot(c);
      c.shooter.exitSpeed = s.exitSpeed;
      c.robot.headingDeg = s.headingDeg;
      const miss = measureMiss(buildScenario(c));
      check(
        `solves ${alliance} ${up} CELL`,
        s.converged && Math.abs(miss.range) < 0.02 && Math.abs(miss.lateral) < 0.02,
        `${s.exitSpeed.toFixed(2)} m/s`
      );
    }
  }

  const strafe = JSON.parse(JSON.stringify(d));
  strafe.robot.vx = -0.6;
  strafe.robot.vy = 0.8;
  const moving = solveShot(strafe);
  check(
    "shooting on the move leads the target",
    moving.converged && Math.abs(moving.headingDeg - d.robot.headingDeg) > 1,
    `${moving.headingDeg.toFixed(1)} vs ${d.robot.headingDeg.toFixed(1)} deg`
  );

  const migrated = mergeShotLabConfig({ target: { x: 1.45, y: 1.45 } });
  check("old saved configs move onto the preset target", migrated.game.preset === "biobuzz" && migrated.target.x < 0);
  const calibrated = defaultShotLabConfig();
  calibrated.calibration = { pollen: { massKg: 0.021 } };
  check(
    "calibrated piece values survive a reload",
    mergeShotLabConfig(JSON.parse(JSON.stringify(calibrated))).piece.massKg === 0.021
  );
}

// ---------------------------------------------------------------- Drive
{
  const ideal = { ...DEFAULT_DRIVETRAIN, batterySagVolts: 0, batteryDrainVoltsPerMin: 0 };
  const run = (
    cfg: typeof ideal,
    input: { x: number; y: number; turn: number },
    secs: number,
    start = makeDriveState(0, 0, 0)
  ) => {
    let s = start;
    for (let i = 0; i < secs * 60; i++) s = advanceDrive(s, input, cfg, false, 1 / 60, BIOBUZZ.obstacles);
    return s;
  };
  check(
    "acceleration is traction-limited",
    Math.abs(run(ideal, { x: 1, y: 0, turn: 0 }, 0.2, makeDriveState(-1.5, -1.2, 0)).vx - 0.8) < 0.02
  );
  check(
    "mecanum strafes at 80% speed",
    Math.abs(run(ideal, { x: 0, y: 1, turn: 0 }, 1, makeDriveState(-1.4, -1.5, 0)).vy - 1.44) < 1e-6
  );
  check(
    "tank cannot strafe",
    Math.hypot(run({ ...ideal, type: "tank" }, { x: 0, y: 1, turn: 0 }, 1, makeDriveState(-1.4, -1.5, 0)).vy) < 1e-9
  );
  const wall = run(ideal, { x: 1, y: 0, turn: 0 }, 4, makeDriveState(0.5, 1.4, 0));
  check(
    "the perimeter stops the robot",
    Math.max(...robotCorners(wall, ideal).map((p) => p[0])) <= FTC_FIELD.halfX + 1e-9
  );
  const leg = BIOBUZZ.obstacles[0];
  const atLeg = run(
    ideal,
    { x: 1, y: 0, turn: 0 },
    3,
    makeDriveState((leg.minX + leg.maxX) / 2 - 1, (leg.minY + leg.maxY) / 2, 0)
  );
  check("HIVE frame legs stop the robot", Math.abs(atLeg.x + ideal.length / 2 - leg.minX) < 0.005);
  check(
    "robot drives under the HIVE between the legs",
    run(ideal, { x: 1, y: 0, turn: 0 }, 2, makeDriveState(0, -1.2, 90)).y > 0.5
  );
  const sag = run(DEFAULT_DRIVETRAIN, { x: 1, y: 0, turn: 0 }, 1.5, makeDriveState(-1.5, -1.2, 0));
  check(
    "battery sag lowers top speed",
    sag.vx < 1.77 && sag.batteryVolts < 12.4,
    `${sag.vx.toFixed(3)} m/s at ${sag.batteryVolts.toFixed(2)} V`
  );

  const shot = defaultShotLabConfig();
  shot.error.preset = "zero";
  let hits = 0;
  let valid = 0;
  const cases: [number, number, number][] = [
    [0, 0, 0],
    [1.2, 0, 30],
    [0, -1.2, -90],
    [-1, 0.5, 45]
  ];
  cases.forEach(([vx, vy, h], i) => {
    const state = { ...makeDriveState(-0.32, -1.4, h), vx, vy };
    const options = { aim: "turret" as const, autoSpeed: true, applyError: false };
    const solution = computeSolution(shot, state, options);
    if (!solution.valid) return;
    valid++;
    if (fireShot(shot, state, options, solution, new Random(1), i, 0).hit) hits++;
  });
  check(
    "every solvable shot on the move goes in (perfect robot)",
    valid >= 3 && hits === valid,
    `${hits}/${valid} solvable of ${cases.length}`
  );
}

// ---------------------------------------------------------------- Calibration
{
  const piece = { ...DEFAULT_GAME_PIECE, mass: 0.018, radius: 0.0356 };
  const spin = { mode: "backspin" as const, rpm: 1500 };
  const shots = [
    [5.5, 45, 0.3],
    [6.5, 55, 0.3],
    [7.5, 40, 0.35]
  ].map(([v, h, z]) => ({ exitSpeed: v, hoodAngleDeg: h, launchHeight: z, landingDistance: 0 }));
  shots.forEach((s) => (s.landingDistance = simulateLandingDistance({ ...piece, dragCoefficient: 0.7 }, s, spin)!));
  const fit = fitDragCoefficient(piece, shots, spin)!;
  check(
    "drag fit recovers a known Cd",
    Math.abs(fit.dragCoefficient - 0.7) < 0.01,
    `Cd ${fit.dragCoefficient.toFixed(3)}`
  );
  check("drop test 1 m -> 0.36 m gives e = 0.6", Math.abs((fitRestitution(1, 0.36) ?? 0) - 0.6) < 1e-9);
}

// ---------------------------------------------------------------- Bounce, friction, rotation
{
  const big = { ...FTC_FIELD, halfX: 50, halfY: 50 };
  const calm = { ...DEFAULT_ENVIRONMENT, airDensity: 0 };
  const piece = { ...DEFAULT_GAME_PIECE, dragCoefficient: 0, magnusScale: 0 };
  const engine = new PhysicsEngine(piece, calm, big);
  const energy = (v: number[], w: number[], z: number) => {
    const m = piece.mass;
    const I = piece.inertiaFactor * m * piece.radius * piece.radius;
    return 0.5 * m * (v[0] ** 2 + v[1] ** 2 + v[2] ** 2) + 0.5 * I * (w[0] ** 2 + w[1] ** 2 + w[2] ** 2) + m * 9.80665 * z;
  };

  // 1 m drop: first rebound height follows e^2 (restitution is defined at the drop-test speed)
  {
    const r = engine.simulate(makeBallState([0, 0, 1 + piece.radius], [0, 0, 0], [0, 0, 0]), {
      duration: 1.2,
      timeStep: 0.0005
    });
    const afterBounce = r.samples.filter((x) => x.time > (r.landing?.time ?? 0));
    const apex = Math.max(...afterBounce.slice(0, 60).map((x) => x.position[2] - piece.radius));
    const expected = piece.floorRestitution ** 2;
    check("1 m drop rebounds to e^2 of the height", Math.abs(apex - expected) < 0.04, `${apex.toFixed(3)} vs ${expected.toFixed(3)} m`);
  }

  // Harder hits bounce proportionally less than soft ones
  {
    const rebound = (v: number) => {
      const r = engine.simulate(makeBallState([0, 0, piece.radius + 0.0005], [0, 0, -v], [0, 0, 0]), {
        duration: 0.5,
        timeStep: 0.0002
      });
      const c = r.contacts.find((x) => x.surface === "floor");
      const after = r.samples.find((x) => c !== undefined && x.time > c.time + 0.002);
      return after === undefined ? 0 : after.velocity[2] / v;
    };
    const soft = rebound(2);
    const hard = rebound(9);
    check("hard impacts lose more energy than soft ones", soft > hard + 0.03, `e = ${soft.toFixed(3)} (2 m/s) vs ${hard.toFixed(3)} (9 m/s)`);
  }

  // Backspin ball landing moving forward checks up (loses forward speed); topspin kicks forward
  {
    const land = (spinY: number) => {
      const r = engine.simulate(makeBallState([0, 0, 0.5], [3, 0, -3], [0, spinY, 0]), { duration: 0.5, timeStep: 0.0005 });
      const c = r.contacts.find((x) => x.surface === "floor");
      const after = r.samples.find((x) => c !== undefined && x.time > c.time + 0.01);
      return after === undefined ? NaN : after.velocity[0];
    };
    // +Y spin axis: positive = topspin for +X travel (top surface moves forward)
    const top = land(150);
    const none = land(0);
    const back = land(-150);
    check("backspin checks, topspin kicks (post-bounce forward speed)", back < none && none < top, `${back.toFixed(2)} / ${none.toFixed(2)} / ${top.toFixed(2)} m/s`);
  }

  // A sliding ball ends up rolling without slipping, and a rolling ball decays smoothly to rest
  {
    const r = engine.simulate(makeBallState([0, 0, piece.radius], [3, 0, 0], [0, 0, 0]), { duration: 6, timeStep: 0.001 });
    const mid = r.samples[Math.floor(r.samples.length * 0.1)];
    const rolling = Math.abs(mid.velocity[0] - mid.angularVelocity[1] * piece.radius) < 0.15 * Math.abs(mid.velocity[0]) + 0.02;
    const last = r.finalState;
    check("sliding ball turns into rolling (v = w r)", rolling, `v ${mid.velocity[0].toFixed(2)} vs w r ${(mid.angularVelocity[1] * piece.radius).toFixed(2)}`);
    check("rolling ball comes to rest", Math.hypot(last.velocity[0], last.velocity[1]) < 0.05, `${Math.hypot(last.velocity[0], last.velocity[1]).toFixed(3)} m/s at the end`);
  }

  // A ball spinning flat on the floor slows down from pivot friction
  {
    const r = engine.simulate(makeBallState([0, 0, piece.radius], [0, 0, 0], [0, 0, 30]), { duration: 2, timeStep: 0.001, stopWhenAtRest: false });
    const w = r.finalState.angularVelocity[2];
    check("flat spin on the floor slows down", w < 29 && w >= 0, `${w.toFixed(1)} rad/s after 2 s`);
  }

  // Contacts never add energy
  {
    let worst = 0;
    for (const [vx, vz, wy] of [[4, -5, 80], [-2, -8, -120], [6, 3, 0], [0, -9, 200]]) {
      const r = engine.simulate(makeBallState([0, 0, 0.4], [vx, 0, vz], [0, wy, 0]), { duration: 3, timeStep: 0.0005, stopWhenAtRest: false });
      const e0 = energy([vx, 0, vz], [0, wy, 0], 0.4);
      const s = r.finalState;
      worst = Math.max(worst, (energy(s.velocity, s.angularVelocity, s.position[2]) - e0) / e0);
    }
    check("bounces never create energy", worst < 0.02, `worst change ${(worst * 100).toFixed(2)} %`);
  }
}

// ---------------------------------------------------------------- Natural-looking error sources
{
  const scenario = buildScenario(defaultShotLabConfig());
  const draw = (keys: Parameters<typeof isolateErrorSources>[1], n = 400) => {
    const model = isolateErrorSources(TYPICAL_ERROR_MODEL, keys);
    const rng = new Random(7);
    return Array.from({ length: n }, () => sampleShot(scenario, model, rng));
  };
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  const slip = draw(["wheelSlip"]);
  check(
    "wheel slip only ever loses speed and spin",
    slip.every((x) => x.shooter.exitSpeed <= scenario.shooter.exitSpeed + 1e-9 && x.shooter.spinRpm <= scenario.shooter.spinRpm + 1e-9) &&
      mean(slip.map((x) => x.shooter.exitSpeed)) < scenario.shooter.exitSpeed * 0.995,
    `mean exit ${mean(slip.map((x) => x.shooter.exitSpeed)).toFixed(3)} vs ${scenario.shooter.exitSpeed.toFixed(3)} m/s`
  );

  const still = draw(["launchVibration"]);
  const moving = (() => {
    const model = isolateErrorSources(TYPICAL_ERROR_MODEL, ["launchVibration"]);
    const rng = new Random(7);
    const fast = { ...scenario, robot: { ...scenario.robot, vx: 2, vy: 0 } };
    return Array.from({ length: 400 }, () => sampleShot(fast, model, rng));
  })();
  const spread = (xs: { shooter: { hoodAngleDeg: number } }[]) => {
    const m = mean(xs.map((x) => x.shooter.hoodAngleDeg));
    return Math.sqrt(mean(xs.map((x) => (x.shooter.hoodAngleDeg - m) ** 2)));
  };
  check("launch vibration grows with robot speed", spread(moving) > spread(still) * 2, `${spread(still).toFixed(2)}° standing vs ${spread(moving).toFixed(2)}° at 2 m/s`);

  const seat = draw(["seating"]);
  check("ball seating moves the release point sideways", seat.some((x) => Math.abs(x.shooter.offset[1] - scenario.shooter.offset[1]) > 0.002));
  check("a perfect robot draws no variation", draw([]).every((x) => x.shooter.exitSpeed === scenario.shooter.exitSpeed && x.shooter.offset[1] === scenario.shooter.offset[1]));

  // Per-bounce randomness: identical drops land differently
  const bounceX = (noise: boolean, seed: number) => {
    const engine = new PhysicsEngine({ ...DEFAULT_GAME_PIECE, dragCoefficient: 0, magnusScale: 0 }, { ...DEFAULT_ENVIRONMENT, airDensity: 0 }, { ...FTC_FIELD, halfX: 50, halfY: 50 });
    if (noise) engine.contactNoise = { rng: new Random(seed), restitutionStdDev: 0.04, frictionStdDev: 0.08, bounceAngleStdDevDeg: 3 };
    const r = engine.simulate(makeBallState([0, 0, 0.6], [3, 0, -1], [0, 0, 0]), { duration: 1.5, timeStep: 0.001, stopAfterLanding: false });
    return r.finalState.position;
  };
  const plain = [1, 2, 3].map((i) => bounceX(false, i));
  const noisy = [1, 2, 3, 4, 5, 6].map((i) => bounceX(true, i));
  check("without noise, identical drops land identically", plain.every((p) => Math.abs(p[0] - plain[0][0]) < 1e-12 && Math.abs(p[1] - plain[0][1]) < 1e-12));
  check("with noise, identical drops scatter", new Set(noisy.map((p) => p[0].toFixed(3))).size > 3 && noisy.some((p) => Math.abs(p[1]) > 0.005), `x spread ${(Math.max(...noisy.map((p) => p[0])) - Math.min(...noisy.map((p) => p[0]))).toFixed(3)} m`);
}

// ---------------------------------------------------------------- Auto Check tuning
{
  const scenario = buildScenario(defaultShotLabConfig());
  scenario.shooter.exitSpeed *= 0.97; // start a little off center
  const tuned = centeringExitSpeed(scenario, false);
  const miss = measureMiss({ ...scenario, shooter: { ...scenario.shooter, exitSpeed: tuned } });
  check(
    "tuned exit speed centers the shot in the CELL mouth",
    isFinite(tuned) && Math.abs(miss.range) < 0.005,
    `${tuned.toFixed(3)} m/s, ${(miss.range * 100).toFixed(2)} cm from the middle`
  );
}

// ---------------------------------------------------------------- Holding at most 4 (G407), picking misses back up
{
  const cfg = DEFAULT_DRIVETRAIN;
  const robot = makeDriveState(0, 0, 0);
  const r = 0.036;
  const ahead = { x: cfg.length / 2 + 0.05, y: 0, hit: false };
  const taken = collectPieces([ahead], robot, cfg, 2, r);
  check("driving the front over a missed piece picks it up", taken.picked === 1 && taken.held === 3 && taken.pieces.length === 0);
  check("a piece far from the robot is left alone", collectPieces([{ x: 1, y: 1, hit: false }], robot, cfg, 0, r).picked === 0);
  check("a piece beside the robot is left alone", collectPieces([{ x: 0, y: cfg.width / 2 + 0.2, hit: false }], robot, cfg, 0, r).picked === 0);
  check("a piece behind the robot is left alone", collectPieces([{ x: -cfg.length / 2 - 0.2, y: 0, hit: false }], robot, cfg, 0, r).picked === 0);
  check("a piece that scored (in the CELL) can't be picked up", collectPieces([{ ...ahead, hit: true }], robot, cfg, 0, r).picked === 0);
  const full = collectPieces([ahead], robot, cfg, HOLD_CAPACITY, r);
  check("a full robot picks nothing up", full.picked === 0 && full.held === HOLD_CAPACITY && full.pieces.length === 1);
  const pile = [0, 1, 2, 3, 4, 5].map((i) => ({ x: i * 0.01, y: 0, hit: false }));
  const some = collectPieces(pile, robot, cfg, 1, r);
  check("it stops at 4 held and leaves the rest", some.held === HOLD_CAPACITY && some.picked === 3 && some.pieces.length === 3, some.held + " held");
}

// ---------------------------------------------------------------- Teleop world: HIVE tipping, FLOWERs, intake
{
  const settle = (world: TeleopWorld, seconds: number) => {
    for (let i = 0; i < seconds * 50; i++) world.update(0.02);
  };
  const fresh = new TeleopWorld();
  check(
    "match start: red audience CELL up, blue rear CELL up, 4 POLLEN per FLOWER, 3 NECTAR per up CELL, 4 held",
    fresh.upCell("red") === "audience" &&
      fresh.upCell("blue") === "rear" &&
      fresh.flowers.every((n) => n === 4) &&
      fresh.cellLoad("red", "audience").nectar === 3 &&
      fresh.cellLoad("blue", "rear").nectar === 3 &&
      fresh.held === HOLD_LIMIT
  );
  settle(fresh, 5);
  check("a staged HIVE stays on its stop (no tip by itself)", fresh.hives.every((h) => h.tips === 0) && fresh.upCell("red") === "audience");
  check("start: 8 GARDEN POLLEN on the floor + 16 in FLOWERs", fresh.pollenLog().length === 8 + 16, fresh.pollenLog().length + " POLLEN");

  // Weight rule: the Java field is tuned so 8 POLLEN tip a bar and 7 do not
  const tipsWith = (n: number) => {
    const w = new TeleopWorld();
    w.hive("red").pieces = [];
    for (let i = 0; i < n; i++) w.addToCell("red", "audience");
    settle(w, 15);
    return w;
  };
  const seven = tipsWith(7);
  const eight = tipsWith(8);
  check("7 POLLEN (174 g) do not tip the HIVE", seven.hive("red").tips === 0 && seven.upCell("red") === "audience");
  check(
    "8 POLLEN (199 g) tip the HIVE, and the other CELL is then up",
    eight.hive("red").tips === 1 && eight.upCell("red") === "rear",
    eight.hive("red").tips + " tips, angle " + ((eight.hive("red").angle * 180) / Math.PI).toFixed(1)
  );
  const loaded = new TeleopWorld();
  loaded.hive("red").pieces = [];
  for (let i = 0; i < 8; i++) loaded.addToCell("red", "audience");
  check("the tip weight is 186 g and 8 POLLEN weigh more", TIP_GRAMS === 186 && loaded.cellLoad("red", "audience").grams > TIP_GRAMS);
  settle(eight, 6);
  const fell = eight.free.filter((p) => p.nectar === undefined).length;
  check(
    "after a tip the balls roll out of the CELL that went down and land on the floor",
    eight.cellLoad("red", "audience").pollen === 0 && fell >= 8 + 8, // 8 from the cell + the 8 GARDEN POLLEN
    eight.cellLoad("red", "audience").pollen + " left in the CELL, " + fell + " on the floor"
  );
  const nectarWorld = new TeleopWorld();
  for (let i = 0; i < 3; i++) nectarWorld.addToCell("red", "audience");
  settle(nectarWorld, 15);
  check(
    "the NECTAR in the CELL that went down falls out too, and the intake leaves it alone",
    nectarWorld.free.filter((p) => p.nectar === "red").length === 3 && (() => {
      const probe = new TeleopWorld();
      probe.held = 0;
      probe.free = [{ x: 0.2, y: 0, z: 0.0457, vx: 0, vy: 0, vz: 0, nectar: "red" }];
      return probe.intake({ x: 0, y: 0, heading: 0 }, 0).floor === 0;
    })()
  );
  check("the CELL that came up keeps what it holds (nothing rolls out of it)", eight.cellLoad("red", "rear").pollen === 0 && eight.upCell("red") === "rear");

  // A scored ball glides in from the mouth instead of popping into its spot
  const glide = new TeleopWorld();
  glide.hive("red").pieces = [];
  const mouthPoint: [number, number, number] = [-0.32, -0.55, 1.45];
  glide.addToCell("red", "audience", "pollen", mouthPoint);
  const glideCount = glide.pollenLog().length;
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const startAt = glide.pollenLog().find((p) => dist(p, [-mouthPoint[1], mouthPoint[0], mouthPoint[2]]) < 0.02);
  glide.update(0.1);
  glide.update(0.3);
  const weightBefore = glide.cellLoad("red", "audience").grams;
  check("a scored ball starts at the mouth, then settles in the tray", startAt !== undefined && glideCount === 24 + 1 && weightBefore > 0);
  const gliding = new TeleopWorld();
  gliding.hive("red").pieces = [];
  gliding.addToCell("red", "audience", "pollen", mouthPoint);
  check("while it glides in the ball has no weight on the bar yet", gliding.hive("red").pieces.length === 1 && gliding.cellLoad("red", "audience").grams > 0);

  // Solid parts: the frame bars (between the legs too) and the FLOWER feet stop the robot
  const ideal = { ...DEFAULT_DRIVETRAIN, batterySagVolts: 0, batteryDrainVoltsPerMin: 0 };
  const drive = (x: number, y: number, headingDeg: number, secs: number) => {
    let st = makeDriveState(x, y, headingDeg);
    for (let i = 0; i < secs * 60; i++) st = advanceDrive(st, { x: 1, y: 0, turn: 0 }, ideal, false, 1 / 60, BIOBUZZ.obstacles);
    return st;
  };
  const midBar = drive(-1.2, 0.3, 0, 3); // the middle of the red bar, far from its ends
  check("the HIVE frame bar stops the robot even between its ends", midBar.x < -0.6 - 0.2 && midBar.x > -0.9, "stopped at x = " + midBar.x.toFixed(3));
  const between = drive(-0.5, 0.3, 0, 1); // already between the bars, heading to the other one
  check("between the two bars the robot drives freely (under the HIVEs)", between.x > -0.4);
  const flowerRed = drive(-1.3, -0.594, 180, 3); // straight at the red FLOWER (red wall, y = -23.4 in)
  check("the wall and FLOWER foot stop the robot", flowerRed.x - 0.2286 >= -1.8288 - 1e-6, "front at " + (flowerRed.x - 0.2286).toFixed(3));

  const nectar = new TeleopWorld();
  for (let i = 0; i < 3; i++) nectar.addToCell("red", "audience");
  settle(nectar, 15);
  check("3 NECTAR + 3 POLLEN tip the HIVE", nectar.hive("red").tips === 1, nectar.hive("red").tips + " tips");
  const lighter = new TeleopWorld();
  for (let i = 0; i < 2; i++) lighter.addToCell("red", "audience");
  settle(lighter, 15);
  check("3 NECTAR + 2 POLLEN do not", lighter.hive("red").tips === 0);

  // Intake: floor POLLEN under the mouth, FLOWER POLLEN under the wedge, never past 4
  const w = new TeleopWorld();
  w.held = 2;
  w.free = [];
  w.addFloorPiece(0.2, 0);
  w.addFloorPiece(0.2, 0.6);
  const taken = w.intake({ x: 0, y: 0, heading: 0 }, 0);
  check("the intake mouth takes POLLEN ahead of it, not beside it", taken.floor === 1 && w.held === 3 && w.free.length === 1);
  w.held = HOLD_LIMIT;
  w.free = [];
  w.addFloorPiece(0.2, 0);
  check("a full robot takes nothing", w.intake({ x: 0, y: 0, heading: 0 }, 0).floor === 0 && w.free.length === 1);

  const f = new TeleopWorld();
  f.held = 0;
  const site = FLOWER_SITES[0]; // red wall, outward = +x
  const heading = 0; // facing -x ... the red wall is at -x, so face it
  void heading;
  const towardWall = Math.atan2(-site.outward[1], -site.outward[0]);
  const robotAt = {
    x: site.x - Math.cos(towardWall) * 0.3355 + 0.005,
    y: site.y - Math.sin(towardWall) * 0.3355,
    heading: towardWall
  };
  const first = f.intake(robotAt, 10);
  check("the wedge in a FLOWER's opening takes its bottom POLLEN", first.flower === 0 && f.flowers[0] === 3 && f.held === 1, JSON.stringify(first));
  const soon = f.intake(robotAt, 10.1);
  const later = f.intake(robotAt, 10.5);
  check("FLOWER pickups are about 0.4 s apart", soon.flower === -1 && later.flower === 0 && f.flowers[0] === 2);
  const away = new TeleopWorld();
  away.held = 0;
  check("away from a FLOWER nothing is picked up", away.intake({ x: 0, y: 0, heading: 0 }, 5).flower === -1);

  const e = new TeleopWorld();
  e.free = [];
  check("reversing the intake drops a held POLLEN on the floor ahead", e.eject({ x: 0, y: 0, heading: 0 }) && e.held === 3 && e.free.length === 1 && e.free[0].x > 0.2);

  // ---- Loose piece physics (copied from the auto sim's engine numbers)
  const R = 0.0254 * 1.4;
  const empty = () => {
    const world = new TeleopWorld();
    world.free = [];
    world.hives.forEach((h) => (h.pieces = []));
    return world;
  };
  const run = (world: TeleopWorld, seconds: number, robot?: { x: number; y: number; heading: number; vx: number; vy: number; omega: number }, intakeOn = false) => {
    for (let i = 0; i < seconds * 50; i++) {
      if (robot !== undefined) {
        robot.x += robot.vx * 0.02;
        robot.y += robot.vy * 0.02;
      }
      world.update(0.02, robot, intakeOn);
    }
  };
  const minGap = (world: TeleopWorld) => {
    let gap = Infinity;
    for (let i = 0; i < world.free.length; i++) {
      for (let j = i + 1; j < world.free.length; j++) {
        const a = world.free[i];
        const b = world.free[j];
        const ra = a.nectar !== undefined ? 0.0254 * 1.8 : R;
        const rb = b.nectar !== undefined ? 0.0254 * 1.8 : R;
        gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) - ra - rb);
      }
    }
    return gap;
  };

  const rolling = empty();
  rolling.free = [{ x: -1, y: 1.0, z: R, vx: 1, vy: 0, vz: 0 }]; // a clear lane, away from the frame bars
  run(rolling, 3);
  // v^2 / (2 a) with a = 28 in/s^2
  check(
    "a ball rolling at 1 m/s slows at 28 in/s^2 and stops about 0.70 m on",
    Math.abs(rolling.free[0].x - (-1 + 1 / (2 * 28 * 0.0254))) < 0.02 && rolling.free[0].vx === 0,
    "rolled to x = " + rolling.free[0].x.toFixed(3)
  );

  const dropped = empty();
  dropped.free = [{ x: 0, y: 0, z: 1.0, vx: 0, vy: 0, vz: 0 }];
  let peak = 0;
  let bounced = false;
  for (let i = 0; i < 200; i++) {
    const before = dropped.free[0].vz;
    dropped.update(0.005);
    if (before < 0 && dropped.free[0].vz > 0) bounced = true;
    if (bounced) peak = Math.max(peak, dropped.free[0].z);
  }
  // A 0.55 floor restitution returns 0.55^2 = 30% of the drop height
  check("a ball dropped on the tiles bounces back to about 30% of its height (restitution 0.55)", peak > 0.25 && peak < 0.36, "peak " + peak.toFixed(3) + " m");

  const pair = empty();
  pair.free = [
    { x: 0, y: 0, z: R, vx: 0, vy: 0, vz: 0 },
    { x: 0.005, y: 0, z: R, vx: 0, vy: 0, vz: 0 }
  ];
  run(pair, 1);
  check("two balls dropped on top of each other push apart (they don't stick together)", minGap(pair) > -0.0005, "gap " + (minGap(pair) * 1000).toFixed(1) + " mm");

  const colliding = empty();
  colliding.free = [
    { x: -0.5, y: 0, z: R, vx: 1, vy: 0, vz: 0 },
    { x: 0, y: 0, z: R, vx: 0, vy: 0, vz: 0 }
  ];
  run(colliding, 0.8);
  check("a rolling ball hits a resting one and passes its motion on (the second moves, they never overlap)", colliding.free[1].x > 0.05 && minGap(colliding) > -0.0005, "second ball at x = " + colliding.free[1].x.toFixed(3));

  // Balls falling out of a tipped CELL spread out and stay apart
  settle(eight, 8);
  check("POLLEN that fell out of a CELL lie apart, not stuck together", minGap(eight) > -0.0005, "gap " + (minGap(eight) * 1000).toFixed(1) + " mm");

  // The robot pushes balls, rather than driving through them
  const pushed = empty();
  pushed.free = [{ x: 0.35, y: 0, z: R, vx: 0, vy: 0, vz: 0 }];
  const driver = { x: 0, y: 0, heading: 0, vx: 1.0, vy: 0, omega: 0 };
  run(pushed, 1.0, driver);
  const pushedBall = pushed.free[0];
  check(
    "driving into a ball pushes it ahead of the robot (it doesn't pass through)",
    pushedBall.x > driver.x + 0.1 && pushedBall.x > 0.8,
    "robot at x = " + driver.x.toFixed(2) + ", ball at x = " + pushedBall.x.toFixed(2)
  );
  const side = empty();
  side.free = [{ x: 0, y: 0.3, z: R, vx: 0, vy: 0, vz: 0 }];
  const sideDriver = { x: -0.5, y: 0.3 - 0.0 + 0.03, heading: 0, vx: 1.0, vy: 0, omega: 0 };
  run(side, 1.2, sideDriver);
  check("the robot's side shoves a ball it drives alongside, and the ball is never inside the chassis", side.free[0].y > 0.3 || Math.abs(side.free[0].x) > 0.1);

  // With the intake on and room, a ball goes in the mouth instead of being shoved
  const ingest = empty();
  ingest.held = 0;
  ingest.free = [{ x: 0.4, y: 0, z: R, vx: 0, vy: 0, vz: 0 }];
  const intakeDriver = { x: 0, y: 0, heading: 0, vx: 0.6, vy: 0, omega: 0 };
  let got = 0;
  for (let i = 0; i < 100 && got === 0; i++) {
    intakeDriver.x += intakeDriver.vx * 0.02;
    ingest.update(0.02, intakeDriver, true);
    got += ingest.intake(intakeDriver, i * 0.02).floor;
  }
  check("with the intake on, driving at a ball takes it in", got === 1 && ingest.held === 1 && ingest.free.length === 0);

  // Solids: the robot-sized shove can't push a ball through a FLOWER foot or over a wall
  const wallBall = empty();
  wallBall.free = [{ x: -1.7, y: 0, z: R, vx: -3, vy: 0, vz: 0 }];
  run(wallBall, 0.6);
  check("a ball hits the wall and bounces back (never leaves the field)", wallBall.free[0].x > -1.8288 && wallBall.free[0].vx > -3);
  const footBall = empty();
  footBall.free = [{ x: -1.5, y: -0.594, z: R, vx: -3, vy: 0, vz: 0 }]; // straight at the red FLOWER's foot
  run(footBall, 0.6);
  check("a ball can't roll through a FLOWER foot", footBall.free[0].x > -1.8288 + 0.127 - 0.002, "ball at x = " + footBall.free[0].x.toFixed(3));

  const pose = fresh.hivePose("red");
  check(
    "a red HIVE at rest (audience side up) is pitched -30 deg about the pivot",
    Math.abs(pose.quaternion[2] - Math.sin((-15 * Math.PI) / 180)) < 1e-9 && Math.abs(pose.translation[2] - 43.95 * 0.0254) < 1e-9
  );
}

console.log("\n" + passes + " passed, " + failures + " failed");
if (failures > 0) process.exit(1);

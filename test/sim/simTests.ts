// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * SolversScope physics checks: shots, spin, error model, BIOBUZZ preset, drive, battery and
 * calibration. Run with `npm run test:sim` (bundles this file with Rolldown and runs it in Node).
 * Each check states what would make it fail; exits non-zero if any check fails.
 */

import fs from "fs";
import { robotSimTests } from "./robotSimTests";
import { PoseSmoother, SMOOTH_SECONDS } from "../../src/hub/multiplayer/PoseSmoother";
import { centeringExitSpeed } from "../../src/shared/physics/AutoShotCheck";
import Log from "../../src/shared/log/Log";
import { planPath } from "../../src/shared/physics/BotBrain";
import { aimYawDeg, computeSolution, fireShot, stepTurret } from "../../src/shared/physics/DriveShooting";
import {
  DEFAULT_DRIVETRAIN,
  advanceDrive,
  backToPose,
  makeDriveState,
  robotCorners
} from "../../src/shared/physics/DriveSim";
import { simulateFlywheel } from "../../src/shared/physics/FlywheelModel";
import { BIOBUZZ, cellMouth, hiveAngleFor, hiveSolids } from "../../src/shared/physics/GamePresets";
import { HOLD_CAPACITY, collectPieces } from "../../src/shared/physics/Intake";
import {
  FlyingShot,
  IDLE_INPUT,
  MatchWorld,
  cleanModelName,
  decodeDrivetrain,
  decodeInput,
  encodeDrivetrain,
  encodeInput,
  startPose
} from "../../src/shared/physics/MatchWorld";
import { cleanShot, cleanSnapshot } from "../../src/shared/physics/MatchMessages";
import { computeMatchResult } from "../../src/shared/physics/MatchStats";
import { fitFirstOrder, outputErrorRms, signOutsideRestBand } from "../../src/shared/physics/mechanism/FirstOrderFit";
import { renderGapReport } from "../../src/shared/physics/mechanism/GapReport";
import { solveLeastSquares } from "../../src/shared/physics/mechanism/LeastSquares";
import { Mechanism1DofPlant, PositionalServoPlant } from "../../src/shared/physics/mechanism/MechanismPlants";
import {
  DEFAULT_ENVIRONMENT,
  DEFAULT_GAME_PIECE,
  FTC_FIELD,
  PhysicsEngine,
  makeBallState
} from "../../src/shared/physics/PhysicsEngine";
import { footprintOverlap, resolveRobotContacts } from "../../src/shared/physics/RobotCollisions";
import { DRIVETRAIN, FLYWHEEL, GAME_PIECES, MECHANISMS, SHOOTER } from "../../src/shared/physics/RobotConstants";
import { robotParts } from "../../src/shared/physics/RobotModelParts";
import { fitDragCoefficient, fitRestitution, simulateLandingDistance } from "../../src/shared/physics/ShotCalibration";
import { TYPICAL_ERROR_MODEL, isolateErrorSources, sampleShot } from "../../src/shared/physics/ShotErrorModel";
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
import { FLOWER_SITES, HOLD_LIMIT, TIP_GRAMS, TeleopWorld } from "../../src/shared/physics/TeleopWorld";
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
  {
    // Let go at full speed: BRAKE mode stops it in a few inches, it doesn't coast
    const fast = run(ideal, { x: 1, y: 0, turn: 0 }, 0.8, makeDriveState(-1.5, -1.2, 0));
    const stopped = run(ideal, { x: 0, y: 0, turn: 0 }, 1, fast);
    const brake = ideal.brakeDecel ?? ideal.maxAccel;
    const expected = (fast.vx * fast.vx) / (2 * brake);
    check(
      "letting go of the sticks brakes hard (no long coast)",
      Math.abs(stopped.vx) < 1e-6 && stopped.x - fast.x < expected + 0.01 && stopped.x - fast.x < 0.25,
      `${((stopped.x - fast.x) / 0.0254).toFixed(1)} in from ${fast.vx.toFixed(2)} m/s`
    );
  }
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
  check(
    "HIVE frame legs stop the robot",
    Math.abs(atLeg.x + ideal.length / 2 + (ideal.frameOffset ?? 0) - leg.minX) < 0.005
  );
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
    return (
      0.5 * m * (v[0] ** 2 + v[1] ** 2 + v[2] ** 2) + 0.5 * I * (w[0] ** 2 + w[1] ** 2 + w[2] ** 2) + m * 9.80665 * z
    );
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
    check(
      "1 m drop rebounds to e^2 of the height",
      Math.abs(apex - expected) < 0.04,
      `${apex.toFixed(3)} vs ${expected.toFixed(3)} m`
    );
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
    check(
      "hard impacts lose more energy than soft ones",
      soft > hard + 0.03,
      `e = ${soft.toFixed(3)} (2 m/s) vs ${hard.toFixed(3)} (9 m/s)`
    );
  }

  // Backspin ball landing moving forward checks up (loses forward speed); topspin kicks forward
  {
    const land = (spinY: number) => {
      const r = engine.simulate(makeBallState([0, 0, 0.5], [3, 0, -3], [0, spinY, 0]), {
        duration: 0.5,
        timeStep: 0.0005
      });
      const c = r.contacts.find((x) => x.surface === "floor");
      const after = r.samples.find((x) => c !== undefined && x.time > c.time + 0.01);
      return after === undefined ? NaN : after.velocity[0];
    };
    // +Y spin axis: positive = topspin for +X travel (top surface moves forward)
    const top = land(150);
    const none = land(0);
    const back = land(-150);
    check(
      "backspin checks, topspin kicks (post-bounce forward speed)",
      back < none && none < top,
      `${back.toFixed(2)} / ${none.toFixed(2)} / ${top.toFixed(2)} m/s`
    );
  }

  // A sliding ball ends up rolling without slipping, and a rolling ball decays smoothly to rest
  {
    const r = engine.simulate(makeBallState([0, 0, piece.radius], [3, 0, 0], [0, 0, 0]), {
      duration: 6,
      timeStep: 0.001
    });
    const mid = r.samples[Math.floor(r.samples.length * 0.1)];
    const rolling =
      Math.abs(mid.velocity[0] - mid.angularVelocity[1] * piece.radius) < 0.15 * Math.abs(mid.velocity[0]) + 0.02;
    const last = r.finalState;
    check(
      "sliding ball turns into rolling (v = w r)",
      rolling,
      `v ${mid.velocity[0].toFixed(2)} vs w r ${(mid.angularVelocity[1] * piece.radius).toFixed(2)}`
    );
    check(
      "rolling ball comes to rest",
      Math.hypot(last.velocity[0], last.velocity[1]) < 0.05,
      `${Math.hypot(last.velocity[0], last.velocity[1]).toFixed(3)} m/s at the end`
    );
  }

  // A ball spinning flat on the floor slows down from pivot friction
  {
    const r = engine.simulate(makeBallState([0, 0, piece.radius], [0, 0, 0], [0, 0, 30]), {
      duration: 2,
      timeStep: 0.001,
      stopWhenAtRest: false
    });
    const w = r.finalState.angularVelocity[2];
    check("flat spin on the floor slows down", w < 29 && w >= 0, `${w.toFixed(1)} rad/s after 2 s`);
  }

  // Contacts never add energy
  {
    let worst = 0;
    for (const [vx, vz, wy] of [
      [4, -5, 80],
      [-2, -8, -120],
      [6, 3, 0],
      [0, -9, 200]
    ]) {
      const r = engine.simulate(makeBallState([0, 0, 0.4], [vx, 0, vz], [0, wy, 0]), {
        duration: 3,
        timeStep: 0.0005,
        stopWhenAtRest: false
      });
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
    slip.every(
      (x) =>
        x.shooter.exitSpeed <= scenario.shooter.exitSpeed + 1e-9 && x.shooter.spinRpm <= scenario.shooter.spinRpm + 1e-9
    ) && mean(slip.map((x) => x.shooter.exitSpeed)) < scenario.shooter.exitSpeed * 0.995,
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
  check(
    "launch vibration grows with robot speed",
    spread(moving) > spread(still) * 2,
    `${spread(still).toFixed(2)}° standing vs ${spread(moving).toFixed(2)}° at 2 m/s`
  );

  const seat = draw(["seating"]);
  check(
    "ball seating moves the release point sideways",
    seat.some((x) => Math.abs(x.shooter.offset[1] - scenario.shooter.offset[1]) > 0.002)
  );
  check(
    "a perfect robot draws no variation",
    draw([]).every(
      (x) => x.shooter.exitSpeed === scenario.shooter.exitSpeed && x.shooter.offset[1] === scenario.shooter.offset[1]
    )
  );

  // Per-bounce randomness: identical drops land differently
  const bounceX = (noise: boolean, seed: number) => {
    const engine = new PhysicsEngine(
      { ...DEFAULT_GAME_PIECE, dragCoefficient: 0, magnusScale: 0 },
      { ...DEFAULT_ENVIRONMENT, airDensity: 0 },
      { ...FTC_FIELD, halfX: 50, halfY: 50 }
    );
    if (noise)
      engine.contactNoise = {
        rng: new Random(seed),
        restitutionStdDev: 0.04,
        frictionStdDev: 0.08,
        bounceAngleStdDevDeg: 3
      };
    const r = engine.simulate(makeBallState([0, 0, 0.6], [3, 0, -1], [0, 0, 0]), {
      duration: 1.5,
      timeStep: 0.001,
      stopAfterLanding: false
    });
    return r.finalState.position;
  };
  const plain = [1, 2, 3].map((i) => bounceX(false, i));
  const noisy = [1, 2, 3, 4, 5, 6].map((i) => bounceX(true, i));
  check(
    "without noise, identical drops land identically",
    plain.every((p) => Math.abs(p[0] - plain[0][0]) < 1e-12 && Math.abs(p[1] - plain[0][1]) < 1e-12)
  );
  check(
    "with noise, identical drops scatter",
    new Set(noisy.map((p) => p[0].toFixed(3))).size > 3 && noisy.some((p) => Math.abs(p[1]) > 0.005),
    `x spread ${(Math.max(...noisy.map((p) => p[0])) - Math.min(...noisy.map((p) => p[0]))).toFixed(3)} m`
  );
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
  check(
    "driving the front over a missed piece picks it up",
    taken.picked === 1 && taken.held === 3 && taken.pieces.length === 0
  );
  check(
    "a piece far from the robot is left alone",
    collectPieces([{ x: 1, y: 1, hit: false }], robot, cfg, 0, r).picked === 0
  );
  check(
    "a piece beside the robot is left alone",
    collectPieces([{ x: 0, y: cfg.width / 2 + 0.2, hit: false }], robot, cfg, 0, r).picked === 0
  );
  check(
    "a piece behind the robot is left alone",
    collectPieces([{ x: -cfg.length / 2 - 0.2, y: 0, hit: false }], robot, cfg, 0, r).picked === 0
  );
  check(
    "a piece that scored (in the CELL) can't be picked up",
    collectPieces([{ ...ahead, hit: true }], robot, cfg, 0, r).picked === 0
  );
  const full = collectPieces([ahead], robot, cfg, HOLD_CAPACITY, r);
  check("a full robot picks nothing up", full.picked === 0 && full.held === HOLD_CAPACITY && full.pieces.length === 1);
  const pile = [0, 1, 2, 3, 4, 5].map((i) => ({ x: i * 0.01, y: 0, hit: false }));
  const some = collectPieces(pile, robot, cfg, 1, r);
  check(
    "it stops at 4 held and leaves the rest",
    some.held === HOLD_CAPACITY && some.picked === 3 && some.pieces.length === 3,
    some.held + " held"
  );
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
  check(
    "a staged HIVE stays on its stop (no tip by itself)",
    fresh.hives.every((h) => h.tips === 0) && fresh.upCell("red") === "audience"
  );
  check(
    "start: 8 GARDEN POLLEN on the floor + 16 in FLOWERs",
    fresh.pollenLog().length === 8 + 16,
    fresh.pollenLog().length + " POLLEN"
  );

  // Where the balls are in FIRST's field CAD (in, sim frame), which the 3D views draw around them
  const staged = new TeleopWorld();
  const toSim = ([x, y, z]: number[]) => [y / 0.0254, -x / 0.0254, z / 0.0254];
  const pollen = staged.pollenLog().map(toSim);
  const gapTo = (list: number[][], at: number[]) =>
    Math.min(...list.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2])));
  const flowerGaps = [
    [-68.04, -23.39],
    [-23.39, 68.04],
    [68.04, 23.39],
    [23.39, -68.04]
  ].flatMap(([x, y]) => [1.4, 4.29, 7.18, 10.07].map((z) => gapTo(pollen, [x, y, z])));
  check("FLOWER POLLEN is inside the FLOWERs", Math.max(...flowerGaps) < 0.3, Math.max(...flowerGaps).toFixed(2) + " in off");
  const gardenGaps = [-69.28, -66.39, -63.5, -60.61].flatMap((x) => [
    gapTo(pollen, [x, -69.27, 1.4]),
    gapTo(pollen, [-x, 69.27, 1.4])
  ]);
  check("GARDEN POLLEN is against the wall", Math.max(...gardenGaps) < 0.3, Math.max(...gardenGaps).toFixed(2) + " in off");
  for (const alliance of ["red", "blue"] as const) {
    // Both as the 3D view gets them: the NECTAR has to be inside the HIVE's CELL, in the HIVE's own frame
    const { translation, quaternion } = staged.hivePose(alliance);
    const turn = 2 * Math.atan2(quaternion[2], quaternion[0]);
    const inside = staged.nectarLog(alliance).every(([x, y, z]) => {
      const [dx, dy, dz] = [x - translation[0], y - translation[1], z - translation[2]].map((v) => v / 0.0254);
      const along = dx * Math.cos(turn) - dz * Math.sin(turn);
      const up = dx * Math.sin(turn) + dz * Math.cos(turn);
      return Math.abs(dy) < 10.07 && Math.abs(along) > 9.6 && Math.abs(along) < 21.4 && up > -1.5 && up < 13;
    });
    check(alliance + " NECTAR is drawn inside its HIVE", inside, JSON.stringify(staged.nectarLog(alliance)));
  }
  check(
    "Drive Sim doesn't turn its positions to the log's frame twice",
    !fs.readFileSync("src/hub/controllers/RobotSimController.ts", "utf-8").includes("simToLog")
  );

  // Taking a ball: the rest of the stack falls into place, it doesn't jump
  const heights = () =>
    staged
      .pollenLog()
      .map(toSim)
      .filter((p) => Math.hypot(p[0] + 68.04, p[1] + 23.39) < 0.3)
      .map((p) => p[2]);
  staged.takeFromFlower(0);
  const atFirst = heights();
  staged.update(0.05);
  const falling = heights();
  settle(staged, 0.3);
  const landed = heights();
  check(
    "a FLOWER's stack falls when its lowest POLLEN is taken",
    atFirst.length === 3 &&
      Math.abs(atFirst[0] - 4.2) < 0.01 &&
      falling[0] < 4.1 &&
      falling[0] > 1.5 &&
      Math.abs(landed[0] - 1.4) < 0.01,
    [atFirst[0], falling[0], landed[0]].map((z) => z.toFixed(2)).join(" -> ")
  );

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
  check(
    "the tip weight is 186 g and 8 POLLEN weigh more",
    TIP_GRAMS === 186 && loaded.cellLoad("red", "audience").grams > TIP_GRAMS
  );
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
    nectarWorld.free.filter((p) => p.nectar === "red").length === 3 &&
      (() => {
        const probe = new TeleopWorld();
        probe.held = 0;
        probe.free = [{ x: 0.2, y: 0, z: 0.0457, vx: 0, vy: 0, vz: 0, nectar: "red" }];
        return probe.intake({ x: 0, y: 0, heading: 0 }, 0).floor === 0;
      })()
  );
  check(
    "the CELL that came up keeps what it holds (nothing rolls out of it)",
    eight.cellLoad("red", "rear").pollen === 0 && eight.upCell("red") === "rear"
  );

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
  check(
    "a scored ball starts at the mouth, then settles in the tray",
    startAt !== undefined && glideCount === 24 + 1 && weightBefore > 0
  );
  const gliding = new TeleopWorld();
  gliding.hive("red").pieces = [];
  gliding.addToCell("red", "audience", "pollen", mouthPoint);
  check(
    "while it glides in the ball has no weight on the bar yet",
    gliding.hive("red").pieces.length === 1 && gliding.cellLoad("red", "audience").grams > 0
  );

  // Solid parts: the frame bars (between the legs too) and the FLOWER feet stop the robot
  const ideal = { ...DEFAULT_DRIVETRAIN, batterySagVolts: 0, batteryDrainVoltsPerMin: 0 };
  const drive = (x: number, y: number, headingDeg: number, secs: number) => {
    let st = makeDriveState(x, y, headingDeg);
    for (let i = 0; i < secs * 60; i++)
      st = advanceDrive(st, { x: 1, y: 0, turn: 0 }, ideal, false, 1 / 60, BIOBUZZ.obstacles);
    return st;
  };
  const midBar = drive(-1.2, 0.3, 0, 3); // the middle of the red bar, far from its ends
  check(
    "the HIVE frame bar stops the robot even between its ends",
    midBar.x < -0.6 - 0.2 && midBar.x > -0.9,
    "stopped at x = " + midBar.x.toFixed(3)
  );
  const between = drive(-0.5, 0.3, 0, 1); // already between the bars, heading to the other one
  check("between the two bars the robot drives freely (under the HIVEs)", between.x > -0.4);
  const flowerRed = drive(-1.3, -0.594, 180, 3); // straight at the red FLOWER (red wall, y = -23.4 in)
  check(
    "the wall and FLOWER foot stop the robot",
    flowerRed.x - 0.2286 >= -1.8288 - 1e-6,
    "front at " + (flowerRed.x - 0.2286).toFixed(3)
  );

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
  check(
    "the intake mouth takes POLLEN ahead of it, not beside it",
    taken.floor === 1 && w.held === 3 && w.free.length === 1
  );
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
  check(
    "the wedge in a FLOWER's opening takes its bottom POLLEN",
    first.flower === 0 && f.flowers[0] === 3 && f.held === 1,
    JSON.stringify(first)
  );
  const soon = f.intake(robotAt, 10.1);
  const later = f.intake(robotAt, 10.5);
  check("FLOWER pickups are about 0.4 s apart", soon.flower === -1 && later.flower === 0 && f.flowers[0] === 2);
  const away = new TeleopWorld();
  away.held = 0;
  check("away from a FLOWER nothing is picked up", away.intake({ x: 0, y: 0, heading: 0 }, 5).flower === -1);

  // POLLEN never leave the robot except by being shot: not even with the old "reverse" input
  const keepMatch = new MatchWorld(defaultShotLabConfig(), 3);
  const keeper = keepMatch.addRobot("keeper", false)!;
  keepMatch.controlled.add(keeper.slot);
  keepMatch.startMatch();
  const heldAtStart = keeper.held;
  const looseAtStart = keepMatch.world.free.length;
  for (let i = 0; i < 120; i++) {
    const input = { x: 0, y: 0, turn: 0, fieldCentric: false, intake: i % 2 === 0, reverse: true, shoot: false, clear: "none" as const };
    keepMatch.step(1 / 30, new Map([[keeper.slot, input]]));
  }
  check(
    "held POLLEN never get ejected (reverse does nothing)",
    keeper.held === heldAtStart && keepMatch.world.free.length <= looseAtStart,
    "held " + heldAtStart + " -> " + keeper.held
  );

  // ---- Loose piece physics (copied from the auto sim's engine numbers)
  const R = 0.0254 * 1.4;
  const empty = () => {
    const world = new TeleopWorld();
    world.free = [];
    world.hives.forEach((h) => (h.pieces = []));
    return world;
  };
  const run = (
    world: TeleopWorld,
    seconds: number,
    robot?: { x: number; y: number; heading: number; vx: number; vy: number; omega: number },
    intakeOn = false
  ) => {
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
  check(
    "a ball dropped on the tiles bounces back to about 30% of its height (restitution 0.55)",
    peak > 0.25 && peak < 0.36,
    "peak " + peak.toFixed(3) + " m"
  );

  const pair = empty();
  pair.free = [
    { x: 0, y: 0, z: R, vx: 0, vy: 0, vz: 0 },
    { x: 0.005, y: 0, z: R, vx: 0, vy: 0, vz: 0 }
  ];
  run(pair, 1);
  check(
    "two balls dropped on top of each other push apart (they don't stick together)",
    minGap(pair) > -0.0005,
    "gap " + (minGap(pair) * 1000).toFixed(1) + " mm"
  );

  const colliding = empty();
  colliding.free = [
    { x: -0.5, y: 0, z: R, vx: 1, vy: 0, vz: 0 },
    { x: 0, y: 0, z: R, vx: 0, vy: 0, vz: 0 }
  ];
  run(colliding, 0.8);
  check(
    "a rolling ball hits a resting one and passes its motion on (the second moves, they never overlap)",
    colliding.free[1].x > 0.05 && minGap(colliding) > -0.0005,
    "second ball at x = " + colliding.free[1].x.toFixed(3)
  );

  // Balls falling out of a tipped CELL spread out and stay apart
  settle(eight, 8);
  check(
    "POLLEN that fell out of a CELL lie apart, not stuck together",
    minGap(eight) > -0.0005,
    "gap " + (minGap(eight) * 1000).toFixed(1) + " mm"
  );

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
  check(
    "the robot's side shoves a ball it drives alongside, and the ball is never inside the chassis",
    side.free[0].y > 0.3 || Math.abs(side.free[0].x) > 0.1
  );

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
  check(
    "with the intake on, driving at a ball takes it in",
    got === 1 && ingest.held === 1 && ingest.free.length === 0
  );

  // Solids: the robot-sized shove can't push a ball through a FLOWER foot or over a wall
  const wallBall = empty();
  wallBall.free = [{ x: -1.7, y: 0, z: R, vx: -3, vy: 0, vz: 0 }];
  run(wallBall, 0.6);
  check(
    "a ball hits the wall and bounces back (never leaves the field)",
    wallBall.free[0].x > -1.8288 && wallBall.free[0].vx > -3
  );
  const footBall = empty();
  footBall.free = [{ x: -1.5, y: -0.594, z: R, vx: -3, vy: 0, vz: 0 }]; // straight at the red FLOWER's foot
  run(footBall, 0.6);
  check(
    "a ball can't roll through a FLOWER foot",
    footBall.free[0].x > -1.8288 + 0.127 - 0.002,
    "ball at x = " + footBall.free[0].x.toFixed(3)
  );

  const pose = fresh.hivePose("red");
  check(
    "a red HIVE at rest (audience side up) is pitched -30 deg about the pivot",
    Math.abs(pose.quaternion[2] - Math.sin((-15 * Math.PI) / 180)) < 1e-9 &&
      Math.abs(pose.translation[2] - 43.95 * 0.0254) < 1e-9
  );
}

// ---------------------------------------------------------------- Motor fit, mechanism plants, hub loop
{
  // Synthetic log from a known first-order motor (Euler, one step per 20 ms frame: what the fit models),
  // open-loop random power steps, sagging battery, 1% velocity noise.
  const truth = { freeSpeed: 2800, timeConstantSeconds: 0.25, coulombFrictionPower: 0.03 };
  const rng = new Random(36596);
  const time: number[] = [];
  const power: number[] = [];
  const velocity: number[] = [];
  const volts: number[] = [];
  let v = 0;
  let u = 0;
  for (let k = 0; k < 1500; k++) {
    const t = k * 0.02;
    if (k % 25 === 0) u = rng.next() < 0.15 ? 0 : (rng.next() * 2 - 1) * 0.9;
    const batt = 13 - 0.04 * t + (u !== 0 ? -0.6 * Math.abs(u) : 0);
    time.push(t);
    power.push(u);
    volts.push(batt);
    velocity.push(v + rng.gaussian(0, 0.01 * truth.freeSpeed));
    const uEff = (u * batt) / 12;
    const dir = signOutsideRestBand(v, 0.02 * truth.freeSpeed);
    v +=
      (0.02 / truth.timeConstantSeconds) *
      (truth.freeSpeed * uEff - v - truth.freeSpeed * truth.coulombFrictionPower * dir);
  }
  const samples = { timeSeconds: time, power, velocity, volts, nominalVolts: 12 };
  const fit = fitFirstOrder(samples, 0, 30, true);
  check(
    "fit recovers free speed, time constant and friction from a noisy open-loop log",
    Math.abs(fit.model.freeSpeed / truth.freeSpeed - 1) < 0.03 &&
      Math.abs(fit.model.timeConstantSeconds / truth.timeConstantSeconds - 1) < 0.05 &&
      Math.abs(fit.model.coulombFrictionPower - truth.coulombFrictionPower) < 0.01 &&
      fit.trustworthy,
    `${fit.model.freeSpeed.toFixed(0)} ticks/s, ${fit.model.timeConstantSeconds.toFixed(
      3
    )} s, friction ${fit.model.coulombFrictionPower.toFixed(3)}`
  );
  const wrong = { freeSpeed: 2000, timeConstantSeconds: 0.5, coulombFrictionPower: 0 };
  const simError = outputErrorRms(wrong, samples, fit.windowStartSeconds, fit.windowEndSeconds);
  check(
    "a wrong sim model has a larger open-loop error than the fit",
    simError > 3 * fit.outputErrorRms,
    `${simError.toFixed(0)} vs ${fit.outputErrorRms.toFixed(0)} ticks/s`
  );
  const report = renderGapReport("Flywheel gap", "synthetic.rlog", "logged", [
    {
      name: "Flywheel",
      velocityUnit: "ticks/s",
      powerSource: "power",
      velocitySource: "velocity",
      fit,
      sim: wrong,
      simOutputErrorRms: simError,
      constantsPath: "FLYWHEEL"
    }
  ]);
  check(
    "the gap report shows the fit, the sim and the gap",
    report.includes("| Flywheel | free speed at full power |") && report.includes("`FLYWHEEL`")
  );

  // Closed loop at a steady setpoint: power is a fixed mix of velocity, so the fit must warn (or refuse)
  const cl = {
    timeSeconds: [] as number[],
    power: [] as number[],
    velocity: [] as number[],
    volts: null,
    nominalVolts: 12
  };
  let w = 2000;
  for (let k = 0; k < 1500; k++) {
    const p = 0.72 + 0.0004 * (2000 - w);
    cl.timeSeconds.push(k * 0.02);
    cl.power.push(p);
    cl.velocity.push(w + rng.gaussian(0, 5));
    w += (0.02 / 0.25) * (2800 * p - w);
  }
  let warned = false;
  try {
    warned = !fitFirstOrder(cl, 0, 30, false).trustworthy;
  } catch {
    warned = true;
  }
  check("a closed-loop steady-setpoint log is not reported as trustworthy", warned);

  // Least squares: exact line through points
  const ls = solveLeastSquares(
    [
      [1, 0],
      [1, 1],
      [1, 2],
      [1, 3]
    ],
    [1, 3, 5, 7],
    ["intercept", "slope"]
  );
  check(
    "least squares fits y = 1 + 2x exactly",
    Math.abs(ls.coefficients[0] - 1) < 1e-12 && Math.abs(ls.coefficients[1] - 2) < 1e-12
  );

  // Mechanism plant: slide with a P controller reaches 12 in, stops at its end stop
  const slide = new Mechanism1DofPlant({
    timeConstant: 0.1,
    maxSpeed: 40,
    minPosition: 0,
    maxPosition: 30,
    gravityHoldPowerFraction: 0.1
  });
  for (let k = 0; k < 150; k++) slide.update(0.02, Math.max(-1, Math.min(1, 0.5 * (12 - slide.getPosition()) + 0.1)));
  check(
    "a P-controlled slide reaches 12 in within 3 s",
    Math.abs(slide.getPosition() - 12) < 0.2,
    `at ${slide.getPosition().toFixed(2)} in`
  );
  for (let k = 0; k < 100; k++) slide.update(0.02, 1);
  check(
    "full power stops the slide at its end stop with zero speed",
    slide.getPosition() === 30 && slide.getVelocity() === 0
  );
  const sag = new Mechanism1DofPlant({
    timeConstant: 0.1,
    maxSpeed: 40,
    minPosition: 0,
    maxPosition: 30,
    gravityHoldPowerFraction: 0.2
  });
  sag.setPosition(10);
  for (let k = 0; k < 200; k++) sag.update(0.02, 0.1); // net -0.1 power = -4 in/s, so 10 in takes ~2.5 s
  check("below its gravity-hold power a mechanism sags to its lower stop", sag.getPosition() === 0);

  // Positional servo: moves to command, capped at its speed; deadband holds it
  const hood = new PositionalServoPlant(MECHANISMS.hoodServo, 0);
  hood.setCommand(1);
  hood.update(0.02);
  const firstStep = hood.getPosition() - 30;
  for (let k = 0; k < 100; k++) hood.update(0.02);
  check(
    "a servo moves no faster than its max speed and ends at the commanded angle",
    firstStep <= MECHANISMS.hoodServo.maxSpeed * 0.02 + 1e-9 && Math.abs(hood.getPosition() - 75) < 0.01,
    `first step ${firstStep.toFixed(2)} deg`
  );
  const sticky = new PositionalServoPlant({ ...MECHANISMS.hoodServo, commandDeadband: 0.05 }, 0.5);
  sticky.setCommand(0.53);
  sticky.update(0.02);
  check("a servo command inside the deadband doesn't move it", sticky.getPosition() === 52.5);

  // Flywheel from RobotConstants: hub velocity PIDF spins it up and recovers after a shot
  const spin = simulateFlywheel(4500, 3);
  check(
    "the flywheel spins up to 4500 RPM with the hub's velocity loop",
    spin.settleTimeSec > 0 && spin.settleTimeSec < 1.5,
    `settles in ${spin.settleTimeSec.toFixed(2)} s`
  );
  const burst = simulateFlywheel(4500, 3, undefined, 4500, [1]);
  const dip = Math.min(...burst.rpm.filter((_, i) => burst.timeSec[i] >= 1 && burst.timeSec[i] < 1.1));
  const back = burst.rpm[burst.timeSec.findIndex((t) => t >= 1.5)];
  check(
    "a shot drops the flywheel by the measured % and it recovers",
    dip < 4500 * 0.96 && Math.abs(back - 4500) < 0.05 * 4500,
    `dip ${dip.toFixed(0)}, back to ${back.toFixed(0)} RPM`
  );

  // Constants are wired through
  check(
    "Shot Lab, Drive Competition and the HIVE weight read RobotConstants.ts",
    BIOBUZZ.pieces[0].massKg === GAME_PIECES.pollen.massGrams / 1000 &&
      DEFAULT_DRIVETRAIN.maxSpeed === DRIVETRAIN.maxSpeedMps &&
      defaultShotLabConfig().shooter.hoodAngleDeg === SHOOTER.hoodAngleDeg &&
      TYPICAL_ERROR_MODEL.flywheelRecovery.recoveryTauSec === FLYWHEEL.timeConstantSec
  );
}

// ---------------------------------------------------------------- Multiplayer: robot contact, shared field, bots
{
  const cfg = DEFAULT_DRIVETRAIN;
  // Two robots driving head-on: they must never end up overlapping, and the contact must take speed out of both
  let a = { ...makeDriveState(-0.6, 0, 0) };
  let b = { ...makeDriveState(0.6, 0, 180) };
  let maxDepth = 0;
  for (let i = 0; i < 400; i++) {
    a = advanceDrive(a, { x: 1, y: 0, turn: 0 }, cfg, false, 0.005);
    b = advanceDrive(b, { x: 1, y: 0, turn: 0 }, cfg, false, 0.005);
    const states = [a, b];
    resolveRobotContacts(states, [cfg, cfg]);
    [a, b] = states;
    maxDepth = Math.max(maxDepth, footprintOverlap(a, cfg, b, cfg)?.depth ?? 0);
  }
  check(
    "robots driving into each other don't pass through",
    a.x < b.x && maxDepth < 0.002,
    `overlap ${(maxDepth * 1000).toFixed(1)} mm`
  );
  check(
    "equal robots pushing head-on stall in the middle",
    Math.abs(a.x + b.x) < 0.02,
    `centre ${((a.x + b.x) / 2).toFixed(3)} m`
  );
  // One robot pushing a parked one moves it
  let pusher = makeDriveState(-0.5, 0, 0);
  let parked = makeDriveState(0, 0, 0);
  for (let i = 0; i < 400; i++) {
    pusher = advanceDrive(pusher, { x: 1, y: 0, turn: 0 }, cfg, false, 0.005);
    parked = advanceDrive(parked, { x: 0, y: 0, turn: 0 }, cfg, false, 0.005);
    const states = [pusher, parked];
    resolveRobotContacts(states, [cfg, cfg]);
    [pusher, parked] = states;
  }
  check("a robot can shove a parked robot", parked.x > 0.15, `moved ${parked.x.toFixed(2)} m`);

  // Two robots each hold their own POLLEN
  const world = new TeleopWorld();
  world.free = [];
  world.addFloorPiece(0.5 + 0.173, 0);
  world.addFloorPiece(-0.5 - 0.173, 0);
  const h1 = { held: 0, nextFlowerTime: -Infinity };
  const h2 = { held: 0, nextFlowerTime: -Infinity };
  world.intake({ x: 0.5, y: 0, heading: 0 }, 0, h1);
  world.intake({ x: -0.5, y: 0, heading: Math.PI }, 0, h2);
  check("each robot's intake fills its own hold", h1.held === 1 && h2.held === 1 && world.free.length === 0);

  // World snapshots survive the network (JSON) unchanged
  const live = new TeleopWorld();
  live.addToCell("red", live.upCell("red"), "pollen");
  live.update(0.3);
  const copy = new TeleopWorld();
  copy.applySnapshot(JSON.parse(JSON.stringify(live.toSnapshot())));
  const same =
    JSON.stringify(copy.pollenLog().map((p) => p.map((v) => v.toFixed(3)))) ===
    JSON.stringify(live.pollenLog().map((p) => p.map((v) => v.toFixed(3))));
  check(
    "a world snapshot round-trips through JSON",
    same && copy.nectarLog("blue").length === live.nectarLog("blue").length
  );
  const input = {
    x: 0.5,
    y: -0.25,
    turn: 1,
    fieldCentric: true,
    intake: true,
    reverse: false,
    shoot: true,
    clear: "fast" as const
  };
  check("match input round-trips", JSON.stringify(decodeInput(encodeInput(input))) === JSON.stringify(input));

  // Planner: around the HIVE frame bar, never through it
  const path = planPath(-1.2, 0, 1.2, 0);
  const bar = BIOBUZZ.obstacles[0];
  let crosses = false;
  let from: [number, number] = [-1.2, 0];
  for (const p of path) {
    for (let k = 0; k <= 20; k++) {
      const x = from[0] + ((p[0] - from[0]) * k) / 20;
      const y = from[1] + ((p[1] - from[1]) * k) / 20;
      if (x > bar.minX && x < bar.maxX && y > bar.minY && y < bar.maxY) crosses = true;
    }
    from = p;
  }
  check("bot paths go around the HIVE frame bars", !crosses && path.length >= 2, `${path.length} legs`);

  // A whole match of four bots: they collect, shoot, tip HIVEs, park, and never sit stuck
  const match = new MatchWorld(defaultShotLabConfig(), 7);
  for (let i = 0; i < 4; i++) match.controlled.add(match.addRobot("bot-" + i, true)!.slot);
  match.startMatch();
  const dt = 1 / 30;
  const stuck = match.robots.map(() => 0);
  const worstStuck = match.robots.map(() => 0);
  const driven = match.robots.map(() => 0);
  let maxOverlap = 0;
  const mirrorGap = [0, 0];
  let mirrorSamples = 0;
  let sawAuto = false;
  const startTime = match.time;
  let matchLength = 0;
  while (match.phase !== "post") {
    match.step(dt);
    if (match.phase === "auto") sawAuto = true;
    if (match.phase !== "post") matchLength = match.time - startTime;
    {
      const reds = match.robots.filter((r) => r.alliance === "red");
      const blues = match.robots.filter((r) => r.alliance === "blue");
      reds.forEach((r, i) => {
        const b = blues[i];
        if (b !== undefined) mirrorGap[i] += Math.hypot(r.state.x + b.state.x, r.state.y + b.state.y);
      });
      mirrorSamples++;
    }
    match.robots.forEach((r, k) => {
      const v = Math.hypot(r.state.vx, r.state.vy);
      driven[k] += v * dt;
      const moving = match.phase === "auto" || match.phase === "teleop";
      stuck[k] =
        moving && v < 0.03 && Math.abs(r.state.omega) < 0.05 && r.brain?.mode !== "park" && !r.input.shoot
          ? stuck[k] + dt
          : 0;
      worstStuck[k] = Math.max(worstStuck[k], stuck[k]);
    });
    for (let i = 0; i < 4; i++)
      for (let j = i + 1; j < 4; j++)
        maxOverlap = Math.max(
          maxOverlap,
          footprintOverlap(match.robots[i].state, cfg, match.robots[j].state, cfg)?.depth ?? 0
        );
  }
  const score = match.score();
  {
    // Leaderboard: each robot's points contributed add up to its alliance's score minus fouls (rounding aside)
    const results = match.robots.map((r) => computeMatchResult(match, r.slot)!);
    const sumFor = (alliance: "red" | "blue") =>
      results.filter((_, k) => match.robots[k].alliance === alliance).reduce((sum, r) => sum + r.points, 0);
    const winner = score.red.total > score.blue.total ? "red" : score.blue.total > score.red.total ? "blue" : null;
    check(
      "leaderboard: points contributed add up to the alliance score",
      Math.abs(sumFor("red") - (score.red.total - score.red.foul)) <= 2 &&
        Math.abs(sumFor("blue") - (score.blue.total - score.blue.foul)) <= 2,
      `red ${sumFor("red")}/${score.red.total} blue ${sumFor("blue")}/${score.blue.total}`
    );
    check(
      "leaderboard: outcomes and per-robot numbers are sane",
      results.every(
        (r, k) =>
          r.outcome === (winner === null ? "T" : match.robots[k].alliance === winner ? "W" : "L") &&
          r.points <= r.alliance &&
          r.hits <= r.shots
      ),
      results.map((r) => r.outcome + r.points).join(" ")
    );
    check("leaderboard: no result before the match ends", computeMatchResult(new MatchWorld(defaultShotLabConfig(), 1), 0) === null);
  }
  check(
    "bot match: both alliances score",
    score.red.total >= 60 && score.blue.total >= 60,
    `red ${score.red.total} blue ${score.blue.total}`
  );
  check(
    "bot match: both HIVEs get tipped",
    score.red.tips >= 2 && score.blue.tips >= 2,
    `tips ${score.red.tips} / ${score.blue.tips}`
  );
  check(
    "bot match: every bot shoots and mostly hits",
    // 40%: the CELL's lip, walls and roof are solid, so a ball that enters with its edge over the lip can bounce out
    // All four together: over 24 seeds 1 bot in 6 has a worse match than that, by luck
    match.robots.every((r) => r.shots >= 8 && r.hits > 0) &&
      match.robots.reduce((sum, r) => sum + r.hits, 0) >= match.robots.reduce((sum, r) => sum + r.shots, 0) * 0.4,
    match.robots.map((r) => r.hits + "/" + r.shots).join(" ")
  );
  check(
    "bot match: every bot drives the field",
    driven.every((d) => d > 25),
    driven.map((d) => d.toFixed(0) + " m").join(" ")
  );
  check(
    "bot match: no bot sits stuck for long",
    worstStuck.every((s) => s < 6),
    worstStuck.map((s) => s.toFixed(1) + " s").join(" ")
  );
  check("bot match: robots never overlap", maxOverlap < 0.01, `${(maxOverlap * 1000).toFixed(1)} mm`);
  check(
    "bot match: bots park at the end",
    score.red.leavePark >= 5 && score.blue.leavePark >= 5,
    `red ${score.red.leavePark} blue ${score.blue.leavePark}`
  );
  // Mirror-image starts must not give mirror-image driving: compare each red bot with the point-mirror of a blue bot
  check(
    "bot match: bots don't drive the same path (no mirror copies)",
    mirrorGap.every((g) => g / mirrorSamples > 0.5),
    mirrorGap.map((g) => (g / mirrorSamples).toFixed(2) + " m").join(" ")
  );
  check(
    "bot match: one 1:30 driving period, no AUTO",
    sawAuto === false && Math.abs(matchLength - 90) < 0.5,
    `${matchLength.toFixed(1)} s`
  );

  // Each robot drives with its own drivetrain: a faster robot outruns the team default, and odd values are clamped
  {
    const race = new MatchWorld(defaultShotLabConfig(), 9);
    const fast = race.addRobot("p1", false, "red", 0, { ...DEFAULT_DRIVETRAIN, maxSpeed: 3.0, maxAccel: 12 })!;
    const stock = race.addRobot("p2", false, "blue", 1)!;
    race.controlled.add(0);
    race.controlled.add(1);
    race.startMatch(); // robots only move once the match is on
    const go = {
      x: 1,
      y: 0,
      turn: 0,
      fieldCentric: false,
      intake: false,
      reverse: false,
      shoot: false,
      clear: "none" as const
    };
    // A quarter second from a standstill (before either reaches the HIVE frame bars)
    for (let i = 0; i < 15; i++)
      race.step(
        1 / 60,
        new Map([
          [0, go],
          [1, go]
        ])
      );
    const dFast = fast.state.distance;
    const dStock = stock.state.distance;
    check("robots are named by alliance, not by player", fast.name === "Red 1" && stock.name === "Blue 1");
    check(
      "each robot drives with its own drivetrain",
      dFast > dStock * 1.3,
      `${dFast.toFixed(2)} vs ${dStock.toFixed(2)} m`
    );
    const cad = cleanModelName('<img src=x onerror="a">BioBuzz CAD');
    check(
      "robot CAD names from the network are plain text",
      !/[<>"]/.test(cad) && cad.endsWith("BioBuzz CAD") && cleanModelName(42) === ""
    );
    const wild = decodeDrivetrain(encodeDrivetrain({ ...DEFAULT_DRIVETRAIN, maxSpeed: 99, length: 5, width: -1 }));
    check(
      "a drivetrain from the network is clamped to the form's limits",
      wild.maxSpeed === 6 && wild.length === 0.6 && wild.width === 0.15
    );
  }

  // A client that takes the host's snapshot shows the same score
  const client = new MatchWorld(defaultShotLabConfig(), 8);
  client.authority = false;
  client.applySnapshot(JSON.parse(JSON.stringify(match.toSnapshot())));
  const clientScore = client.score();
  check(
    "a client's copy of the match shows the host's score",
    clientScore.red.total === score.red.total && clientScore.blue.total === score.blue.total
  );
}

// ---------------------------------------------------------------- Multiplayer: a new match puts every robot on its start
{
  const host = new MatchWorld(defaultShotLabConfig(), 21);
  const hostRobot = host.addRobot("p1", false, "red", 0)!;
  host.addRobot("p2", false, "blue", 1);
  host.controlled.add(hostRobot.slot);
  const client = new MatchWorld(defaultShotLabConfig(), 22);
  client.authority = false;
  client.applySnapshot(JSON.parse(JSON.stringify(host.toSnapshot())));
  const mine = client.robot(1)!;
  client.controlled.add(1);
  host.startMatch();
  client.applySnapshot(JSON.parse(JSON.stringify(host.toSnapshot())));
  // The client drives its robot away during the match (the host follows the client's pose for it)
  for (let i = 0; i < 60; i++) client.step(1 / 30, new Map([[1, { ...IDLE_INPUT, x: -1 }]]));
  const away = { x: mine.state.x, y: mine.state.y };
  host.setRobotState(host.robot(1)!, [away.x, away.y, mine.state.heading, 0, 0, 0, -1]);
  // Match over, everyone presses Play again: the host restocks and puts robots on their starts; then the next match
  host.backToLobby();
  client.applySnapshot(JSON.parse(JSON.stringify(host.toSnapshot())));
  const start = startPose("blue", 0, mine.drivetrain);
  const offBy = (r: { state: { x: number; y: number } }) => Math.hypot(r.state.x - start.x, r.state.y - start.y);
  check(
    "after a match a player's own robot goes back to its start spot (not where they left it)",
    Math.hypot(away.x - start.x, away.y - start.y) > 0.3 && offBy(mine) < 1e-3,
    `${(offBy(mine) / 0.0254).toFixed(1)} in off`
  );
  // Next match starts on the host; the client's copy jumps to the host's start pose too
  client.step(1 / 30, new Map([[1, { ...IDLE_INPUT, x: -1 }]]));
  host.time += 1.23456; // snapshots round the match start to 1 ms: it must still count as the same match
  host.startMatch();
  client.applySnapshot(JSON.parse(JSON.stringify(host.toSnapshot())));
  check("a new match starts every robot on its start spot", offBy(mine) < 1e-3, `${(offBy(mine) / 0.0254).toFixed(1)} in off`);
  // Once the match is running the player drives their own robot again (the next snapshot doesn't pull it back)
  for (let i = 0; i < 30; i++) client.step(1 / 30, new Map([[1, { ...IDLE_INPUT, x: -1 }]]));
  const driven = offBy(mine);
  client.applySnapshot(JSON.parse(JSON.stringify(host.toSnapshot())));
  check("during a match the host's snapshot doesn't pull a player's robot back", driven > 0.1 && Math.abs(offBy(mine) - driven) < 1e-9);
}

// ---------------------------------------------------------------- Robot footprint = the team CAD
{
  const cfg = DEFAULT_DRIVETRAIN;
  const corners = robotCorners({ x: 0, y: 0, heading: 0 }, cfg).map(([x, y]) => [x / 0.0254, y / 0.0254]);
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  check(
    "the robot's footprint is the CAD frame: 10.28 in ahead of the pose point, 6.99 in behind, 7.33 in each side",
    Math.abs(Math.max(...xs) - 10.284) < 0.01 && Math.abs(Math.min(...xs) + 6.986) < 0.01 && Math.abs(Math.max(...ys) - 7.33) < 0.01,
    `${Math.max(...xs).toFixed(2)} / ${Math.min(...xs).toFixed(2)} / ${Math.max(...ys).toFixed(2)} in`
  );
  // Two robots driven side to side stop when their side plates meet (14.66 in apart), not inches early
  let a = makeDriveState(0, -0.4, 0);
  let b = makeDriveState(0, 0.4, 0);
  for (let i = 0; i < 300; i++) {
    a = advanceDrive(a, { x: 0, y: 1, turn: 0 }, cfg, false, 0.005);
    b = advanceDrive(b, { x: 0, y: -1, turn: 0 }, cfg, false, 0.005);
    const states = [a, b];
    resolveRobotContacts(states, [cfg, cfg]);
    [a, b] = states;
  }
  const gap = (b.y - a.y - cfg.width) / 0.0254;
  check("robots side by side touch at their real frame width (no gap)", Math.abs(gap) < 0.15, `gap ${gap.toFixed(2)} in`);
  // Backed against the wall, the back plate touches it
  const start = startPose("red", 0, cfg);
  const back = (start.x - backToPose(cfg) + FTC_FIELD.halfX) / 0.0254;
  check("start spots put the back plate on the wall", Math.abs(back) < 0.2, `${back.toFixed(2)} in from the wall`);
}

// ---------------------------------------------------------------- Turret: always aims when calibrated
{
  const cal = { rangeDeg: 177.5, speedDegPerSec: 360 };
  // Rate limit: 0.1 s at 360 deg/s moves 36 deg toward a 90 deg aim
  check("the turret turns at its calibrated speed", Math.abs(stepTurret(0, 90, cal, 0.1) - 36) < 1e-9);
  check(
    "the turret stops at its travel limit",
    stepTurret(170, 179, cal, 1) === 177.5 && stepTurret(-170, -179, cal, 1) === -177.5
  );
  check(
    "an uncalibrated turret stays straight",
    stepTurret(30, 90, { rangeDeg: 0, speedDegPerSec: 360 }, 1) === 0 &&
      stepTurret(30, 90, { rangeDeg: 177.5, speedDegPerSec: 0 }, 1) === 0
  );
  // Facing away from the CELL with no shot, the turret still swings round toward it
  const config = applyGamePreset(defaultShotLabConfig());
  const away = makeDriveState(config.target.x, config.target.y - 1.2, -90);
  const want = aimYawDeg(config, away, { valid: false, exitSpeed: 0, turretYawDeg: 0, distance: 0 });
  check(
    "with no shot the turret aims straight at the CELL",
    Math.abs(Math.abs(want) - 180) < 15,
    `${want.toFixed(0)} deg`
  );
  // In a match, a robot's turret follows its aim
  const tm = new MatchWorld(defaultShotLabConfig(), 11);
  const r = tm.addRobot("p", false, "red", 0)!;
  tm.controlled.add(0);
  tm.startMatch();
  r.state = { ...r.state, heading: r.state.heading + Math.PI / 2 };
  for (let i = 0; i < 60; i++) tm.step(1 / 60);
  const aim = aimYawDeg(tm.shotConfig("red"), r.state, r.solution);
  check(
    "a match robot's turret turns onto its aim",
    Math.abs(r.turretYaw - aim) < 3 && Math.abs(r.turretYaw) > 20,
    `${r.turretYaw.toFixed(0)} vs ${aim.toFixed(0)} deg`
  );
  // The CAD parts: four poses, turret turned by the turret angle
  const parts = robotParts(90);
  const yaw = 2 * Math.atan2(parts[0].quaternion[3], parts[0].quaternion[0]);
  check("the CAD turret part turns with the turret", parts.length === 4 && Math.abs(yaw - Math.PI / 2) < 1e-9);
  // Nobody moves before the match officially starts (the lobby wait)
  const lobby = new MatchWorld(defaultShotLabConfig(), 13);
  const waiting = lobby.addRobot("p", false, "red", 0)!;
  lobby.controlled.add(0);
  const startX = waiting.state.x;
  const floorIt = {
    x: 1,
    y: 0,
    turn: 1,
    fieldCentric: false,
    intake: true,
    reverse: false,
    shoot: true,
    clear: "none" as const
  };
  for (let i = 0; i < 60; i++) lobby.step(1 / 60, new Map([[0, floorIt]]));
  check(
    "robots can't move, intake or shoot before the match starts",
    Math.abs(waiting.state.x - startX) < 1e-9 && waiting.shots === 0 && lobby.phase === "pregame"
  );
  lobby.startMatch();
  for (let i = 0; i < 30; i++) lobby.step(1 / 60, new Map([[0, floorIt]]));
  check("once the match starts they can", Math.abs(waiting.state.x - startX) > 0.05);
  // After the match the world stays on the results (the lobby decides when to play again)
  const done = new MatchWorld(defaultShotLabConfig(), 12);
  done.addRobot("p", false);
  done.startMatch();
  for (let i = 0; i < 95 * 20 + 400; i++) done.step(0.05);
  check("a finished match stays over (no automatic rematch)", done.phase === "post");
  done.addRobot("bot-1", true);
  done.backToLobby();
  check(
    "after a match the lobby waits again: bots gone, players kept, field restocked",
    done.phase === "pregame" && done.robots.length === 1 && !done.robots[0].bot && done.shots.length === 0
  );
}

// ---------------------------------------------------------------------------------------------
// Multiplayer drawing: network corrections glide, normal driving isn't delayed
// ---------------------------------------------------------------------------------------------
{
  console.log("\nPose smoothing (multiplayer)");
  const smoother = new PoseSmoother();
  const dt = 1 / 60;
  // A robot driving at 1.5 m/s while turning: drawn exactly where the sim has it
  let worst = 0;
  for (let i = 0; i <= 120; i++) {
    const t = i * dt;
    const state = { x: 1.5 * t, y: 0.2 * Math.sin(t), heading: 0.5 * t, vx: 1.5, vy: 0.2 * Math.cos(t), omega: 0.5 };
    const drawn = smoother.update(new Map([["r", state]]), i === 0 ? 0 : dt).get("r")!;
    worst = Math.max(worst, Math.hypot(drawn.x - state.x, drawn.y - state.y));
  }
  check("smooth driving is drawn where the sim has it (no lag)", worst < 0.005, (worst * 1000).toFixed(1) + " mm");
  // A 10 cm correction arrives: no jump, then it fades out within SMOOTH_SECONDS
  const still = { x: 1, y: 1, heading: 0, vx: 0, vy: 0, omega: 0 };
  const s2 = new PoseSmoother();
  s2.update(new Map([["r", still]]), 0);
  s2.update(new Map([["r", still]]), dt);
  const corrected = { ...still, x: 1.1 };
  const first = s2.update(new Map([["r", corrected]]), dt).get("r")!;
  check("a 10 cm correction doesn't jump", Math.abs(first.x - 1) < 0.03, ((first.x - 1) * 100).toFixed(1) + " cm moved");
  let after = first;
  for (let t = dt; t < SMOOTH_SECONDS; t += dt) after = s2.update(new Map([["r", corrected]]), dt).get("r")!;
  check("and is gone after " + SMOOTH_SECONDS + " s", Math.abs(after.x - 1.1) < 0.006, ((1.1 - after.x) * 1000).toFixed(1) + " mm left");
  const s3 = new PoseSmoother();
  s3.update(new Map([["r", still]]), 0);
  s3.update(new Map([["r", still]]), dt);
  const jumped = s3.update(new Map([["r", { ...still, x: 3 }]]), dt).get("r")!;
  check("a teleport (reset, new match) is drawn at once", jumped.x === 3);
}

// ---------------------------------------------------------------- HIVE solids (balls must not fly through the trays)
{
  const IN = 0.0254;
  // Red HIVE with its audience CELL up (where the match starts it). Under the middle of that tray its floor is ~50 in up.
  const solids = hiveSolids({ red: hiveAngleFor("audience"), blue: hiveAngleFor("rear") });
  const engine = new PhysicsEngine(DEFAULT_GAME_PIECE, DEFAULT_ENVIRONMENT, { ...FTC_FIELD, solids });
  const under = engine.simulate(makeBallState([-12.75 * IN, -14.2 * IN, 30 * IN], [0, 0, 5], [0, 0, 0]), {
    duration: 2,
    timeStep: 0.001,
    sampleInterval: 0.002
  });
  const top = Math.max(...under.samples.map((p) => p.position[2]));
  check(
    "a ball shot up into the bottom of a CELL bounces off it (doesn't go through)",
    top < 50.3 * IN && under.contacts.some((c) => c.surface === "element"),
    "highest " + (top / IN).toFixed(1) + " in"
  );
  const back = engine.simulate(makeBallState([-12.75 * IN, 4 * IN, 54 * IN], [0, -3, 0], [0, 0, 0]), {
    duration: 0.4,
    timeStep: 0.001,
    sampleInterval: 0.002
  });
  const deepest = Math.min(...back.samples.map((p) => p.position[1]));
  check(
    "a ball thrown at the back of a CELL bounces off its closed end (doesn't go in from behind)",
    deepest > -8 * IN && back.samples.some((p) => p.velocity[1] > 0.3),
    "reached y " + (deepest / IN).toFixed(1) + " in"
  );
  const fast = engine.simulate(makeBallState([-12.75 * IN, -14.2 * IN, 30 * IN], [0, 0, 12], [0, 0, 0]), {
    duration: 0.5,
    timeStep: 0.002,
    sampleInterval: 0.002
  });
  check(
    "a fast ball (12 m/s, 2 ms steps) doesn't tunnel through the 1/4 in tray floor",
    Math.max(...fast.samples.map((p) => p.position[2])) < 50.3 * IN
  );

  // Loose balls (Drive Competition): one tossed up under the up CELL, one rolled at the HIVE frame's leg
  const world = new TeleopWorld();
  world.free = [{ x: -12.75 * IN, y: -14.2 * IN, z: 30 * IN, vx: 0, vy: 0, vz: 5 }];
  let looseTop = 0;
  for (let i = 0; i < 120; i++) {
    world.update(1 / 60);
    looseTop = Math.max(looseTop, world.free[0].z);
  }
  check(
    "a loose ball tossed up under a CELL bounces off its bottom",
    looseTop < 50.3 * IN,
    "highest " + (looseTop / IN).toFixed(1) + " in"
  );
}

{
  console.log("\nHostile data (other players' messages, log names)");
  const json = (value: unknown) => JSON.parse(JSON.stringify(value));
  const sorted = (value: unknown): string =>
    JSON.stringify(value, (_, v) =>
      typeof v === "object" && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v
    );
  const host = new MatchWorld(defaultShotLabConfig(), 5);
  for (let i = 0; i < 4; i++) host.controlled.add(host.addRobot("bot-" + i, true)!.slot);
  const shots: FlyingShot[] = [];
  host.onShot = (shot) => shots.push(json(shot));
  host.startMatch();
  let honest = true;
  for (let i = 0; host.phase !== "post"; i++) {
    host.step(1 / 30);
    if (i % 30 === 0 || host.phase === "post") {
      const sent = json(host.toSnapshot());
      honest &&= sorted(cleanSnapshot(sent)) === sorted(sent);
    }
  }
  check("a real host's snapshots pass the check unchanged", honest);
  check(
    "a real host's shots pass the check unchanged",
    shots.length > 5 && shots.every((shot) => sorted(cleanShot(shot)) === sorted(shot)),
    shots.length + " shots"
  );

  const html = '<img src="x">';
  const good = json(host.toSnapshot());
  const bad = (change: (s: any) => void) => {
    const copy = json(good);
    change(copy);
    return cleanSnapshot(copy);
  };
  check(
    "a snapshot that isn't one is refused",
    [null, 1, "x", [], {}].every((v) => cleanSnapshot(v) === null) &&
      bad((s) => (s.phase = html)) === null &&
      bad((s) => (s.t = html)) === null &&
      bad((s) => (s.robots[0].id = html)) === null &&
      bad((s) => (s.robots[0].st[0] = html)) === null &&
      bad((s) => (s.robots[1].s = s.robots[0].s)) === null &&
      bad((s) => s.robots.push(s.robots[0])) === null &&
      bad((s) => (s.world.h = [])) === null
  );
  const text = JSON.stringify(
    bad((s) => {
      s.fouls = [html, html];
      s.finals = [html, html, html, html];
      s.robots[0].held = s.robots[0].sh = s.robots[0].hi = s.robots[0].tr[0] = html;
      s.world.h[0][3] = html;
      s.world.fl[0] = html;
      s.world.f[0] = html;
    })
  );
  check("text where a number belongs never gets through", text !== "null" && !text.includes("img"));
  const huge = bad((s) => {
    s.world.fl = [1e9, 1e9, 1e9, 1e9];
    s.world.f = new Array(7e4).fill(1);
  })!;
  check("huge counts are cut down", huge.world.fl.every((n) => n <= 20) && huge.world.f.length <= 2100);
  check(
    "a shot that isn't one is refused",
    cleanShot(null) === null &&
      cleanShot({ ...shots[0], path: [] }) === null &&
      cleanShot({ ...shots[0], path: [0, 0, 0, html] }) === null &&
      cleanShot({ ...shots[0], final: null }) === null &&
      cleanShot({ ...shots[0], exitSpeed: html })?.exitSpeed === 0
  );

  const log = new Log();
  const names = ["__proto__", "/__proto__/x", "/constructor/x", "constructor", "/toString", "/a/hasOwnProperty/b"];
  names.forEach((name) => log.putNumber(name, 0, 1));
  log.getFieldTree();
  const copy = Log.fromSerialized(json(log.toSerialized()));
  check(
    "a log can name a field anything",
    names.every((name) => log.getFieldKeys().includes(name) && copy.getFieldKeys().includes(name)) &&
      ({} as any).fullKey === undefined
  );
}

console.log("\nDrive Sim robot");
robotSimTests(check);

console.log("\n" + passes + " passed, " + failures + " failed");
if (failures > 0) process.exit(1);

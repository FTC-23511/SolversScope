// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Checks of the Drive Sim's robot (src/shared/physics/robotsim) against hand-worked numbers. Run by simTests.ts. */

import { cellMouth } from "../../src/shared/physics/GamePresets";
import { EMULATOR } from "../../src/shared/physics/RobotConstants";
import { MOTORS } from "../../src/shared/physics/robotsim/MotorCatalog";
import {
  RobotSetup,
  emptySetup,
  makeDrive,
  makeMechanism,
  makeSensor,
  mergeSetup,
  motorSpec,
  readRobotConfig,
  setupProblems,
  writeRobotConfig
} from "../../src/shared/physics/robotsim/RobotSetup";
import { HubOutput, RobotSim } from "../../src/shared/physics/robotsim/RobotSim";
import { teamRobot } from "../../src/shared/physics/robotsim/TeamRobot";

type Check = (name: string, ok: boolean, detail: string) => void;

const START = { x: -0.6, y: -1.3, headingDeg: 0 };

/** Hub outputs with everything off; `set` fills in [hub, port, power] motors and [hub, port, pulse] servos. */
export function outputs(
  hubs: number,
  motors: [number, number, number][] = [],
  servos: [number, number, number][] = [],
  brake = true
): HubOutput[] {
  const out = Array.from({ length: hubs }, () => ({
    m: Array.from({ length: 4 }, () => [
      0,
      brake ? 1 : 0,
      1,
      0,
      0,
      0,
      9200,
      0,
      655360,
      196608,
      0,
      0,
      655360,
      3277,
      0,
      0
    ]),
    s: Array(6).fill(-1),
    o: 0,
    ov: 0
  }));
  for (const [h, p, power] of motors) out[h].m[p][3] = Math.round(power * 32767);
  for (const [h, p, us] of servos) out[h].s[p] = us;
  return out;
}

function bench(
  kind: Parameters<typeof makeMechanism>[0],
  more: object,
  tag = "goBILDA5202SeriesMotor",
  model = "gobilda-312"
): RobotSetup {
  const setup = emptySetup();
  setup.devices = [{ name: "a", tag, hub: 173, port: 0, bus: 0, model, extra: {}, spec: null }];
  setup.mechanisms = [makeMechanism(kind, "part", { drives: [makeDrive("a")], frictionNm: 0, ...more })];
  setup.battery = { volts: 12, ohms: 0.0001, ampHours: 1000 };
  return setup;
}

export function robotSimTests(check: Check) {
  const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

  // A 312 RPM motor with nothing on it: spec free speed, and spec free current
  {
    const setup = bench("roller", { inertiaKgCm2: 1 });
    const sim = new RobotSim(setup, START);
    sim.setOutputs(outputs(1, [[0, 0, 1]]));
    sim.advance(1);
    const [, rpm] = sim.view().mech[setup.mechanisms[0].id];
    const amps = sim.view().motors.a[1];
    check(
      "312 RPM motor reaches its spec free speed and current at 12 V",
      near(rpm, 312, 3) && near(amps, 0.25, 0.03),
      rpm + " RPM, " + amps + " A"
    );
    // The hub reports encoder counts at 537.7 per turn
    const cps = sim.sensors().hv[0][0];
    check("its encoder speed is 537.7 ticks a turn", near(cps, (312 / 60) * 537.7, 60), cps + " ticks/s");
  }
  // Held still it draws stall current
  {
    const setup = bench("arm", { min: 0, max: 0.001, loadLb: 0 });
    const sim = new RobotSim(setup, START);
    sim.setOutputs(outputs(1, [[0, 0, 1]]));
    sim.advance(0.3);
    check(
      "stalled, it draws its 9.2 A stall current",
      near(sim.view().motors.a[1], 9.2, 0.1),
      sim.view().motors.a[1] + " A"
    );
  }
  // A 3:1 reduction turns three times slower
  {
    const setup = bench("roller", { inertiaKgCm2: 1, drives: [makeDrive("a", false, 3)] });
    const sim = new RobotSim(setup, START);
    sim.setOutputs(outputs(1, [[0, 0, 1]]));
    sim.advance(1);
    const rpm = sim.view().mech[setup.mechanisms[0].id][1];
    check("geared 3:1 it turns a third as fast", near(rpm, 104, 1.5), rpm + " RPM");
  }
  // BRAKE stops a spinning mass quicker than FLOAT
  {
    const spin = (brake: boolean) => {
      const setup = bench("flywheel", { inertiaKgCm2: 50 });
      const sim = new RobotSim(setup, START);
      sim.setOutputs(outputs(1, [[0, 0, 1]]));
      sim.advance(2);
      sim.setOutputs(outputs(1, [], [], brake));
      sim.advance(0.15);
      return sim.view().mech[setup.mechanisms[0].id][1];
    };
    const braked = spin(true);
    const floated = spin(false);
    check(
      "BRAKE stops a wheel sooner than FLOAT",
      braked < floated * 0.6 && floated > 50,
      braked + " vs " + floated + " RPM after 0.15 s"
    );
  }
  // At a FLOWER with its arm down, the team robot's ball rides from the bottom of the stack up to the intake
  {
    const setup = teamRobot();
    const sim = new RobotSim(setup, { x: -51.5 * 0.0254, y: -23.392 * 0.0254, headingDeg: 180 }, 1);
    const arm = (sim as any).byId.get(setup.balls.flower.mechanism);
    const at = (): number[] => sim.view().pollen[sim.view().pollen.length - 1];
    const count = sim.view().pollen.length;
    for (let i = 0; i < 100 && (sim as any).onArm.length === 0; i++) {
      arm.q = 0;
      sim.advance(0.005);
    }
    const first = at();
    const during = sim.view().pollen.length;
    sim.advance(setup.balls.flower.secondsPerBall * 0.8);
    const later = at();
    // Log frame: x is -y of the field, y is x of the field
    check(
      "a ball taken from a FLOWER rides up the arm, and none disappears",
      (sim as any).onArm.length === 1 &&
        during === count &&
        Math.hypot(first[0] / 0.0254 - 23.39, first[1] / 0.0254 + 68.04) < 1 &&
        later[1] > first[1] + 0.05,
      [first, later].map((v) => v.map((n) => (n / 0.0254).toFixed(1)).join(",")).join(" -> ") + `, ${count}/${during} balls`
    );
  }
  // An arm too heavy for the motor stays down; a lighter one goes up
  {
    const lift = (loadLb: number) => {
      const setup = bench("arm", { min: 0, max: 90, loadLb, loadArmIn: 12, inertiaKgCm2: 1 });
      const sim = new RobotSim(setup, START);
      const id = setup.mechanisms[0].id;
      sim.setOutputs(outputs(1, [[0, 0, 1]]));
      sim.advance(2);
      return sim.mechanismPosition(id);
    };
    // Stall 2.38 Nm holds 1.75 lb at 12 in level: 1.2 lb goes up, 2.5 lb doesn't
    check(
      "a 312 lifts 1.2 lb on a 12 in arm but not 2.5 lb",
      lift(1.2) > 80 && lift(2.5) < 5,
      lift(1.2).toFixed(0) + " and " + lift(2.5).toFixed(0) + " deg"
    );
  }
  // Servo: pulse to angle, held against its limits, and limp with no pulse
  {
    const setup = bench("hood", { min: -200, max: 200, inertiaKgCm2: 1 }, "Servo", "gobilda-speed");
    const id = setup.mechanisms[0].id;
    const sim = new RobotSim(setup, START);
    sim.setOutputs(outputs(1, [], [[0, 0, 2000]]));
    sim.advance(0.05);
    const early = sim.mechanismPosition(id);
    sim.advance(1);
    const late = sim.mechanismPosition(id);
    check(
      "a 300 deg servo goes 75 deg for 500 us, at its own speed",
      near(late, 75, 1) && early > 5 && early < 35,
      early.toFixed(0) + " deg after 50 ms, then " + late.toFixed(1)
    );
  }
  // Two servos told opposite things fight: the part stops between them
  {
    const setup = bench("turret", { drives: [makeDrive("a"), makeDrive("b")] }, "Servo", "gobilda-torque");
    setup.devices.push({
      name: "b",
      tag: "Servo",
      hub: 173,
      port: 1,
      bus: 0,
      model: "gobilda-torque",
      extra: {},
      spec: null
    });
    const sim = new RobotSim(setup, START);
    sim.setOutputs(
      outputs(
        1,
        [],
        [
          [0, 0, 1900],
          [0, 1, 1100]
        ]
      )
    );
    sim.advance(1);
    const at = sim.mechanismPosition(setup.mechanisms[0].id);
    check("two servos told opposite angles fight to a standstill", Math.abs(at) < 10, at.toFixed(1) + " deg");
  }

  // ------------------------------------------------------------------ The team's robot
  const team = teamRobot();
  const straight: [number, number, number][] = [
    [0, 0, -1],
    [0, 3, -1],
    [0, 1, 1],
    [0, 2, 1]
  ];
  {
    const sim = new RobotSim(team, { x: -1.3, y: -1.3, headingDeg: 0 });
    sim.setOutputs(outputs(2, straight));
    let low = 99;
    let top = 0;
    let slip = false;
    for (let i = 0; i < 100; i++) {
      sim.advance(0.01);
      const v = sim.view();
      low = Math.min(low, v.volts);
      top = Math.max(top, v.speed[0]);
      slip = slip || v.slipping;
    }
    const v = sim.view();
    check(
      "full power drives it straight, near its geared top speed",
      top > 1.5 && top < 1.8 && Math.abs(v.pose[2] - Math.PI / 2) < 0.02,
      top.toFixed(2) + " m/s"
    );
    check("launching sags the battery", low < team.battery.volts - 1 && low > 7, low.toFixed(1) + " V");
    sim.setOutputs(outputs(2));
    sim.advance(1);
    check(
      "and BRAKE stops it",
      Math.hypot(...sim.view().speed.slice(0, 2)) < 0.01,
      sim
        .view()
        .speed.map((s) => s.toFixed(3))
        .join(", ")
    );
  }
  {
    const strafe = new RobotSim(team, { x: 0.3, y: -1.35, headingDeg: 90 });
    strafe.setOutputs(
      outputs(2, [
        [0, 2, -1],
        [0, 1, 1],
        [0, 3, -1],
        [0, 0, 1]
      ])
    );
    strafe.advance(0.5);
    const v = strafe.view().speed;
    check(
      "mecanum wheels strafe left without turning much",
      v[1] > 1 && Math.abs(v[0]) < 0.3,
      v.map((s) => s.toFixed(2)).join(", ")
    );
  }
  {
    // Into the wall at an angle: it squares up and stays inside
    const sim = new RobotSim(team, { x: 1.2, y: -1.2, headingDeg: 20 });
    sim.setOutputs(outputs(2, straight));
    sim.advance(2);
    const b = team.body;
    const heading = sim.heading / (Math.PI / 180);
    const front = sim.x + (b.aheadIn + b.lengthIn / 2) * 0.0254;
    check(
      "driving into a wall squares the robot up against it",
      Math.abs(heading) < 4 && front < 1.8288 + 0.02 && front > 1.75,
      heading.toFixed(1) + " deg, front at " + front.toFixed(3) + " m"
    );
  }
  {
    // Odometry pods count what the robot really did
    const sim = new RobotSim(team, { x: -1.3, y: -1.3, headingDeg: 0 });
    const x0 = sim.x;
    sim.setOutputs(
      outputs(
        2,
        straight.map(([h, p, v]) => [h, p, v * 0.4])
      )
    );
    sim.advance(1);
    const counts = -sim.sensors().dev.octoquad[7] / 505.316944406;
    check(
      "the forward pod reads the distance driven",
      near(counts, (sim.x - x0) / 0.0254, 0.6),
      counts.toFixed(2) + " in vs " + ((sim.x - x0) / 0.0254).toFixed(2)
    );
  }
  {
    // Spinning against a wall: the wall pushes the robot, and the pods roll with it
    const sim = new RobotSim(team, { x: 0.3, y: -1.6, headingDeg: 90 });
    const pod = team.sensors.find((s) => s.kind === "odometry")!;
    let [x, y, h] = [0, 0, 0];
    let last: number[] | null = null;
    const from = [sim.x, sim.y];
    for (let i = 0; i < 400; i++) {
      const spin = i < 250 ? 0.4 : 0;
      sim.setOutputs(
        outputs(2, [
          [0, 0, spin],
          [0, 3, spin],
          [0, 1, spin],
          [0, 2, spin]
        ])
      );
      sim.advance(0.004);
      const d = sim.sensors().dev.octoquad;
      const now = [-d[pod.xPort] / pod.ticksPerInch, -d[pod.yPort] / pod.ticksPerInch, sim.heading];
      if (last !== null) {
        const dh = now[2] - last[2];
        const dx = now[0] - last[0] + pod.podLeft * dh;
        const dy = now[1] - last[1] - pod.podAhead * dh;
        x += dx * Math.cos(h + dh / 2) - dy * Math.sin(h + dh / 2);
        y += dx * Math.sin(h + dh / 2) + dy * Math.cos(h + dh / 2);
        h += dh;
      } else h = now[2];
      last = now;
    }
    const off = Math.hypot(x - (sim.x - from[0]) / 0.0254, y - (sim.y - from[1]) / 0.0254);
    const moved = Math.hypot(sim.x - from[0], sim.y - from[1]) / 0.0254;
    check(
      "odometry keeps its place while a wall pushes the robot",
      moved > 1 && off < 0.1,
      moved.toFixed(1) + " in moved, " + off.toFixed(3) + " in off"
    );
  }
  {
    // Top speeds measured on the real robot: 65.3 in/s forward (Pedro's tuner, 2026-11-29), flywheel 2700 ticks/s
    const sim = new RobotSim(team, { x: -1.4, y: -1.3, headingDeg: 0 });
    const flywheel = team.mechanisms.find((m) => m.kind === "flywheel")!.id;
    let top = 0;
    for (let i = 0; i < 140; i++) {
      sim.setOutputs(
        outputs(2, [
          [0, 0, -1],
          [0, 3, -1],
          [0, 1, 1],
          [0, 2, 1]
        ])
      );
      const from = sim.x;
      sim.advance(0.01);
      top = Math.max(top, (sim.x - from) / 0.01 / 0.0254);
    }
    check(
      "top speed is within 6% of the real robot's 65.3 in/s",
      Math.abs(top / 65.3 - 1) < 0.06,
      top.toFixed(1) + " in/s"
    );
    for (let i = 0; i < 500; i++) {
      sim.setOutputs(
        outputs(2, [
          [1, 2, -1],
          [1, 3, 1]
        ])
      );
      sim.advance(0.01);
    }
    const ticks = (Math.abs(sim.mechanismSpeed(flywheel)) / 360) * 0.769 * 28;
    check(
      "flywheel tops out within 6% of the real robot's 2700 ticks/s",
      Math.abs(ticks / 2700 - 1) < 0.06,
      ticks.toFixed(0) + " ticks/s"
    );
  }
  {
    // The shots measured on the real robot (robot code: SHOT_MAP and PRESET_HOOD_TABLE, 2026-12): inches from the turret
    // to the CELL's mouth, flywheel ticks/s, hood servo position. Every one scored there
    const measured = [
      [28.25, 1750, 0.562],
      [34.01, 1750, 0.562],
      [44, 1932, 0.489],
      [47.3, 1950, 0.452],
      [52.7, 1975, 0.452],
      [63.4, 2025, 0.462],
      [71.2, 2075, 0.492],
      [50.2, 1925, 0.437],
      [50.2, 1950, 0.4431],
      [50.2, 1975, 0.4504],
      [50.2, 2000, 0.4569],
      [50.2, 2125, 0.437],
      [50.2, 1925, 0.477]
    ];
    const mouth = cellMouth("red", "audience").center;
    const spread = [EMULATOR.shotSpeedSpreadPct, EMULATOR.shotAngleSpreadDeg];
    EMULATOR.shotSpeedSpreadPct = EMULATOR.shotAngleSpreadDeg = 0;
    const missed = measured.filter(([inches, ticks, hood]) => {
      const back = Math.min(inches, 43); // As far out as the wall allows, then to the side
      const side = Math.sqrt(inches * inches - back * back);
      const aim = Math.atan2(back, side);
      const g = team.balls.shooter;
      const x = mouth[0] - (side + g.turretX * Math.cos(aim)) * 0.0254;
      const y = mouth[1] - (back + g.turretX * Math.sin(aim)) * 0.0254;
      const sim = new RobotSim(team, { x, y, headingDeg: (aim * 180) / Math.PI }) as any;
      sim.byId.get(g.turret).q = 0;
      sim.byId.get(g.hood).q = ((0.61 - hood) * 85 * Math.PI) / 180;
      sim.byId.get(g.flywheel).w = ((ticks / 28) * 2 * Math.PI) / 0.769;
      sim.launch();
      for (let i = 0; i < 2500 && sim.flights.length > 0; i++) sim.fly(0.001);
      return sim.scored !== 1;
    });
    [EMULATOR.shotSpeedSpreadPct, EMULATOR.shotAngleSpreadDeg] = spread;
    check("the shots measured on the real robot go in here too", missed.length <= 1, 13 - missed.length + " of 13");
  }
  {
    // Every preload goes out, and the wheel slows down for each
    // From in front of blue's up CELL, 52.7 in out (a SHOT_MAP spot), the turret straight ahead
    const mouth = cellMouth("blue", "rear").center;
    const sim = new RobotSim(team, {
      x: mouth[0] + 0.763,
      y: mouth[1] + 1.1,
      headingDeg: (Math.atan2(-1.1, -0.763) * 180) / Math.PI
    });
    const hoodUs = 1698 - 13.43 / (300 / 2000 / 3.176);
    const run = (feed: number): HubOutput[] => {
      const o = outputs(
        2,
        [
          [1, 0, feed],
          [1, 1, -feed]
        ],
        [
          [0, 1, hoodUs],
          [0, 2, 3000 - hoodUs],
          [0, 0, feed > 0 ? 1536 : 1860],
          [0, 3, 1535],
          [0, 4, 1535]
        ]
      );
      for (const [p, sign] of [
        [2, -1],
        [3, 1]
      ]) {
        const speed = Math.abs(sim.mechanismSpeed(flywheel)) / 360;
        o[1].m[p][3] = sign * Math.round(Math.max(0, Math.min(1, 0.73 + (91.8 - speed) * 0.1)) * 32767);
      }
      return o;
    };
    const flywheel = team.mechanisms.find((m) => m.kind === "flywheel")!.id;
    for (let i = 0; i < 300; i++) {
      sim.setOutputs(run(0));
      sim.advance(0.01);
    }
    const before = sim.mechanismSpeed(flywheel);
    let least = before;
    for (let i = 0; i < 350; i++) {
      sim.setOutputs(run(0.7));
      sim.advance(0.01);
      least = Math.min(least, sim.mechanismSpeed(flywheel));
    }
    const v = sim.view();
    check(
      "the stopper holds the preloads until it opens, then all 4 go out",
      v.fired === 4 && v.held.length === 0,
      v.fired + " fired"
    );
    const drop = (1 - least / before) * 100;
    check("each ball slows the flywheel a few percent", drop > 2 && drop < 15, drop.toFixed(1) + "%");
    check(
      "a shot at the code's own speed and hood angle goes in the CELL",
      v.scored >= 3,
      v.scored + " of 4 at " + v.exitSpeed.toFixed(2) + " m/s"
    );
  }
  {
    // Rollers turning in pick a ball up; turning out, they spit it back
    const sim = new RobotSim(team, { x: -1.0, y: -1.2, headingDeg: 0 });
    sim.path = [];
    sim.world.free = [];
    sim.world.addFloorPiece(-1.0 + 0.4, -1.2);
    const intake: [number, number, number][] = [
      [1, 0, 1],
      [1, 1, -1]
    ];
    sim.setOutputs(
      outputs(2, [...straight.map(([h, p, v]) => [h, p, v * 0.3] as [number, number, number]), ...intake])
    );
    sim.advance(0.8);
    const took = sim.path.length;
    sim.setOutputs(
      outputs(2, [
        [1, 0, -1],
        [1, 1, 1]
      ])
    );
    sim.advance(2.5);
    check(
      "the intake takes a ball in and reverse puts it back on the floor",
      took === 1 && sim.path.length === 0 && sim.world.free.length === 1,
      took + " in, then " + sim.path.length
    );
    sim.setOutputs(
      outputs(
        2,
        straight.map(([h, p, v]) => [h, p, v * 0.3])
      )
    );
    sim.advance(0.8);
    check("with the rollers off it only pushes the ball", sim.path.length === 0, sim.path.length + " held");
  }
  {
    const xml = writeRobotConfig(team);
    const back = readRobotConfig(xml, team);
    check(
      "the configuration file survives a round trip",
      JSON.stringify(back.devices) ===
        JSON.stringify(team.devices.slice().sort((a, b) => Number(b.hub === 173) - Number(a.hub === 173))) &&
        back.hubs.length === 2,
      back.devices.length + " devices"
    );
    const fresh = { ...emptySetup(), ...readRobotConfig(xml) };
    check(
      "an imported file asks which motors and servos they are instead of guessing",
      fresh.devices.every((d) => motorSpec(d) === null) && setupProblems(fresh)[0].includes("BR, BL, FL, FR"),
      setupProblems(fresh)[0]
    );
    {
      // Typed-in numbers belong to that one motor, and survive saving
      const setup = bench("roller", { inertiaKgCm2: 1 });
      const own = { ...MOTORS.find((m) => m.id === "gobilda-435")!, id: "custom", name: "Ours", freeRpm: 500 };
      setup.devices[0] = { ...setup.devices[0], model: "custom", spec: own };
      const sim = new RobotSim(mergeSetup(JSON.parse(JSON.stringify(setup))), START);
      sim.setOutputs(outputs(1, [[0, 0, 1]]));
      sim.advance(1);
      const [, rpm] = sim.view().mech[setup.mechanisms[0].id];
      check("a custom motor turns at the RPM typed in", near(rpm, 500, 5), rpm + " RPM");
      setup.devices[0] = { ...setup.devices[0], model: "", spec: null };
      const off = new RobotSim(setup, START);
      off.setOutputs(outputs(1, [[0, 0, 1]]));
      off.advance(0.5);
      check("a motor nobody chose doesn't turn", off.view().mech[setup.mechanisms[0].id][1] === 0, "");
      const old: any = JSON.parse(JSON.stringify(setup));
      old.devices[0] = { ...old.devices[0], model: "custom", spec: undefined };
      delete old.devices[0].spec;
      old.customMotor = own;
      check(
        "custom motors in older saved setups still load",
        motorSpec(mergeSetup(old).devices[0])?.freeRpm === 500,
        ""
      );
    }
    check(
      "the team robot has nothing left to set up",
      setupProblems(team).length === 0,
      setupProblems(team).join(" | ")
    );
    check(
      "a saved setup loads back the same",
      JSON.stringify(mergeSetup(JSON.parse(JSON.stringify(team)))) === JSON.stringify(team),
      ""
    );
    check(
      "an empty robot sits still and says what is missing",
      setupProblems(emptySetup()).length > 0,
      setupProblems(emptySetup()).join(" | ")
    );
  }
  {
    // Same robot, twice: sensors and physics stay finite for a full match of flat-out driving
    const setup = teamRobot();
    setup.sensors.push(makeSensor("distance", "octoquad"));
    const sim = new RobotSim(setup, START);
    const begin = Date.now();
    for (let i = 0; i < 1200; i++) {
      const w = (k: number) => Math.sin(i / (17 + k * 5));
      sim.setOutputs(
        outputs(
          2,
          [
            [0, 0, w(0)],
            [0, 1, w(1)],
            [0, 2, w(2)],
            [0, 3, w(3)],
            [1, 0, w(4)],
            [1, 1, -w(4)],
            [1, 2, -1],
            [1, 3, 1]
          ],
          [
            [0, 0, 1536],
            [0, 3, 1500 + 900 * w(5)],
            [0, 4, 1500 + 900 * w(5)]
          ]
        )
      );
      sim.advance(0.01);
    }
    const v = sim.view();
    const took = (Date.now() - begin) / 12000;
    const inside = Math.abs(sim.x) < 1.83 && Math.abs(sim.y) < 1.83;
    check(
      "12 s of wild driving stays on the field and finite",
      inside && [...v.pose, v.volts, ...v.speed].every(isFinite),
      v.pose.map((p) => p.toFixed(2)).join(",")
    );
    check("and runs well faster than real time", took < 0.35, (took * 100).toFixed(0) + "% of real time");
  }
  check(
    "every motor's numbers make sense",
    MOTORS.every((m) => m.stallAmps > m.freeAmps && m.stallNm > 0 && m.ticksPerRev >= 28),
    ""
  );
}

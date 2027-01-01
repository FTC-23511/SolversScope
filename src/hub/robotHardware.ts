// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The Drive Sim's Hardware page: what is plugged in, which motor turns what through which gears, encoders, sensors, the balls'
 * way through the robot, weight and battery (RobotSetup.ts). It says how the robot is built, never what it does.
 */

import { ENCODERS, MOTORS, MotorSpec, ODOMETRY_PODS, SERVOS, ServoSpec } from "../shared/physics/robotsim/MotorCatalog";
import {
  DEVICE_TAGS,
  DevicePort,
  MECHANISM_KINDS,
  Mechanism,
  MechanismKind,
  RobotSetup,
  Sensor,
  SensorKind,
  deviceClass,
  makeDevice,
  makeDrive,
  makeEncoderWire,
  makeMechanism,
  makeSensor,
  motorSpec,
  podTicksPerInch,
  sensorKindFor,
  servoSpec,
  setupProblems
} from "../shared/physics/robotsim/RobotSetup";
import type { RobotSimView } from "../shared/physics/robotsim/RobotSim";

type Option = [value: string | number | boolean, label: string];

const SENSOR_LABELS: Record<SensorKind, string> = {
  absoluteEncoder: "Absolute encoder (analog)",
  limit: "Limit / magnetic switch",
  beam: "Beam break on the ball path",
  distance: "Distance sensor",
  color: "Color sensor on the ball path",
  imu: "IMU",
  odometry: "Odometry computer (Pinpoint, OctoQuad)",
  otos: "SparkFun OTOS",
  camera: "Camera"
};

const AXES: Option[] = [
  ["x", "x (forward)"],
  ["y", "y (left)"],
  ["z", "z (up)"]
];
/** Makers list torque in kg·cm. */
const KGCM = 0.0980665;
const RADPS_PER_RPM = (2 * Math.PI) / 60;

const FACES: Option[] = ["UP", "DOWN", "FORWARD", "BACKWARD", "LEFT", "RIGHT"].map((f) => [f, f.toLowerCase()]);

export interface HardwareHost {
  setup(): RobotSetup;
  /** A value changed (saved, and sent to the sim a moment later). */
  changed(): void;
  jog(device: string, value: number | null): void;
  /** Moving parts of the chosen CAD, by component number. */
  parts(): string[];
  editParts(): void;
}

export default class RobotHardwarePanel {
  /** Groups left open, so a rebuild doesn't close what you're working on. */
  private open = new Set<string>();
  private readouts: { element: HTMLElement; read: (v: RobotSimView) => string }[] = [];
  private problems: HTMLElement | null = null;
  /** Lines worked out from the numbers on the page. */
  private results: (() => void)[] = [];

  constructor(
    private root: HTMLElement,
    private host: HardwareHost
  ) {}

  /** Live positions, speeds and currents beside each part. */
  update(view: RobotSimView) {
    for (const { element, read } of this.readouts) {
      const text = read(view);
      if (element.textContent !== text) element.textContent = text;
    }
  }

  private changed(rebuild = false) {
    this.host.changed();
    if (rebuild) this.build();
    else {
      this.showProblems();
      for (const show of this.results) show();
    }
  }

  private showProblems() {
    if (this.problems === null) return;
    const list = setupProblems(this.host.setup());
    this.problems.replaceChildren();
    const title = document.createElement("b");
    title.textContent = list.length === 0 ? "✓ Everything is connected" : "Still to do (" + list.length + ")";
    this.problems.appendChild(title);
    this.problems.classList.toggle("ok", list.length === 0);
    for (const text of list) {
      const line = document.createElement("div");
      line.textContent = "• " + text;
      this.problems.appendChild(line);
    }
  }

  // ------------------------------------------------------------------------------------------------ Form pieces

  private group(parent: HTMLElement, key: string, title: string, note = ""): HTMLElement {
    const details = document.createElement("details");
    details.open = this.open.has(key);
    details.addEventListener("toggle", () => {
      if (!details.isConnected) return;
      if (details.open) this.open.add(key);
      else this.open.delete(key);
    });
    const summary = document.createElement("summary");
    summary.textContent = title;
    details.appendChild(summary);
    if (note !== "") this.note(details, note);
    parent.appendChild(details);
    return details;
  }

  private note(parent: HTMLElement, text: string) {
    const note = document.createElement("div");
    note.className = "shotlab-note";
    note.textContent = text;
    parent.appendChild(note);
  }

  private row(parent: HTMLElement, label: string, input: HTMLElement, unit: string | null, help: string, kind = "") {
    const row = document.createElement("label");
    row.className = "shotlab-row " + kind;
    row.title = help;
    const text = document.createElement("span");
    text.textContent = label;
    if (kind === "checkbox") row.append(input, text);
    else row.append(text, input);
    if (unit !== null) {
      const u = document.createElement("span");
      u.className = "unit";
      u.textContent = unit;
      row.appendChild(u);
    }
    parent.appendChild(row);
  }

  private num(
    parent: HTMLElement,
    label: string,
    on: any,
    key: string | number,
    unit = "",
    help = "",
    least = -Infinity
  ) {
    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    const show = () => (input.value = (Math.round(on[key] * 1e5) / 1e5).toString());
    show();
    input.addEventListener("change", () => {
      const value = Number(input.value);
      if (input.value.trim() === "" || !isFinite(value) || value < least) return void show();
      on[key] = value;
      this.changed();
    });
    this.row(parent, label, input, unit, help);
  }

  private text(
    parent: HTMLElement,
    label: string,
    on: any,
    key: string,
    help = "",
    after?: (old: string, now: string) => void
  ) {
    const input = document.createElement("input");
    input.type = "text";
    input.spellcheck = false;
    input.value = on[key];
    input.addEventListener("change", () => {
      const old = on[key];
      const now = input.value.trim();
      if (now === "" || now === old) return void (input.value = old);
      on[key] = now;
      after?.(old, now);
      this.changed(true);
    });
    this.row(parent, label, input, null, help, "select");
  }

  private select(
    parent: HTMLElement,
    label: string,
    on: any,
    key: string,
    options: Option[],
    help = "",
    rebuild = false
  ) {
    const input = document.createElement("select");
    const current = on[key];
    const known = options.some(([value]) => value === current);
    for (const [value, name] of known ? options : [[current, current + " (missing)"] as Option, ...options]) {
      const option = document.createElement("option");
      option.value = String(value);
      option.textContent = name;
      option.selected = value === current;
      input.appendChild(option);
    }
    input.addEventListener("change", () => {
      const picked = options.find(([value]) => String(value) === input.value);
      if (picked === undefined) return;
      on[key] = picked[0];
      this.changed(rebuild);
    });
    this.row(parent, label, input, null, help, "select");
  }

  private check(parent: HTMLElement, label: string, on: any, key: string, help = "", rebuild = false) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = on[key];
    input.addEventListener("change", () => {
      on[key] = input.checked;
      this.changed(rebuild);
    });
    this.row(parent, label, input, null, help, "checkbox");
  }

  private buttons(parent: HTMLElement, ...items: [label: string, title: string, click: () => void][]) {
    const row = document.createElement("div");
    row.className = "robotsim-buttons";
    for (const [label, title, click] of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.title = title;
      button.addEventListener("click", click);
      row.appendChild(button);
    }
    parent.appendChild(row);
  }

  private remove(parent: HTMLElement, what: string, list: unknown[], item: unknown) {
    this.buttons(parent, [
      "Remove " + what,
      "",
      () => {
        list.splice(list.indexOf(item), 1);
        this.changed(true);
      }
    ]);
  }

  /** A line worked out from the setup, kept up to date as numbers change. */
  private result(parent: HTMLElement, text: () => string) {
    const element = document.createElement("div");
    element.className = "robotsim-result";
    parent.appendChild(element);
    const show = () => {
      element.textContent = text();
      element.hidden = element.textContent === "";
    };
    show();
    this.results.push(show);
  }

  private readout(parent: HTMLElement, read: (v: RobotSimView) => string) {
    const element = document.createElement("div");
    element.className = "robotsim-live";
    parent.appendChild(element);
    this.readouts.push({ element, read });
  }

  // ------------------------------------------------------------------------------------------------ The page

  build() {
    const setup = this.host.setup();
    const scroll = this.root.parentElement?.scrollTop ?? 0;
    this.root.replaceChildren();
    this.readouts = [];
    this.results = [];
    this.problems = document.createElement("div");
    this.problems.className = "robotsim-problems";
    this.root.appendChild(this.problems);
    this.showProblems();
    this.devices(setup);
    this.mechanisms(setup);
    this.encoders(setup);
    this.sensors(setup);
    this.balls(setup);
    this.body(setup);
    if (this.root.parentElement !== null) this.root.parentElement.scrollTop = scroll;
  }

  private names(cls: string): Option[] {
    return this.host
      .setup()
      .devices.filter((d) => deviceClass(d.tag) === cls)
      .map((d) => [d.name, d.name]);
  }

  private mechanismOptions(none: string, kinds?: MechanismKind[]): Option[] {
    return [
      ["", none],
      ...this.host
        .setup()
        .mechanisms.filter((m) => kinds === undefined || kinds.includes(m.kind))
        .map((m) => [m.id, m.name] as Option)
    ];
  }

  /** A device's new name follows it everywhere it is used. */
  private renamed(old: string, now: string) {
    const setup = this.host.setup();
    for (const m of setup.mechanisms) for (const d of m.drives) if (d.device === old) d.device = now;
    for (const s of setup.sensors) if (s.device === old) s.device = now;
    for (const e of setup.encoders) {
      if (e.port === old) e.port = now;
      if (e.source === "motor:" + old) e.source = "motor:" + now;
    }
  }

  private devices(setup: RobotSetup) {
    const section = this.group(
      this.root,
      "devices",
      "1 · Ports (" + setup.devices.length + ")",
      "What is plugged in where. Names must match your code's hardwareMap names. Import your robot's configuration file to fill this in, then say which motor or servo each one is: the file doesn't."
    );
    const hubs: Option[] = setup.hubs.map((h) => [h.address, h.name]);
    for (const hub of setup.hubs) {
      const box = this.group(section, "hub" + hub.address, "Hub: " + hub.name);
      this.text(box, "Name", hub, "name");
      const holder = { address: hub.address };
      this.select(
        box,
        "Address",
        holder,
        "address",
        [
          [173, "173 (Control Hub)"] as Option,
          ...Array.from({ length: 10 }, (_, i) => [i + 1, String(i + 1)] as Option)
        ].filter(([a]) => a === hub.address || !setup.hubs.some((h) => h.address === a)),
        "",
        true
      );
      box.addEventListener("change", () => {
        if (holder.address === hub.address) return;
        for (const d of setup.devices) if (d.hub === hub.address) d.hub = holder.address;
        hub.address = holder.address;
        this.changed(true);
      });
      if (setup.hubs.length > 1) this.remove(box, "hub", setup.hubs, hub);
    }
    for (const device of setup.devices) this.device(section, setup, device, hubs);
    this.buttons(
      section,
      ["+ Motor", "", () => this.addDevice("goBILDA5202SeriesMotor", "motor")],
      ["+ Servo", "", () => this.addDevice("Servo", "servo")],
      ["+ Sensor", "", () => this.addDevice("DigitalDevice", "sensor")],
      [
        "+ Expansion Hub",
        "",
        () => {
          const free = [2, 3, 4, 5, 6].find((a) => !setup.hubs.some((h) => h.address === a)) ?? 7;
          setup.hubs.push({ name: "Expansion Hub " + free, address: free });
          this.changed(true);
        }
      ]
    );
  }

  private addDevice(tag: string, base: string) {
    const setup = this.host.setup();
    let n = 1;
    while (setup.devices.some((d) => d.name === base + n)) n++;
    const cls = deviceClass(tag);
    const ports = cls === "servo" ? 6 : cls === "digital" ? 8 : 4;
    let hub = setup.hubs[0]?.address ?? 173;
    let port = 0;
    search: for (const h of setup.hubs) {
      for (let p = 0; p < ports; p++) {
        if (!setup.devices.some((d) => d.hub === h.address && d.port === p && deviceClass(d.tag) === cls)) {
          hub = h.address;
          port = p;
          break search;
        }
      }
    }
    setup.devices.push(makeDevice({ name: base + n, tag, hub, port }));
    this.open.add("device" + base + n);
    this.changed(true);
  }

  private device(parent: HTMLElement, setup: RobotSetup, device: DevicePort, hubs: Option[]) {
    const cls = deviceClass(device.tag);
    const hub = setup.hubs.find((h) => h.address === device.hub);
    const where =
      hub === undefined
        ? "not on a hub"
        : hub.name + (cls === "i2c" ? " I2C " + device.bus : " " + cls + " " + device.port);
    const box = this.group(parent, "device" + device.name, device.name + " — " + where + this.summary(device));
    this.text(box, "Name in code", device, "name", "", (old, now) => {
      this.open.add("device" + now);
      this.renamed(old, now);
    });
    const tags: Option[] = DEVICE_TAGS.map((d) => [d.tag, d.label]);
    if (!tags.some(([t]) => t === device.tag)) tags.unshift([device.tag, device.tag]);
    this.select(box, "Type", device, "tag", tags, "The type chosen in the robot configuration", true);
    if (cls === "motor") this.motorSpecs(box, setup, device);
    else if (cls === "servo") this.servoSpecs(box, device);
    else this.model(box, device);
    if (device.hub >= 0) {
      this.select(box, "Hub", device, "hub", hubs, "", true);
      if (cls === "i2c")
        this.select(
          box,
          "I2C bus",
          device,
          "bus",
          [0, 1, 2, 3].map((p) => [p, String(p)]),
          "",
          true
        );
      else {
        const count = cls === "servo" ? 6 : cls === "digital" ? 8 : 4;
        this.select(
          box,
          "Port",
          device,
          "port",
          Array.from({ length: count }, (_, p) => [p, String(p)] as Option),
          "",
          true
        );
      }
    }
    if (cls === "motor" || cls === "servo") this.tester(box, device.name, cls);
    this.remove(box, "device", setup.devices, device);
  }

  /** What it is, for the closed row: "312 RPM", or that it still has to be chosen. */
  private summary(device: DevicePort): string {
    const cls = deviceClass(device.tag);
    if (cls === "motor") {
      const spec = motorSpec(device);
      return " · " + (spec === null ? "which motor?" : Math.round(spec.freeRpm) + " RPM");
    }
    if (cls === "servo") return " · " + (servoSpec(device)?.name ?? "which servo?");
    return device.model === "" ? "" : " · " + device.model;
  }

  /** The product name, for sensors: the type above decides how it works. */
  private model(parent: HTMLElement, on: { model: string }) {
    const input = document.createElement("input");
    input.type = "text";
    input.spellcheck = false;
    input.placeholder = "brand and part number";
    input.value = on.model;
    input.addEventListener("change", () => {
      on.model = input.value.trim();
      this.changed(true);
    });
    this.row(parent, "Model", input, null, "Just a note for your team: the Type decides how it works", "select");
  }

  /** The dropdown that fills in the boxes below it. */
  private modelSelect(box: HTMLElement, label: string, device: DevicePort, list: (MotorSpec | ServoSpec)[]) {
    const choice = { model: device.model };
    const options: Option[] = [
      ...(device.model === "" ? [["", "choose…"] as Option] : []),
      ...list.map((m) => [m.id, m.name] as Option),
      ["custom", "Custom (type its numbers)"]
    ];
    this.select(box, label, choice, "model", options, "Fills in the numbers below");
    box.lastElementChild!.addEventListener("change", () => {
      if (choice.model === device.model) return;
      if (choice.model === "custom") this.customize(device, list, true);
      else {
        device.model = choice.model;
        device.spec = null;
      }
      this.changed(true);
    });
  }

  /** Gives a device its own copy of the numbers, so changing one doesn't change the others. */
  private customize(device: DevicePort, list: (MotorSpec | ServoSpec)[], picked = false) {
    if (device.model === "custom" && device.spec !== null) return;
    const from = list.find((m) => m.id === device.model);
    const base = from ?? list.find((m) => m.id === "gobilda-312") ?? list[0];
    device.spec = { ...base, id: "custom", name: from === undefined || picked ? "Custom" : from.name + " (changed)" };
    device.model = "custom";
  }

  /** One number of a motor or servo. `per` = what one of the shown unit is in the stored one. */
  private specNum(
    box: HTMLElement,
    device: DevicePort,
    list: (MotorSpec | ServoSpec)[],
    label: string,
    key: string,
    unit: string,
    help: string,
    least: number,
    show = (v: number) => v,
    store = (v: number) => v
  ) {
    const spec = (list.find((m) => m.id === device.model) ?? device.spec) as any;
    const holder = { value: show(spec[key]) };
    this.num(box, label, holder, "value", unit, help, least);
    box.lastElementChild!.addEventListener("change", () => {
      if (holder.value === show(spec[key])) return;
      this.customize(device, list);
      (device.spec as any)[key] = store(holder.value);
      this.changed(true);
    });
  }

  private specName(box: HTMLElement, device: DevicePort) {
    if (device.model === "custom" && device.spec !== null)
      this.text(box, "Model name", device.spec, "name", "Brand and part number");
  }

  private motorSpecs(box: HTMLElement, setup: RobotSetup, device: DevicePort) {
    this.modelSelect(box, "Motor model", device, MOTORS);
    if (motorSpec(device) === null) {
      this.note(
        box,
        "Pick the RPM printed on the motor. The configuration file doesn't say, and it won't turn until you do."
      );
      return;
    }
    this.specName(box, device);
    const kgcm: [(v: number) => number, (v: number) => number] = [(v) => v / KGCM, (v) => v * KGCM];
    const add = this.specNum.bind(this, box, device, MOTORS);
    add("Speed", "freeRpm", "RPM", "Output shaft at 12 V with nothing on it: the RPM printed on the motor", 1);
    add(
      "Gearbox",
      "gearing",
      ": 1",
      "The gearbox built into the motor (1 = none). Gears and belts you added go under part 2.",
      0.1
    );
    add("Encoder", "ticksPerRev", "per turn", "Encoder counts per turn of the output shaft", 1);
    add("Stall torque", "stallNm", "kg·cm", "At 12 V, held still", 0.01, ...kgcm);
    add("Stall current", "stallAmps", "A", "At 12 V, held still", 0.3);
    add("Free current", "freeAmps", "A", "At 12 V with nothing on it", 0);
    const spec = motorSpec(device)!;
    const turn = { ccw: spec.ccw };
    this.select(
      box,
      "Positive power",
      turn,
      "ccw",
      [
        [true, "turns the shaft counter-clockwise"],
        [false, "turns the shaft clockwise"]
      ],
      "Looking at the shaft, with the red wire on +"
    );
    box.lastElementChild!.addEventListener("change", () => {
      this.customize(device, MOTORS);
      (device.spec as MotorSpec).ccw = turn.ccw;
      this.changed(true);
    });
    const wheels = setup.mechanisms.filter((m) => m.kind === "wheel").flatMap((m) => m.drives.map((d) => d.device));
    const others = setup.devices.filter(
      (d) => d !== device && wheels.includes(d.name) && deviceClass(d.tag) === "motor"
    );
    if (wheels.includes(device.name) && others.length > 0) {
      this.buttons(box, [
        "Use this motor for every drive wheel",
        "Copies these numbers to " + others.map((d) => d.name).join(", "),
        () => {
          for (const d of others) {
            d.model = device.model;
            d.spec = device.spec === null ? null : { ...device.spec };
          }
          this.changed(true);
        }
      ]);
    }
  }

  private servoSpecs(box: HTMLElement, device: DevicePort) {
    this.modelSelect(box, "Servo model", device, SERVOS);
    if (servoSpec(device) === null) {
      this.note(box, "Pick the servo's model. The configuration file doesn't say, and it won't turn until you do.");
      return;
    }
    this.specName(box, device);
    const add = this.specNum.bind(this, box, device, SERVOS);
    const flip = (v: number) => 60 / v;
    add("Speed", "degPerSec", "s / 60°", "Seconds for 60 degrees at 6 V, as makers list it", 0.001, flip, flip);
    add(
      "Stall torque",
      "stallNm",
      "kg·cm",
      "At 6 V",
      0.01,
      (v) => v / KGCM,
      (v) => v * KGCM
    );
    add("Stall current", "stallAmps", "A", "At 6 V", 0);
    add("Travel", "travelDeg", "deg", "How far it turns from a 500 to a 2500 µs pulse", 1);
  }

  /** How fast a part ends up going, so a wrong motor or gear ratio is easy to spot. */
  private speedText(setup: RobotSetup, m: Mechanism): string {
    let rpm = Infinity;
    let torque = 0;
    for (const drive of m.drives) {
      const device = setup.devices.find((d) => d.name === drive.device);
      if (device === undefined || !(drive.ratio > 0)) continue;
      const servo = deviceClass(device.tag) === "servo";
      const spec = servo ? servoSpec(device) : motorSpec(device);
      if (spec === null) return "Speed: say which motor " + device.name + " is, under Ports";
      const free = servo ? ((spec as ServoSpec).degPerSec / 6) * (setup.servoVolts / 6) : (spec as MotorSpec).freeRpm;
      rpm = Math.min(rpm, free / drive.ratio);
      torque += spec.stallNm * drive.ratio * (servo ? setup.servoVolts / 6 : 1);
    }
    if (rpm === Infinity) return "";
    const rim = (rpm * RADPS_PER_RPM * m.diameterIn) / 2;
    const push = " · " + (torque / KGCM).toFixed(1) + " kg·cm";
    if (m.kind === "slide") return "Top speed: " + rim.toFixed(1) + " in/s";
    if (m.kind === "wheel")
      return (
        "Top speed: " +
        Math.round(rpm) +
        " RPM = " +
        rim.toFixed(1) +
        " in/s driving (a little less in practice)" +
        push
      );
    if (m.kind === "roller" || m.kind === "flywheel")
      return "Top speed: " + Math.round(rpm) + " RPM = " + rim.toFixed(0) + " in/s at its surface" + push;
    return "Top speed: " + Math.round(rpm * 6) + " deg/s" + push;
  }

  /** Runs one motor or servo by hand, like the Robot Controller's own hardware test. */
  private tester(parent: HTMLElement, name: string, cls: "motor" | "servo") {
    const row = document.createElement("div");
    row.className = "robotsim-test";
    const slider = document.createElement("input");
    slider.type = "range";
    const motor = cls === "motor";
    slider.min = motor ? "-100" : "500";
    slider.max = motor ? "100" : "2500";
    slider.step = motor ? "5" : "10";
    slider.value = motor ? "0" : "1500";
    slider.title = motor
      ? "Hold and drag to run it. It stops when you let go."
      : "Drag to move it. Press Off to let go of it.";
    const label = document.createElement("span");
    const show = (text: string) => (label.textContent = text);
    show(motor ? "0%" : "off");
    slider.addEventListener("input", () => {
      const value = Number(slider.value);
      this.host.jog(name, motor ? value / 100 : value);
      show(motor ? value + "%" : value + " µs");
    });
    const off = () => {
      this.host.jog(name, null);
      slider.value = motor ? "0" : "1500";
      show(motor ? "0%" : "off");
    };
    row.append("Test", slider, label);
    if (motor) for (const event of ["change", "pointerup", "blur"]) slider.addEventListener(event, off);
    else {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Off";
      button.addEventListener("click", off);
      row.appendChild(button);
    }
    parent.appendChild(row);
    this.readout(parent, (v) => {
      if (motor) {
        const m = v.motors[name];
        return m === undefined
          ? ""
          : Math.round(m[0] * 100) + "% · " + m[1].toFixed(1) + " A · " + Math.round(m[2]) + " RPM";
      }
      const pulse = v.servos[name];
      return pulse === undefined ? "" : pulse < 0 ? "no signal" : Math.round(pulse) + " µs";
    });
  }

  private mechanisms(setup: RobotSetup) {
    const section = this.group(
      this.root,
      "mechanisms",
      "2 · Motors, gears and moving parts (" + setup.mechanisms.length + ")",
      "Each thing a motor or servo turns, its gearing and its limits. Lengths are measured from the middle of the drive wheels: x forward, y left, z up."
    );
    const names = this.host.parts();
    this.buttons(section, [
      "Choose moving parts in the CAD…",
      "Click the pieces of your CAD that move, so they turn with their motors",
      () => this.host.editParts()
    ]);
    if (names.length === 0) this.note(section, "This CAD has no moving parts yet: it will be drawn in one piece.");
    for (const m of setup.mechanisms) this.mechanism(section, setup, m, names);
    const add = { kind: "" };
    const select = document.createElement("select");
    select.append(new Option("+ Add a part…", ""));
    for (const [kind, { label }] of Object.entries(MECHANISM_KINDS)) select.append(new Option(label, kind));
    select.addEventListener("change", () => {
      add.kind = select.value;
      if (add.kind === "") return;
      const kind = add.kind as MechanismKind;
      const m = makeMechanism(kind, MECHANISM_KINDS[kind].label);
      setup.mechanisms.push(m);
      this.open.add("mech" + m.id);
      this.changed(true);
    });
    select.className = "robotsim-add";
    section.appendChild(select);
  }

  private mechanism(parent: HTMLElement, setup: RobotSetup, m: Mechanism, parts: string[]) {
    const info = MECHANISM_KINDS[m.kind];
    const unit = info.unit;
    const box = this.group(parent, "mech" + m.id, m.name + " — " + info.label.toLowerCase());
    this.readout(box, (v) => {
      const at = v.mech[m.id];
      if (at === undefined) return "";
      const spins = m.min === null || m.max === null;
      return spins ? Math.round(at[1]) + " RPM" : at[0].toFixed(1) + " " + unit;
    });
    this.result(box, () => this.speedText(setup, m));
    this.text(box, "Name", m, "name");
    this.select(
      box,
      "What it is",
      m,
      "kind",
      Object.entries(MECHANISM_KINDS).map(([k, i]) => [k, i.label]),
      "",
      true
    );
    const devices: Option[] = [["", "choose…"], ...this.names("motor"), ...this.names("servo")];
    m.drives.forEach((drive, i) => {
      const part = this.group(box, "drive" + m.id + i, "Driven by " + (drive.device || "…"));
      this.select(part, "Motor or servo", drive, "device", devices, "", true);
      this.num(
        part,
        "Gear ratio",
        drive,
        "ratio",
        ": 1",
        "Turns of the motor for one turn of the part. 3 = geared down 3:1, 0.5 = geared up.",
        1e-6
      );
      this.select(
        part,
        "Direction",
        drive,
        "flip",
        [
          [false, "counter-clockwise shaft " + info.positive],
          [true, "clockwise shaft " + info.positive]
        ],
        "Looking straight at the motor's shaft"
      );
      const device = setup.devices.find((d) => d.name === drive.device);
      if (device !== undefined && deviceClass(device.tag) === "servo") {
        this.num(
          part,
          "At pulse",
          drive,
          "atUs",
          "µs",
          "setPosition(0.5) is 1500 µs on a normal servo (600 to 2400 µs)"
        );
        this.num(part, "the part is at", drive, "atPos", unit, "Where the servo's horn was put on");
      }
      this.remove(part, "motor", m.drives, drive);
    });
    this.buttons(box, [
      "+ Motor or servo",
      "Two motors on one part push together (or fight, if one is backwards)",
      () => {
        m.drives.push(makeDrive());
        this.open.add("drive" + m.id + (m.drives.length - 1));
        this.changed(true);
      }
    ]);
    if (["wheel", "roller", "flywheel", "slide"].includes(m.kind)) {
      this.num(box, m.kind === "slide" ? "Spool diameter" : "Diameter", m, "diameterIn", "in", "", 0.1);
    }
    if (m.kind === "wheel") {
      this.select(box, "Wheel", m, "wheelType", [
        ["mecanum", "Mecanum"],
        ["omni", "Omni"],
        ["traction", "Traction"]
      ]);
      m.wheels.forEach((w, i) => {
        this.num(box, "Wheel " + (i + 1) + " ahead", w, "x", "in");
        this.num(box, "Wheel " + (i + 1) + " left", w, "y", "in", "Right side wheels are negative");
      });
      this.buttons(
        box,
        [
          "+ Wheel",
          "Another wheel on the same axle or chain (tank drives)",
          () => (m.wheels.push({ x: 0, y: m.wheels[0]?.y ?? 6 }), this.changed(true))
        ],
        ["− Wheel", "", () => (m.wheels.pop(), this.changed(true))]
      );
      this.num(box, "Grip on tiles", m, "grip", "", "Friction of the tread on foam tiles (about 1)", 0.05);
      this.select(
        box,
        "Steered by",
        m,
        "steeredBy",
        this.mechanismOptions("nothing", ["turret", "other"]),
        "Swerve: the part that turns this wheel"
      );
    }
    if (m.kind !== "slide")
      this.num(
        box,
        "Inertia",
        m,
        "inertiaKgCm2",
        "kg·cm²",
        "How hard it is to spin up. CAD programs can measure it.",
        0
      );
    this.num(box, "Friction", m, "frictionNm", "N·m", "Torque needed to keep it turning", 0);
    const limited = { on: m.min !== null };
    this.check(box, "Has hard stops", limited, "on", "", true);
    box.addEventListener("change", () => {
      if (limited.on === (m.min !== null)) return;
      m.min = limited.on ? 0 : null;
      m.max = limited.on ? 90 : null;
      this.changed(true);
    });
    if (m.min !== null) {
      this.num(box, "Lowest", m, "min", unit);
      this.num(box, "Highest", m, "max", unit);
      this.num(box, "At power on", m, "start", unit, "Where it sits before INIT");
    }
    if (["arm", "hood", "slide"].includes(m.kind)) {
      this.num(box, "Weight it lifts", m, "loadLb", "lb", "", 0);
      if (m.kind !== "slide")
        this.num(box, "Weight's distance", m, "loadArmIn", "in", "From the pivot to the middle of the weight");
      this.num(
        box,
        m.kind === "slide" ? "Slope" : "Weight's angle at 0",
        m,
        "loadAngleDeg",
        "deg",
        "Above level (90 = straight up)"
      );
    }
    const cad = this.group(box, "cad" + m.id, "In the CAD");
    this.select(
      cad,
      "Moving part",
      m.cad,
      "part",
      [[-1, "none"], ...parts.map((name, i) => [i, name] as Option)],
      "The piece of the CAD this turns"
    );
    ["ahead", "left", "up"].forEach((d, i) =>
      this.num(cad, "Pivot " + d, m.cad.pivot, i, "in", "A point on the axle it turns about")
    );
    this.select(cad, "Turns about", m.cad, "axis", AXES, m.kind === "slide" ? "The way it slides" : "");
    this.check(cad, "Turns the other way on screen", m.cad, "reverse");
    this.num(
      cad,
      "Turn at position 0",
      m.cad,
      "restDeg",
      "deg",
      "If the CAD shows the part somewhere else than at position 0"
    );
    this.select(
      cad,
      "Rides on",
      m.cad,
      "on",
      this.mechanismOptions("the frame").filter(([id]) => id !== m.id),
      "A hood rides on its turret"
    );
    this.remove(box, "part", setup.mechanisms, m);
  }

  private encoders(setup: RobotSetup) {
    const section = this.group(
      this.root,
      "encoders",
      "3 · Encoders (" + setup.encoders.length + ")",
      "Every motor's own encoder is plugged into its own port. List only the ports wired to something else, or to nothing."
    );
    const sources: Option[] = [
      ["", "nothing plugged in"],
      ...this.names("motor").map(([n]) => ["motor:" + n, n + "'s own encoder"] as Option),
      ...setup.mechanisms.map((m) => ["mech:" + m.id, "an encoder on " + m.name] as Option)
    ];
    for (const wire of setup.encoders) {
      const box = this.group(section, "enc" + setup.encoders.indexOf(wire), "Port of " + wire.port);
      this.select(box, "Encoder port of", wire, "port", this.names("motor"), "", true);
      this.select(box, "Reads", wire, "source", sources, "", true);
      if (wire.source !== "") {
        if (wire.source.startsWith("mech:")) {
          const choice = { model: wire.model };
          this.select(box, "Encoder model", choice, "model", [
            ...(wire.model === "" ? [["", "choose…"] as Option] : []),
            ...ENCODERS.map((e) => [e.id, e.name] as Option),
            ["custom", "Custom (type its counts)"]
          ]);
          box.lastElementChild!.addEventListener("change", () => {
            wire.model = choice.model;
            wire.ticksPerRev = ENCODERS.find((e) => e.id === wire.model)?.ticksPerRev ?? (wire.ticksPerRev || 8192);
            this.changed(true);
          });
          if (wire.model !== "") {
            const counts = { value: wire.ticksPerRev };
            this.num(box, "Counts per turn", counts, "value", "", "All four edges: 4 × the PPR on the box", 1);
            box.lastElementChild!.addEventListener("change", () => {
              if (counts.value === wire.ticksPerRev) return;
              wire.ticksPerRev = counts.value;
              wire.model = "custom";
              this.changed(true);
            });
          }
          this.num(box, "Encoder turns per part turn", wire, "ratio", ": 1");
        } else this.note(box, "Its counts per turn are set on that motor, under Ports.");
        this.check(box, "Counts backwards", wire, "flip");
      }
      this.remove(box, "encoder", setup.encoders, wire);
    }
    const first = this.names("motor")[0]?.[0] as string | undefined;
    if (first === undefined) return;
    this.buttons(section, [
      "+ Rewired port",
      "",
      () => {
        setup.encoders.push(makeEncoderWire({ port: first }));
        this.open.add("enc" + (setup.encoders.length - 1));
        this.changed(true);
      }
    ]);
  }

  private sensors(setup: RobotSetup) {
    const section = this.group(
      this.root,
      "sensors",
      "4 · Sensors (" + setup.sensors.length + ")",
      "Where each sensor is and what it watches."
    );
    for (const sensor of setup.sensors) this.sensor(section, setup, sensor);
    const waiting = setup.devices.filter(
      (d) => sensorKindFor(d.tag) !== null && !setup.sensors.some((s) => s.device === d.name)
    );
    this.buttons(
      section,
      ...waiting.map(
        (d) =>
          [
            "Set up " + d.name,
            "",
            () => {
              const sensor = makeSensor(sensorKindFor(d.tag)!, d.name);
              setup.sensors.push(sensor);
              this.open.add("sensor" + sensor.id);
              this.changed(true);
            }
          ] as [string, string, () => void]
      )
    );
  }

  /** What the odometry pods are: their wheels and encoders. */
  private pods(box: HTMLElement, s: Sensor) {
    const choice = { model: s.podModel };
    this.select(box, "Pod model", choice, "model", [
      ...ODOMETRY_PODS.map((p) => [p.id, p.name] as Option),
      ["custom", "Custom (type its numbers)"]
    ]);
    box.lastElementChild!.addEventListener("change", () => {
      const pod = ODOMETRY_PODS.find((p) => p.id === choice.model);
      s.podModel = choice.model;
      if (pod !== undefined) {
        s.wheelMm = pod.wheelMm;
        s.countsPerTurn = pod.countsPerTurn;
      }
      s.ticksPerInch = podTicksPerInch(s.wheelMm, s.countsPerTurn);
      this.changed(true);
    });
    const numbers = { wheelMm: s.wheelMm, countsPerTurn: s.countsPerTurn };
    const edited = () => {
      if (numbers.wheelMm === s.wheelMm && numbers.countsPerTurn === s.countsPerTurn) return;
      Object.assign(s, numbers, {
        podModel: "custom",
        ticksPerInch: podTicksPerInch(numbers.wheelMm, numbers.countsPerTurn)
      });
      this.changed(true);
    };
    this.num(box, "Pod wheel", numbers, "wheelMm", "mm", "Diameter", 1);
    box.lastElementChild!.addEventListener("change", edited);
    this.num(box, "Pod encoder", numbers, "countsPerTurn", "per turn", "Encoder counts per turn of the pod's wheel", 1);
    box.lastElementChild!.addEventListener("change", edited);
    this.result(
      box,
      () => "= " + s.ticksPerInch.toFixed(1) + " counts per inch (" + (s.ticksPerInch / 25.4).toFixed(3) + " per mm)"
    );
  }

  private sensor(parent: HTMLElement, setup: RobotSetup, s: Sensor) {
    const box = this.group(parent, "sensor" + s.id, s.device + " — " + SENSOR_LABELS[s.kind].toLowerCase());
    const cls = deviceClass(setup.devices.find((d) => d.name === s.device)?.tag ?? "");
    if (cls === "digital") {
      this.select(
        box,
        "It is a",
        s,
        "kind",
        [
          ["limit", SENSOR_LABELS.limit],
          ["beam", SENSOR_LABELS.beam]
        ],
        "",
        true
      );
      this.check(
        box,
        "Reads false when it sees something",
        s,
        "activeLow",
        "REV touch sensors and most beam breaks do"
      );
    }
    const mount = () => {
      this.num(box, "Ahead", s, "x", "in");
      this.num(box, "Left", s, "y", "in");
      this.num(box, "Up", s, "z", "in");
      this.num(box, "Faces", s, "yawDeg", "deg", "0 = forward, 90 = left");
      this.num(box, "Tilt", s, "pitchDeg", "deg", "+ looks up");
    };
    switch (s.kind) {
      case "absoluteEncoder":
        this.select(box, "Watches", s, "mechanism", this.mechanismOptions("choose…"));
        this.num(box, "Encoder turns per part turn", s, "ratio", ": 1");
        this.num(box, "Volts at a full turn", s, "fullVolts", "V", "3.3 for most analog encoders on a hub", 0.1);
        this.num(box, "Reading at position 0", s, "zero", "turns", "0 to 1 (its volts / the volts at a full turn)");
        this.num(box, "Jitter", s, "noise", "V", "How much the reading wanders (one standard deviation)", 0);
        this.check(box, "Counts backwards", s, "flip");
        break;
      case "limit":
        this.select(box, "Watches", s, "mechanism", this.mechanismOptions("choose…"));
        this.num(box, "Trips at", s, "zero", "deg / in");
        this.num(box, "Within", s, "within", "deg / in", "", 0);
        break;
      case "beam":
      case "color":
        this.num(box, "Along the ball path", s, "along", "in", "From the intake (see Balls)");
        break;
      case "distance":
        mount();
        this.num(box, "Jitter", s, "noise", "mm", "How much the reading wanders (one standard deviation)", 0);
        break;
      case "imu":
        this.select(box, "Hub logo faces", s, "logo", FACES);
        this.select(box, "USB port faces", s, "usb", FACES);
        this.num(box, "Gyro scale", s, "gyroScale", "", "Degrees it reads for each real degree");
        this.num(box, "Jitter", s, "noise", "deg", "How much the reading wanders (one standard deviation)", 0);
        break;
      case "odometry":
        this.num(box, "Forward pod, left", s, "podLeft", "in", "How far left of the robot's middle");
        this.num(box, "Sideways pod, ahead", s, "podAhead", "in", "How far ahead of the robot's middle");
        this.pods(box, s);
        if (setup.devices.find((d) => d.name === s.device)?.tag === "OctoQuadFTC") {
          const ports = Array.from({ length: 8 }, (_, i) => [i, String(i)] as Option);
          this.select(box, "Forward pod port", s, "xPort", ports);
          this.select(box, "Sideways pod port", s, "yPort", ports);
        }
        this.check(box, "Forward pod counts backwards", s, "xFlip");
        this.check(box, "Sideways pod counts backwards", s, "yFlip");
        this.num(box, "Gyro scale", s, "gyroScale", "", "Degrees it reads for each real degree");
        break;
      case "otos":
        this.num(box, "Ahead", s, "x", "in");
        this.num(box, "Left", s, "y", "in");
        this.num(box, "Turned", s, "yawDeg", "deg");
        break;
      case "camera":
        mount();
        this.note(box, "Cameras answer your code but never see a target: there are no simulated pictures.");
        break;
    }
    this.remove(box, "sensor", setup.sensors, s);
  }

  private balls(setup: RobotSetup) {
    const b = setup.balls;
    const section = this.group(this.root, "balls", "5 · Balls", "How balls get in, through and out of the robot.");
    this.check(section, "This robot handles balls", b, "enabled", "", true);
    if (!b.enabled) return;
    const rollers = this.mechanismOptions("choose…", ["roller", "flywheel", "other"]);
    this.num(section, "Preloaded", b, "preload", "balls", "", 0);
    const intake = this.group(section, "ballsIn", "Intake");
    this.select(intake, "Roller", b, "intakeRoller", rollers);
    this.num(intake, "Reaches from", b, "intakeFrom", "in ahead");
    this.num(intake, "to", b, "intakeTo", "in ahead");
    this.num(intake, "Width", b, "intakeWidth", "in", "", 0);
    const path = this.group(
      section,
      "ballsPath",
      "Path through the robot",
      "Points a ball passes, from the intake to the shooter."
    );
    b.points.forEach((p, i) => {
      this.num(path, i + 1 + ". ahead", p, 0, "in");
      this.num(path, i + 1 + ". up", p, 1, "in");
    });
    this.buttons(
      path,
      ["+ Point", "", () => (b.points.push([...b.points[b.points.length - 1]]), this.changed(true))],
      ["− Point", "", () => (b.points.length > 2 && b.points.pop(), this.changed(true))]
    );
    b.rollers.forEach((r, i) => {
      const box = this.group(path, "feed" + i, "Roller " + (i + 1));
      this.select(box, "Turned by", r, "mechanism", rollers);
      this.num(box, "From", r, "from", "in along");
      this.num(box, "To", r, "to", "in along");
      this.num(box, "Ball speed", r, "grip", "× roller", "Ball speed as a share of the roller's surface speed", 0);
      this.remove(box, "roller", b.rollers, r);
    });
    b.gates.forEach((g, i) => {
      const box = this.group(path, "gate" + i, "Stopper " + (i + 1));
      this.select(box, "Moved by", g, "mechanism", this.mechanismOptions("choose…"));
      this.num(box, "Blocks at", g, "at", "in along");
      this.num(box, "Open from", g, "openFrom", "deg / in");
      this.num(box, "Open to", g, "openTo", "deg / in");
      this.remove(box, "stopper", b.gates, g);
    });
    this.buttons(
      path,
      [
        "+ Roller",
        "",
        () => (b.rollers.push({ mechanism: b.intakeRoller, from: 0, to: 10, grip: 0.5 }), this.changed(true))
      ],
      ["+ Stopper", "", () => (b.gates.push({ mechanism: "", at: 8, openFrom: -5, openTo: 5 }), this.changed(true))]
    );
    const s = b.shooter;
    const shooter = this.group(section, "ballsOut", "Shooter");
    this.select(shooter, "Flywheel", s, "flywheel", this.mechanismOptions("none", ["flywheel"]));
    this.select(shooter, "Turret", s, "turret", this.mechanismOptions("none (fixed)", ["turret"]), "", true);
    this.select(shooter, "Hood", s, "hood", this.mechanismOptions("none (fixed)", ["hood"]));
    if (s.turret !== "") this.num(shooter, "Turret axis, ahead", s, "turretX", "in");
    this.num(
      shooter,
      "Flywheel, ahead",
      s,
      "axleAhead",
      "in",
      "From the turret's axis (or the robot's middle without one)"
    );
    this.num(shooter, "Flywheel, up", s, "axleHeight", "in");
    this.num(shooter, "Launch angle", s, "launchDeg", "deg", "Above level, with the hood at 0");
    this.select(shooter, "Ball passes", s, "passes", [
      ["front", "in front of the wheel (topspin)"],
      ["over", "over the wheel (backspin)"]
    ]);
    this.num(
      shooter,
      "Grip",
      s,
      "efficiency",
      "",
      "Exit speed as a share of half the wheel's surface speed. Fit it to a filmed shot.",
      0.05
    );
    const flower = this.group(section, "ballsFlower", "FLOWER arm");
    this.select(flower, "Arm", b.flower, "mechanism", this.mechanismOptions("none"));
    this.num(flower, "Tip, ahead", b.flower, "tipAhead", "in");
    this.num(flower, "Down at or below", b.flower, "downBelow", "deg");
    this.num(flower, "Time per ball", b.flower, "secondsPerBall", "s", "", 0.02);
  }

  private body(setup: RobotSetup) {
    const section = this.group(this.root, "body", "6 · Weight and power");
    this.num(section, "Robot weight", setup.body, "massLb", "lb", "With the battery. FTC's limit is 42 lb.", 1);
    this.num(section, "Length", setup.body, "lengthIn", "in", "", 1);
    this.num(section, "Width", setup.body, "widthIn", "in", "", 1);
    this.num(section, "Frame's middle, ahead", setup.body, "aheadIn", "in", "Ahead of the middle of the drive wheels");
    this.num(section, "Balance point, ahead", setup.body, "comAheadIn", "in");
    this.num(section, "Balance point, up", setup.body, "comHeightIn", "in", "", 0);
    this.num(section, "Battery at rest", setup.battery, "volts", "V", "", 1);
    this.num(section, "Battery resistance", setup.battery, "ohms", "Ω", "About 0.08 fresh, more when old", 0.0001);
    this.num(section, "Battery size", setup.battery, "ampHours", "Ah", "", 0.1);
    this.num(
      section,
      "Servo voltage",
      setup,
      "servoVolts",
      "V",
      "5 from the hub, 6 to 7.4 from a servo power module",
      1
    );
  }
}

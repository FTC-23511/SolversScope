// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Runs the Drive Sim: builds the team's robot project with its own Gradle, starts its compiled code in a Java process
 * (simRuntime/, the real FTC SDK on emulated hubs), and steps the simulated robot (RobotSim) in real time between the two.
 * Plain Node, no Electron: robotSimProcess.ts runs it inside the app and test/robotsim runs it from the command line.
 */

import { ChildProcess, spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import readline from "readline";
import { RobotSetup, mergeSetup, writeRobotConfig } from "../../shared/physics/robotsim/RobotSetup";
import { HubOutput, RobotSim, RobotSimView } from "../../shared/physics/robotsim/RobotSim";
import type { FromSim, ToSim } from "../../shared/physics/robotsim/messages";

/** A folder with a JDK's java and javac: Android Studio's own first (every FTC team has it), then JAVA_HOME, then the usual places. */
export function findJava(): string | null {
  const home = os.homedir();
  const candidates: string[] = [];
  if (process.platform === "darwin") {
    for (const apps of ["/Applications", path.join(home, "Applications")]) {
      candidates.push(path.join(apps, "Android Studio.app", "Contents", "jbr", "Contents", "Home"));
    }
    candidates.push(...children("/Library/Java/JavaVirtualMachines").map((d) => path.join(d, "Contents", "Home")));
  } else if (process.platform === "win32") {
    for (const base of [
      process.env.ProgramFiles,
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")
    ]) {
      if (!base) continue;
      candidates.push(path.join(base, "Android", "Android Studio", "jbr"), path.join(base, "Android Studio", "jbr"));
      for (const vendor of ["Java", "Eclipse Adoptium", "Microsoft"])
        candidates.push(...children(path.join(base, vendor)));
    }
  } else {
    for (const base of ["/opt", "/usr/local", home]) candidates.push(path.join(base, "android-studio", "jbr"));
    candidates.push(path.join(home, ".local/share/JetBrains/Toolbox/apps/android-studio/jbr"));
    candidates.push("/snap/android-studio/current/jbr", ...children("/usr/lib/jvm"));
  }
  if (process.env.JAVA_HOME) candidates.splice(2, 0, process.env.JAVA_HOME);
  return candidates.find((dir) => fs.existsSync(tool(dir, "javac")) && javaVersion(dir) >= 17) ?? null;
}

function children(dir: string): string[] {
  try {
    return fs.readdirSync(dir).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
}

function tool(java: string, name: string): string {
  return path.join(java, "bin", process.platform === "win32" ? name + ".exe" : name);
}

function javaVersion(java: string): number {
  try {
    const release = fs.readFileSync(path.join(java, "release"), "utf-8");
    return Number(/JAVA_VERSION="(\d+)/.exec(release)?.[1] ?? 0);
  } catch {
    return 0;
  }
}

/** Finds the FTC project at (or just above) a folder, its app module and the robot configurations in it. */
export function readProject(folder: string): {
  root: string;
  module: string;
  configs: { name: string; path: string }[];
} {
  let root = folder;
  while (!fs.existsSync(path.join(root, "gradlew"))) {
    const up = path.dirname(root);
    if (up === root)
      throw new Error(
        "That folder isn't an FTC robot project (there is no gradlew file in it). Pick the folder you open in Android Studio."
      );
    root = up;
  }
  const isApp = (name: string) => {
    for (const file of ["build.gradle", "build.gradle.kts"]) {
      const at = path.join(root, name, file);
      if (!fs.existsSync(at)) continue;
      const text = fs.readFileSync(at, "utf-8");
      return /com\.android\.application|build\.common\.gradle/.test(text);
    }
    return false;
  };
  const modules = ["TeamCode", ...fs.readdirSync(root).filter((name) => name !== "TeamCode")].filter(isApp);
  if (modules.length === 0) throw new Error("Couldn't find the TeamCode module in " + path.basename(root) + ".");
  const xml = path.join(root, modules[0], "src", "main", "res", "xml");
  const configs = children(xml)
    .filter((file) => file.endsWith(".xml") && /<Robot[\s>]/.test(fs.readFileSync(file, "utf-8")))
    .map((file) => ({ name: path.basename(file, ".xml"), path: file }));
  return { root, module: modules[0], configs };
}

export class RobotSimHost {
  private sim: RobotSim | null = null;
  private setup: RobotSetup = mergeSetup(null);
  private start = { x: 0, y: 0, headingDeg: 0 };
  private project: ReturnType<typeof readProject> | null = null;
  private classpath: string[] = [];
  private runtime: string | null = null;
  private java: ChildProcess | null = null;
  private busy: ChildProcess | null = null;
  /** Goes up whenever a build or run is replaced, so an old one's late messages are dropped. */
  private run = 0;
  private clock: ReturnType<typeof setInterval> | null = null;
  private last = 0;
  private lastSensors = 0;
  private lastView = 0;
  private outputs: HubOutput[] | null = null;
  private opMode: { cls: string; name: string } | null = null;
  private stuck = false;

  /**
   * @param runtimeDir the simRuntime folder (real files: javac reads them)
   * @param cacheDir a folder of our own for compiled classes and the simulated robot's storage
   */
  constructor(
    private runtimeDir: string,
    private cacheDir: string,
    private send: (message: FromSim) => void
  ) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  handle(m: ToSim) {
    switch (m.t) {
      case "project":
        this.openProject(m.folder);
        break;
      case "readConfig":
        try {
          this.send({ t: "config", name: path.basename(m.path, ".xml"), xml: fs.readFileSync(m.path, "utf-8") });
        } catch (error) {
          this.status("error", "Couldn't read that configuration", String(error));
        }
        break;
      case "setup":
        this.applySetup(mergeSetup(m.setup), m.start);
        break;
      case "build":
        this.build();
        break;
      case "init":
        this.opMode = { cls: m.cls, name: m.name };
        this.toJava({ t: "init", cls: m.cls, name: m.name });
        break;
      case "start":
      case "stop":
        this.toJava({ t: m.t });
        break;
      case "pad":
        this.toJava(m);
        break;
      case "jog":
        this.sim?.jog(m.device, m.value);
        break;
      case "newMatch":
        this.sim?.newMatch();
        break;
      case "place":
        this.start = m.start;
        this.sim?.placeRobot(m.start);
        break;
      case "run":
        if (m.on) this.startClock();
        else this.stopClock();
        break;
      case "unload":
        this.stopJava();
        this.status("off", "Robot code unloaded");
        break;
    }
  }

  dispose() {
    this.stopClock();
    this.stopJava();
    this.stopBuild();
  }

  private stopBuild() {
    const child = this.busy;
    this.busy = null;
    if (child === null) return;
    // On Windows the child is a shell: end what it started too
    if (process.platform === "win32" && child.pid !== undefined) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on(
        "error",
        () => child.kill()
      );
    } else child.kill();
  }

  private status(s: Extract<FromSim, { t: "status" }>["s"], text: string, detail?: string) {
    this.send({ t: "status", s, text, detail });
  }

  // ------------------------------------------------------------------------------------------ Project and build

  private openProject(folder: string) {
    try {
      this.project = readProject(folder);
    } catch (error) {
      this.project = null;
      this.status("error", error instanceof Error ? error.message : String(error));
      return;
    }
    this.classpath = [];
    this.send({
      t: "project",
      folder: this.project.root,
      name: path.basename(this.project.root),
      configs: this.project.configs
    });
  }

  /** Builds the project, compiles the simulator's Java side against its SDK if needed, and loads the code. */
  async build() {
    if (this.project === null) {
      this.status("error", "Choose your robot project first");
      return;
    }
    const java = findJava();
    if (java === null) {
      this.status(
        "error",
        "Android Studio wasn't found. The Drive Sim uses the Java that comes with it to build and run your code: install Android Studio and try again."
      );
      return;
    }
    this.stopJava();
    this.stopBuild();
    const run = ++this.run;
    try {
      this.status("building", "Building your robot code…");
      const windows = process.platform === "win32";
      const script = path.join(this.project.root, windows ? "gradlew.bat" : "gradlew");
      const init = path.join(this.runtimeDir, "solversscope.init.gradle");
      const args = [
        "--init-script",
        init,
        "--console=plain",
        "--no-configuration-cache",
        "-Dorg.gradle.daemon.idletimeout=600000",
        "-q",
        ":" + this.project.module + ":solversScopeClasspath"
      ];
      // .bat files need a shell; quote anything it could trip over (spaces, "&" or "(" in a folder name)
      const quoted = windows ? args.map((a) => (/^[\w:.=-]+$/.test(a) ? a : '"' + a + '"')) : args;
      const gradle = await this.exec(
        windows ? '"' + script + '"' : "/bin/sh",
        windows ? quoted : [script, ...args],
        this.project.root,
        { ...process.env, JAVA_HOME: java },
        windows
      );
      if (run !== this.run) return;
      if (gradle.code !== 0 || !gradle.out.includes("SSCP DONE")) {
        this.status(
          "error",
          "Your robot code didn't build. Fix the error below (Android Studio shows the same one) and press Build again.",
          buildError(gradle.err + "\n" + gradle.out)
        );
        return;
      }
      this.classpath = gradle.out
        .split(/\r?\n/)
        // Windows can put other text in front of the first line
        .map((line) => line.slice(Math.max(0, line.indexOf("SSCP "))))
        .filter((line) => line.startsWith("SSCP ") && line !== "SSCP DONE")
        .map((line) => decodeURIComponent(line.slice(5).replace(/\+/g, " ")));
      this.runtime = await this.compileRuntime(java, run);
      if (run !== this.run || this.runtime === null) return;
      this.launch(java);
    } catch (error) {
      if (run === this.run) this.status("error", "Couldn't build the robot code", String(error));
    }
  }

  private exec(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, shell = false) {
    return new Promise<{ code: number; out: string; err: string }>((resolve, reject) => {
      const child = spawn(command, args, { cwd, env, shell, windowsHide: true });
      this.busy = child;
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("error", reject);
      child.on("close", (code) => {
        if (this.busy === child) this.busy = null;
        resolve({ code: code ?? -1, out, err });
      });
    });
  }

  private paths(...keys: string[]): string[] {
    return keys.flatMap((key) =>
      this.classpath.filter((line) => line.startsWith(key + " ")).map((line) => line.slice(key.length + 1))
    );
  }

  /** The emulated hubs, compiled against the project's own FTC SDK (kept until either changes). */
  private async compileRuntime(java: string, run: number): Promise<string | null> {
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(path.join(dir, entry.name));
        else if (entry.name.endsWith(".java")) sources.push(path.join(dir, entry.name));
      }
    };
    walk(path.join(this.runtimeDir, "java"));
    sources.sort();
    // The real org.json has to come before android.jar's empty one
    const classpath = this.paths("EXTRA", "JAR", "BOOT");
    const hash = crypto.createHash("sha256");
    for (const file of sources) hash.update(fs.readFileSync(file));
    hash.update(classpath.join("\n") + javaVersion(java));
    const out = path.join(this.cacheDir, "runtime-" + hash.digest("hex").slice(0, 16));
    if (fs.existsSync(path.join(out, "done"))) return out;

    this.status("building", "Setting up the simulated hubs for your FTC SDK (first time only)…");
    for (const old of children(this.cacheDir)) {
      if (path.basename(old).startsWith("runtime-")) fs.rmSync(old, { recursive: true, force: true });
    }
    fs.mkdirSync(out, { recursive: true });
    // In a file: Windows command lines are too short for this
    const quote = (s: string) => '"' + s.replace(/\\/g, "/") + '"';
    const argsFile = path.join(this.cacheDir, "javac.args");
    fs.writeFileSync(
      argsFile,
      [
        "-nowarn",
        "-proc:none",
        "-encoding",
        "UTF-8",
        "-d",
        quote(out),
        "-cp",
        quote(classpath.join(path.delimiter)),
        ...sources.map(quote)
      ].join("\n")
    );
    const result = await this.exec(
      tool(java, "javac"),
      ["-J-Dfile.encoding=UTF-8", "@" + argsFile],
      this.cacheDir,
      process.env
    );
    if (run !== this.run) return null;
    if (result.code !== 0) {
      fs.rmSync(out, { recursive: true, force: true });
      this.status(
        "error",
        "The Drive Sim doesn't work with this project's FTC SDK version.",
        result.err.slice(0, 4000)
      );
      return null;
    }
    fs.writeFileSync(path.join(out, "done"), "");
    return out;
  }

  // ------------------------------------------------------------------------------------------ The robot code's process

  private launch(java: string) {
    const run = this.run;
    this.status("starting", "Starting your robot code…");
    if (this.sim === null) this.applySetup(this.setup, this.start);
    const storage = path.join(this.cacheDir, "robot-storage");
    fs.mkdirSync(storage, { recursive: true });
    const config = path.join(this.cacheDir, "robot-config.xml");
    fs.writeFileSync(config, writeRobotConfig(this.setup));
    const options = path.join(this.cacheDir, "options.json");
    const imuMount: Record<string, { logo: string; usb: string }> = {};
    for (const s of this.setup.sensors) if (s.kind === "imu") imuMount[s.device] = { logo: s.logo, usb: s.usb };
    fs.writeFileSync(options, JSON.stringify({ hubs: this.setup.hubs.map((h) => h.address), imuMount }));
    const args = path.join(this.cacheDir, "run.args");
    fs.writeFileSync(
      args,
      [
        ...this.classpath,
        "RT " + this.runtime + path.sep,
        "STORAGE " + storage,
        "CONFIG " + config,
        "OPTIONS " + options
      ].join("\n") + "\n"
    );
    const asm = this.paths("EXTRA").find((file) => path.basename(file).startsWith("asm-")) ?? "";
    const flags = ["-Djava.awt.headless=true", "-Xmx1g"];
    if (javaVersion(java) >= 23) flags.push("--sun-misc-unsafe-memory-access=allow");
    const child = spawn(
      tool(java, "java"),
      [...flags, "-cp", [this.runtime, asm].join(path.delimiter), "org.solversscope.sim.boot.Boot", args],
      { cwd: storage, windowsHide: true }
    );
    this.java = child;
    let errors = "";
    let fatal = false;
    child.stdin!.on("error", () => {});
    child.stderr!.on("data", (d) => (errors = (errors + d).slice(-4000)));
    child.on("error", (error) => this.status("error", "Couldn't start Java", String(error)));
    readline.createInterface({ input: child.stdout! }).on("line", (line) => {
      if (run !== this.run || this.java !== child) return;
      let m: any;
      try {
        m = JSON.parse(line);
      } catch {
        return;
      }
      if (m.t === "out") {
        this.outputs = m.h;
        this.sim?.setOutputs(m.h);
      } else if (m.t === "hello") {
        this.toJava(this.sim!.sensors());
      } else if (m.t === "ready") {
        this.send({ t: "ready", ops: m.ops, devices: m.devices });
        this.status("ready", "Robot code loaded");
      } else if (m.t === "fatal") {
        fatal = true;
        this.stuck = child.exitCode === 3 || m.stack === undefined;
        this.status("error", m.s, m.stack);
      } else if (m.t === "state" || m.t === "tel" || m.t === "log") {
        this.send(m);
      }
    });
    child.on("exit", (code) => {
      if (this.java !== child) return;
      this.java = null;
      this.outputs = null;
      this.sim?.setOutputs(null);
      this.send({ t: "state", s: "stopped", name: this.opMode?.name ?? "" });
      if (!fatal) this.status("error", "The robot code's process stopped (code " + code + ").", errors);
      else if (this.stuck) {
        // What the Robot Controller app does after a stuck OpMode: it restarts
        this.stuck = false;
        const again = this.run;
        setTimeout(() => {
          if (again === this.run && this.java === null) this.launch(java);
        }, 1500);
      }
    });
    this.startClock();
  }

  private toJava(m: object) {
    if (this.java?.stdin?.writable) this.java.stdin.write(JSON.stringify(m) + "\n");
  }

  private stopJava() {
    const child = this.java;
    this.run++;
    this.java = null;
    this.outputs = null;
    this.sim?.setOutputs(null);
    if (child === null) return;
    child.stdin?.end();
    setTimeout(() => child.kill(), 1000);
  }

  // ------------------------------------------------------------------------------------------ The clock

  private applySetup(setup: RobotSetup, start: { x: number; y: number; headingDeg: number }) {
    this.setup = setup;
    this.start = start;
    this.sim = new RobotSim(setup, start, Date.now() & 0x7fffffff);
    this.sim.setOutputs(this.outputs);
  }

  private startClock() {
    if (this.clock !== null) return;
    this.last = performance.now();
    this.clock = setInterval(() => this.tick(), 2);
  }

  private stopClock() {
    if (this.clock !== null) clearInterval(this.clock);
    this.clock = null;
  }

  private tick() {
    const sim = this.sim;
    if (sim === null) return;
    const now = performance.now();
    // Real time. After a stall (computer asleep, heavy load) the robot waits rather than jumping ahead
    const step = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    sim.advance(step);
    if (this.java !== null && now - this.lastSensors >= 3.5) {
      this.lastSensors = now;
      this.toJava(sim.sensors());
    }
    if (now - this.lastView >= 15) {
      this.lastView = now;
      const view: RobotSimView = sim.view();
      this.send({ t: "view", v: view });
    }
  }
}

/** The useful part of a failed Gradle build: javac's errors, or Gradle's "What went wrong". */
function buildError(text: string): string {
  const lines = text.split(/\r?\n/);
  const first = lines.findIndex((line) => /error:|^e: /.test(line));
  if (first >= 0) return lines.slice(first, first + 40).join("\n");
  const wrong = lines.findIndex((line) => line.includes("What went wrong"));
  return lines.slice(Math.max(0, wrong), Math.max(0, wrong) + 40).join("\n");
}

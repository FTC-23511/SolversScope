// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Helps the model write FTC code that compiles: a correct OpMode and the SDK's real names to go by, and its imports put
 * right afterwards. It knows how a robot program works, but makes up the SDK's packages and mixes the two kinds of OpMode.
 */

const PACKAGES: { [name: string]: string } = {
  "com.qualcomm.robotcore.eventloop.opmode": "LinearOpMode OpMode TeleOp Autonomous Disabled",
  "com.qualcomm.robotcore.hardware":
    "DcMotor DcMotorEx DcMotorSimple Servo CRServo HardwareMap IMU DistanceSensor ColorSensor NormalizedColorSensor NormalizedRGBA TouchSensor DigitalChannel AnalogInput VoltageSensor Gamepad PIDFCoefficients",
  "com.qualcomm.robotcore.util": "ElapsedTime Range",
  "com.qualcomm.hardware.lynx": "LynxModule",
  "com.qualcomm.hardware.rev": "RevHubOrientationOnRobot",
  "com.qualcomm.hardware.limelightvision": "Limelight3A LLResult LLResultTypes",
  "com.qualcomm.hardware.gobilda": "GoBildaPinpointDriver",
  "com.qualcomm.hardware.sparkfun": "SparkFunOTOS",
  "org.firstinspires.ftc.robotcore.external": "Telemetry",
  "org.firstinspires.ftc.robotcore.external.navigation":
    "AngleUnit DistanceUnit CurrentUnit YawPitchRollAngles Pose2D Pose3D",
  "org.firstinspires.ftc.robotcore.external.hardware.camera": "WebcamName",
  "org.firstinspires.ftc.vision": "VisionPortal",
  "org.firstinspires.ftc.vision.apriltag":
    "AprilTagProcessor AprilTagDetection AprilTagSingleDetection AprilTagClusterDetection",
  "java.util": "List ArrayList Arrays Map HashMap Locale",
  "java.util.concurrent": "TimeUnit"
};
export const IMPORTS = new Map(
  Object.entries(PACKAGES).flatMap(([from, names]) => names.split(" ").map((name) => [name, from + "." + name]))
);

/** Asks for a program to be written, not about one. */
const WRITE =
  /(?:^|[.!?,]\s+|\b(?:you|please|me|to)\s+)(?:write|make|create|code|build|generate|give (?:me|us)|show (?:me|us)|(?:i|we) (?:need|want))\b.*\b(?:code|programs?|class|(?:linear ?)?op ?mode|auto|autonomous|tele-?op)\b/i;
/** These have their own way to write an OpMode. */
const OTHER =
  /\b(pedro|road ?runner|solvers ?lib|ftc ?lib|next ?ftc|python|kotlin|blocks|command.based|subsystems?|path)\b/i;
export const wantsProgram = (question: string) => WRITE.test(question) && !OTHER.test(question);

/** How its answer starts, so that it writes instead of searching on. */
export const PROGRAM_START = "```java\n@";

export const CHECK_PROGRAM =
  "\n\n(Check this before you run it: compare each part with what you asked for, because Ask can miss or mix up a step. Then test with the wheels off the ground.)";

export const PROGRAM_GUIDE = `

(The programs above compile, and the user can't see them. Write the whole program in one code block, with everything that was asked for in it (every button, position, sensor and step, in the right direction and order): start from the closest one and change or combine them as needed. Keep their style: extend LinearOpMode with everything in runOpMode(), never add init(), start(), loop() or stop(). Methods of your own go in the class, below runOpMode(), and motors that they use are declared there without a value and get it from hardwareMap inside runOpMode(). Never name the class TeleOp or Autonomous. Do all of what was asked, with no placeholders left. Leave out the package and import lines: the app adds them.
Real names, use no others:
- Buttons: gamepad1.a, gamepad1.right_bumper (true or false), gamepad1.right_trigger (0 to 1: > 0.5 is held). One press: gamepad1.aWasPressed(), gamepad1.rightBumperWasPressed().
- DcMotorEx: setPower, setVelocity(ticks per second), getVelocity(), getCurrentPosition(), setTargetPosition(int), isBusy(), setMode(DcMotor.RunMode.RUN_TO_POSITION, RUN_USING_ENCODER, RUN_WITHOUT_ENCODER or STOP_AND_RESET_ENCODER).
- gamepad1.rumble(milliseconds).
- Servo: setPosition(0 to 1), getPosition(), nothing else. DistanceSensor: getDistance(DistanceUnit.INCH). ElapsedTime: seconds(), reset(). sleep(milliseconds).
- IMU: IMU imu = hardwareMap.get(IMU.class, "imu"); imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD))); imu.resetYaw(); imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES), or AngleUnit.RADIANS for Math.cos and Math.sin
- Mecanum: leftFront = y + x + turn, leftBack = y - x + turn, rightFront = y - x - turn, rightBack = y + x - turn (x to the right, turn to the right).
- Every variable is declared before it is used.
In an auto, every loop also checks opModeIsActive(). After the code, say in one or two sentences what to change for their robot.)`;

/** Code without its comments and texts, which may name classes that it doesn't use. */
const bare = (code: string) => code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"/g, " ");

/** Names it gets nearly right. */
const NEARLY: [RegExp, string | ((...parts: string[]) => string)][] = [
  [
    /\b(gamepad[12])\.((?:left|right)(?:Stick[XY]|Bumper|Trigger)|dpad(?:Up|Down|Left|Right))\b(?!\()/g,
    (_, pad, name) => pad + "." + name.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())
  ],
  [/\b(gamepad[12])\.([abxy])(?:IsPressed|Pressed)\(\)/g, "$1.$2"],
  [/\bRUN_WITH_ENCODERS?\b|\bRUN_USING_ENCODERS\b/g, "RUN_USING_ENCODER"],
  [/\b(?:int|float)( \w+ = \w+\.(?:getDistance|getVelocity|seconds|milliseconds)\([^()]*\);)/g, "double$1"],
  [/^([ \t]*)@(?:Linear)?OpMode\b/gm, "$1@TeleOp"],
  [/\b(gamepad[12]\.rumble\([\d.]+, ?[\d.]+)\)/g, "$1, 300)"],
  [/^([ \t]*)void runOpMode\(/gm, "$1public void runOpMode("],
  [/\bServoEx\b/g, "Servo"],
  [/(?<!Dc)\bMotorEx\b/g, "DcMotorEx"],
  [/\bHardwareMap\.get\(/g, "hardwareMap.get("]
];

/**
 * Moves what only works while the OpMode runs into runOpMode(): hardwareMap is still empty where fields are made, so the
 * robot would crash at INIT. And constants inside a method can't be static.
 */
function fixPlaces(code: string): string {
  const start = /^[ \t]*(?:public|protected)\s+void\s+runOpMode\s*\(\)[^{\n]*\{[ \t]*$/m;
  const plain = bare(code);
  // Other classes in the file have their own fields
  if (!start.test(code) || (plain.match(/\bclass\s+\w/g) ?? []).length !== 1) return code;
  const out: string[] = [];
  const moved: string[] = [];
  let depth = 0;
  let round = 0;
  for (const line of code.split("\n")) {
    const text = bare(line);
    const whole = round === 0 && /;\s*$/.test(text);
    const field = /^\s*(?:(?:private|protected|public|final|static)\s+)*(\w+)\s+(\w+)\s*=\s*(hardwareMap\..*)$/.exec(
      line
    );
    if (depth === 1 && whole && field !== null) {
      out.push("  " + field[1] + " " + field[2] + ";");
      moved.push("    " + field[2] + " = " + field[3]);
    } else if (depth === 1 && whole && /^\s*\w+\.\w+\(/.test(text)) moved.push("    " + line.trim());
    else if (depth > 1)
      out.push(line.replace(/^(\s*)(?:(?:private|public|static)\s+)+(?=(?:final\s+)?\w+\s+\w+\s*=)/, "$1"));
    else out.push(line);
    for (const c of text) {
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === "(") round++;
      else if (c === ")") round--;
    }
  }
  if (moved.length === 0) return out.join("\n");
  return out.join("\n").replace(start, (line) => line + "\n" + moved.join("\n"));
}

function fixProgram(code: string): string {
  if (!/\bclass\s+\w+[^{]*\bextends\s+(Linear)?OpMode\b/.test(bare(code))) return code;
  // A class with the name of its own annotation doesn't compile
  let out = NEARLY.reduce((text, [wrong, right]) => text.replace(wrong, right as string), code)
    .replace(/\bclass (TeleOp|Autonomous)\b/g, "class My$1")
    // Made-up packages, and real classes from the wrong one
    .replace(/^[ \t]*import\s+(static\s+)?([\w.]+?)(\.\*)?\s*;[^\n]*\n/gm, (line, isStatic, path: string, all) => {
      if (isStatic !== undefined) return line;
      if (/^com\.ftc\b/.test(path)) return "";
      if (all !== undefined) return line;
      const right = IMPORTS.get(path.split(".").pop()!);
      return right === undefined || right === path || !/^(com\.qualcomm|org\.firstinspires|java)\./.test(path)
        ? line
        : "";
    });
  out = fixPlaces(out);
  // Math.cos works in radians
  for (const [, name] of out.matchAll(/\bdouble (\w+) = [^;\n]*getYaw\(AngleUnit\.DEGREES\);/g))
    if (new RegExp("Math\\.(cos|sin)\\(-?" + name + "\\)").test(out))
      out = out.replace(new RegExp("(\\bdouble " + name + " = [^;\\n]*getYaw\\(AngleUnit\\.)DEGREES"), "$1RADIANS");
  // Without it the loop never runs
  if (/\bLinearOpMode\b/.test(out) && !/\bwaitForStart\(\)|\bopModeInInit\(\)/.test(bare(out)))
    out = out.replace(/^([ \t]*)while \(opModeIsActive\(\)/m, "$1waitForStart();\n$&");
  // A servo has a position, not an encoder
  for (const [, names] of bare(out).matchAll(/\bServo\s+(\w+(?:\s*,\s*\w+)*)\s*[;=]/g))
    for (const name of names.split(/\s*,\s*/))
      out = out.replace(new RegExp("\\b" + name + "\\.getCurrentPosition\\(\\)", "g"), name + ".getPosition()");
  const used = bare(out.replace(/^[ \t]*(import|package)\b[^\n]*$/gm, ""));
  const missing = [...IMPORTS].filter(
    ([name, path]) =>
      new RegExp("(?<![.\\w])" + name + "\\b").test(used) &&
      !new RegExp("\\b(class|enum|interface) " + name + "\\b").test(used) &&
      // Imported already, by name (a library may have a class of the same name) or with its whole package
      !new RegExp("^[ \\t]*import\\s+[\\w.]+\\." + name + "\\s*;", "m").test(out) &&
      !out.includes("import " + path.slice(0, path.lastIndexOf(".")) + ".*;")
  );
  if (!/^[ \t]*package\b/m.test(out)) out = "package org.firstinspires.ftc.teamcode;\n\n" + out.trimStart();
  if (missing.length === 0) return out;
  const lines = missing.map(([, path]) => "import " + path + ";\n").join("");
  const at = /^[ \t]*import\b/m.exec(out)?.index;
  if (at !== undefined) return out.slice(0, at) + lines + out.slice(at);
  const start = /^[ \t]*package\b[^\n]*\n\s*/m.exec(out);
  const after = start === null ? 0 : start.index + start[0].length;
  return out.slice(0, after) + lines + "\n" + out.slice(after);
}

/** An answer with the imports of its FTC programs put right. Pieces of code stay as they are. */
export function fixFtcCode(text: string): string {
  return text.replace(
    /(```(?:java)?[ \t]*\n)([\s\S]*?)(\n```)/g,
    (_, open, code, close) => open + fixProgram(code) + close
  );
}

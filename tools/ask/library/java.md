# Java programming for FTC (our own words; every code block compiles against FTC SDK 12.0 with Java 8, 2026-12-28)

## How do I start learning Java for FTC?
Learn it in this order, trying each step on a robot or in SolversScope's Drive Sim:
1. Make one motor turn in a TeleOp: a class, `hardwareMap.get`, `waitForStart()`, a `while (opModeIsActive())` loop and `setPower`.
2. Variables, `if` and comparisons: move a servo when a button is pressed.
3. Show values with telemetry. You will use it for every problem.
4. Drive the robot with four motors.
5. Methods and your own classes, so the code doesn't become one long file.
6. Encoders, then the IMU, then a simple autonomous.
7. Enums and state machines, then PID, then a path follower such as Pedro Pathing.
Change one thing at a time and test it. Reading and changing the SDK's sample OpModes is the quickest way to learn: copy one into your TeamCode folder and remove `@Disabled`.

## The parts of a Java OpMode, line by line
```java
package org.firstinspires.ftc.teamcode; // the folder this file is in

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode; // code from the SDK
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;

@TeleOp(name = "My First TeleOp") // puts it in the TeleOp list
public class MyFirstTeleOp extends LinearOpMode { // same name as the file
  @Override
  public void runOpMode() { // starts when you press INIT
    DcMotor arm = hardwareMap.get(DcMotor.class, "arm");
    waitForStart(); // waits for the START button
    while (opModeIsActive()) { // repeats until STOP
      arm.setPower(-gamepad1.left_stick_y);
      telemetry.addData("Arm", arm.getCurrentPosition());
      telemetry.update();
    }
  }
}
```
A class is a file of code, a method is a named set of steps inside it, and `{ }` show where each begins and ends. Every statement ends with `;`. In Android Studio, Alt+Enter on a red name adds the missing import.

## Variables and types in Java: int, double, boolean, String
A variable is a named box for a value. Its type says what fits in it:
```java
int target = 1200;          // whole numbers, such as encoder ticks
double power = 0.75;        // decimals, such as motor power
boolean isOpen = false;     // true or false
String step = "driving";    // text
final double MAX_POWER = 0.8; // final: can't be changed later
power = power * 0.5;        // no type the second time
int rounded = (int) 3.9;    // 3: the decimals are cut off
```
- Integer division drops the decimals: `1 / 2` is 0. Write `1.0 / 2` to get 0.5. This is a common reason why a power or distance is always 0.
- A variable made inside `{ }` exists only there. To keep a value from one loop to the next, make it before the loop, or at the top of the class.

## If statements and comparing values in Java
```java
if (gamepad1.a && !gamepad1.b) {
  claw.setPosition(0.6);
} else if (gamepad1.b || gamepad1.x) {
  claw.setPosition(0.2);
}
```
- `==` compares, `=` stores. `&&` is and, `||` is or, `!` is not, `!=` is not equal.
- Compare text with `.equals`: `name.equals("red")`, not `name == "red"`.
- Never compare decimals or encoder positions with `==`, they are almost never exactly equal. Check that they are close: `Math.abs(target - position) < 10`.
- With no `else`, nothing changes when the button is let go: the motor or servo keeps its last command.

## Loops in Java, and why a loop can freeze the robot
```java
while (opModeIsActive()) {
  // everything that must keep happening: read, decide, act
}
for (int i = 0; i < 4; i++) { // 4 times: i is 0, 1, 2, 3
  telemetry.addData("Number", i);
}
```
In a LinearOpMode one main loop does everything, many times a second. If a second loop or a `sleep()` runs inside it, the driving stops until that is finished.
- Every waiting loop must also check `opModeIsActive()`: `while (opModeIsActive() && arm.isBusy())`. Otherwise it keeps running after STOP and the robot app may restart.
- Never use `while (true)`.
- In an OpMode with `loop()`, don't write waiting loops at all: `loop()` itself is the loop. Use a state machine.

## Methods in Java: write the code once and use it again
```java
/** Limits a power and ignores tiny stick movements. */
double clean(double stick, double max) {
  if (Math.abs(stick) < 0.05) return 0;
  return Math.max(-max, Math.min(max, stick));
}

void setDrive(double left, double right) {
  leftDrive.setPower(left);
  rightDrive.setPower(right);
}
```
Use them like `setDrive(clean(-gamepad1.left_stick_y, 0.8), 0.5);`. The word before the name is the type it gives back (`double`), or `void` for nothing. The values in `( )` are its parameters. Methods go inside the class but outside `runOpMode()`. If you copy and paste the same lines, make them a method.

## Classes and objects: put each mechanism in its own class
```java
public class Claw {
  private static final double OPEN = 0.6;
  private static final double CLOSED = 0.2;
  private final Servo servo;

  public Claw(HardwareMap hardwareMap) { // the constructor: runs on "new"
    servo = hardwareMap.get(Servo.class, "claw");
  }

  public void open() {
    servo.setPosition(OPEN);
  }

  public void close() {
    servo.setPosition(CLOSED);
  }
}
```
In the OpMode: `Claw claw = new Claw(hardwareMap);` inside `runOpMode()` or `init()`, then `claw.open();`. The class is the plan, and `new` builds an object from it. `private` hides the details, `public` is what others may use. If the servo changes, you fix one file, and TeleOp and autonomous both keep working. This is also how subsystems start.

## One Robot class shared by TeleOp and autonomous
```java
public class Robot {
  public final DcMotorEx leftDrive, rightDrive;
  public final Servo claw;

  public Robot(HardwareMap hardwareMap) {
    leftDrive = hardwareMap.get(DcMotorEx.class, "leftDrive");
    rightDrive = hardwareMap.get(DcMotorEx.class, "rightDrive");
    claw = hardwareMap.get(Servo.class, "claw");
    leftDrive.setDirection(DcMotorSimple.Direction.REVERSE);
    leftDrive.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
    rightDrive.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
  }

  public void drive(double forward, double turn) {
    double max = Math.max(1, Math.abs(forward) + Math.abs(turn));
    leftDrive.setPower((forward + turn) / max);
    rightDrive.setPower((forward - turn) / max);
  }
}
```
Every OpMode starts with `Robot robot = new Robot(hardwareMap);`, so names and directions are set in one place. When it gets long, split it into a class for each mechanism.

## static and final: constants, and values that stay between OpModes
- `final`: can't be changed after it is set. Use it for hardware and constants.
- `static`: belongs to the class, not to one object, so there is only one of it.
- `public static final double ARM_UP = 1200;` is a constant that every class can read as `Constants.ARM_UP`. Keep the numbers you tune together in one `Constants` class.
- FTC Dashboard's `@Config` needs `public static` without `final`.
A static variable keeps its value when an OpMode ends, until the robot app restarts. That is useful for passing the robot's position from autonomous to TeleOp, but also a trap: a static `count` or `state` still has its old value in the next run. Set static values again in `init()`, and don't make hardware static.

## Pass the position or alliance from autonomous to TeleOp
Static variables keep their value after an OpMode ends, so one small class can carry values over:
```java
public class Handoff {
  public static double x = 0, y = 0, heading = 0;
  public static boolean isRed = true;
}
```
In autonomous, keep saving while it runs (`Handoff.x = currentX;`), because the last line may never be reached if the auto is stopped early. In TeleOp's init, read it. It is lost if the robot is turned off or the app restarts, so also give the drivers a button that resets the heading.

## Enums in Java: a fixed list of choices
```java
enum ArmPosition {
  DOWN(0), MIDDLE(600), UP(1200);

  final int ticks;

  ArmPosition(int ticks) {
    this.ticks = ticks;
  }
}
```
Use it like `ArmPosition wanted = ArmPosition.UP;` and `arm.setTargetPosition(wanted.ticks);`. An enum is safer than numbers or text: a spelling mistake is an error in Android Studio, not a robot that does something strange. Compare enums with `==`. They are what state machines are made of.

## State machine in Java for an FTC robot (code)
A state machine does a sequence of steps without stopping the main loop, so the robot can drive at the same time.
```java
enum Step { IDLE, LIFTING, DROPPING, LOWERING }

Step step = Step.IDLE;
ElapsedTime timer = new ElapsedTime();

void updateScoring() { // call once in every loop
  switch (step) {
    case IDLE:
      if (gamepad1.aWasPressed()) {
        lift.setTargetPosition(1200);
        step = Step.LIFTING;
      }
      break;
    case LIFTING:
      if (Math.abs(lift.getCurrentPosition() - 1200) < 20) {
        claw.setPosition(0.6);
        timer.reset();
        step = Step.DROPPING;
      }
      break;
    case DROPPING:
      if (timer.seconds() > 0.4) { // give the servo time
        lift.setTargetPosition(0);
        step = Step.LOWERING;
      }
      break;
    case LOWERING:
      if (lift.getCurrentPosition() < 20) step = Step.IDLE;
      break;
  }
}
```
Each case checks one thing, then moves on. Don't forget `break;`, or Java runs the next case too. The lift needs `RUN_TO_POSITION` and a power first.

## Timers: wait without sleep() in Java (ElapsedTime)
`sleep(500)` stops everything in the OpMode for half a second: no driving, no sensors. That is fine in a simple autonomous, not in TeleOp. Use a timer instead:
```java
ElapsedTime timer = new ElapsedTime();
boolean waiting = false;
while (opModeIsActive()) {
  if (gamepad1.aWasPressed()) {
    claw.setPosition(0.6);
    timer.reset();
    waiting = true;
  }
  if (waiting && timer.seconds() > 0.5) {
    arm.setPower(0.5); // half a second later
    waiting = false;
  }
  // driving code still runs here
}
```
`timer.seconds()` and `timer.milliseconds()` give the time since `reset()`. For a match timer, call `reset()` right after `waitForStart()`. `sleep()` only exists in LinearOpMode and counts in milliseconds.

## Toggle with one button press in Java (code)
A loop runs many times during one press, so `if (gamepad1.a) open = !open;` flips many times. Act only at the moment it goes down:
```java
boolean open = false;
while (opModeIsActive()) {
  if (gamepad1.aWasPressed()) {
    open = !open;
  }
  claw.setPosition(open ? 0.6 : 0.2);
}
```
`aWasPressed()` is true once for each press, and there is one for each button (`bWasPressed()`, `dpadUpWasPressed()`, `rightBumperWasPressed()`). Without it, remember the last loop: `if (gamepad1.a && !lastA) open = !open; lastA = gamepad1.a;`. `open ? 0.6 : 0.2` means 0.6 if open is true, otherwise 0.2.

## NullPointerException: what it means and how to fix it
"Attempt to invoke virtual method ... on a null object reference" means that you used a variable that has nothing in it yet. In FTC it is nearly always one of these:
- The `hardwareMap.get(...)` line for it is missing, or runs after the variable is used.
- It was made twice: `DcMotor arm = hardwareMap.get(...)` inside `init()` creates a new local variable and leaves the one at the top of the class empty. Remove the type: `arm = hardwareMap.get(...)`.
- `hardwareMap` was used at the top of the class (`DcMotor arm = hardwareMap.get(...)` outside any method). It is still null there: move it into `runOpMode()` or `init()`.
- An object was never made with `new`.
The error's first line with `teamcode` in it gives the file and line number. Look at what comes before the dot on that line: that is what was null.

## The robot crashed: how to read a Java error (stack trace)
1. Read the first line: the kind of error and its message.
2. Go down to the first line that has `org.firstinspires.ftc.teamcode` in it. It ends like `(Arm.java:42)`: file Arm, line 42. The lines above it are inside the SDK, not your mistake.
3. Look at that line for the cause.
Where to find it: on the Driver Station screen, in Logcat in Android Studio (filter by "teamcode" or "RobotCore"), or in the robot's log file.
Common ones:
- `NullPointerException`: something was used before it was set.
- `IllegalArgumentException: Unable to find a hardware device`: the name isn't in the active configuration.
- `ArrayIndexOutOfBoundsException`: a list position that doesn't exist. The first is 0.
- `TargetPositionNotSetException`: `RUN_TO_POSITION` was set before `setTargetPosition`.
- `ClassCastException`: the class doesn't fit the device.

## Android Studio shows red code: common Java errors when building
- "cannot find symbol": the name is misspelled, not made yet, made inside other `{ }`, or its import is missing. Alt+Enter adds an import.
- "';' expected": a missing `;`, often on the line above.
- "incompatible types: possible lossy conversion from double to int": put `(int)` in front, or make the variable a `double`.
- "class X is public, should be declared in a file named X.java": the class and the file must have the same name, with the same capitals.
- "missing return statement": one way through the method gives nothing back.
- "reached end of file while parsing": a `}` is missing.
- "unreachable statement": code after a `return` or an endless loop.
- "non-static ... cannot be referenced from a static context": you used `ClassName.thing` where you need an object made with `new`.
Fix the first error first: the others are often caused by it. If everything is red, sync Gradle.

## My OpMode doesn't show up on the Driver Station
Check, in this order:
1. It has `@TeleOp` or `@Autonomous` above the class. Autonomous OpModes are in the other list.
2. It doesn't have `@Disabled`. Copied samples do.
3. The class is `public`, isn't `abstract`, and extends `LinearOpMode` or `OpMode`.
4. The build really finished and was installed: look for errors in Android Studio, and that the right device is chosen. In OnBot Java, press Build Everything.
5. No other OpMode has the same name.
6. Restart the robot app from the Driver Station menu.

## The OpMode is stuck or the robot app restarts when I press stop
"OpMode stuck in loop()", "stuck in stop()" or a restart after STOP means that your code didn't give control back.
- LinearOpMode: every loop must check `opModeIsActive()`, also waiting loops inside your own classes. Pass the OpMode in, or a `BooleanSupplier` such as `this::opModeIsActive`.
- Before START use `while (opModeInInit())`: `opModeIsActive()` is false until START.
- OpMode with `loop()`: no `sleep`, no waiting loops, and nothing slow. `init()` and `loop()` must finish quickly.
- Don't catch and ignore `InterruptedException`: that is how STOP reaches your code.
- Close what you open (cameras, threads) at the end.

## Arrays and lists in Java
```java
DcMotor[] motors = {leftFront, rightFront, leftBack, rightBack};
for (DcMotor motor : motors) { // for each motor
  motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
}
double[] heights = {0, 12.5, 24};
double top = heights[2]; // counting starts at 0

List<Double> readings = new ArrayList<>(); // a list can grow
readings.add(distance);
if (readings.size() > 5) readings.remove(0);
```
An array has a fixed length (`motors.length`), and a list can get longer (`readings.size()`). Lists hold objects, so write `Double` and `Integer`, not `double` and `int`. Asking for a position that doesn't exist crashes the OpMode.

## Inheritance and interfaces: share code between OpModes
Your OpMode `extends LinearOpMode`: it gets everything that class has (`gamepad1`, `telemetry`, `sleep`). You can do the same for your own OpModes, such as a red and a blue auto:
```java
public abstract class BaseAuto extends LinearOpMode {
  abstract boolean isRed(); // each auto must say

  @Override
  public void runOpMode() {
    double side = isRed() ? 1 : -1;
    waitForStart();
    // the same auto for both, using side to mirror it
    telemetry.addData("Side", side);
    telemetry.update();
  }
}
```
Then each auto is short: `@Autonomous public class RedAuto extends BaseAuto { boolean isRed() { return true; } }`. The base class is `abstract` and has no `@Autonomous`, so it isn't in the list. `@Override` means that you replace a method of the class above. An interface is only a list of methods that a class promises to have (`implements`). Having parts (a Robot with an Arm) is usually simpler than extending.

## Lambdas in Java: what does -> or :: mean?
A lambda is a small method without a name, passed to other code to run later.
```java
Runnable openClaw = () -> claw.setPosition(0.6);
openClaw.run();
BooleanSupplier atTop = () -> lift.getCurrentPosition() > 1150;
if (atTop.getAsBoolean()) openClaw.run();
BooleanSupplier running = this::opModeIsActive; // an existing method
```
Command-based libraries such as SolversLib use them a lot: `new InstantCommand(() -> claw.open())`. A lambda can only use local variables that never change after they are set. If you get "should be final or effectively final", make the variable a field at the top of the class.

## Which Java version does FTC use?
FTC robot code is Java 8, running on Android on the Control Hub. Lambdas, method references, streams and `List`/`Map` work. Newer Java isn't available by default: `var`, `switch` with arrows, records, text blocks and `List.of()` don't compile or can't be relied on. Use `Arrays.asList(...)` instead. Code from the internet or an AI often uses newer Java, so check for these. Also, there is no desktop Java: no windows and no `Scanner(System.in)`. Input comes from the gamepads and output goes to telemetry. Kotlin works too, and can be mixed with Java.

## Math in Java for robots: angles, limits and rounding
```java
double limited = Range.clip(power, -1, 1);
double radians = Math.toRadians(90); // sin, cos and tan need radians
double distance = Math.hypot(dx, dy); // straight-line distance
double angle = Math.toDegrees(Math.atan2(dy, dx)); // direction of a point
double curved = Math.copySign(stick * stick, stick); // gentler near the middle
double turnError = AngleUnit.normalizeDegrees(target - heading); // shortest way
```
The last line matters: from 170 to -170 degrees is a 20 degree turn, but plain subtraction gives -340 and the robot spins the long way. Other useful ones: `Math.abs`, `Math.max`, `Math.signum`, and `Range.scale(x, 0, 1, 0.2, 0.8)`, which moves a value from one range to another. `^` is not a power in Java: use `x * x` or `Math.pow(x, 2)`.

## Debug your code with telemetry
```java
telemetry.addData("Step", step);
telemetry.addData("Arm", "%d of %d", arm.getCurrentPosition(), arm.getTargetPosition());
telemetry.addData("Heading", "%.1f", heading); // one decimal
telemetry.addLine("Ready");
telemetry.update(); // nothing shows without this in a LinearOpMode
```
When something doesn't work, show what the code thinks: the button, the step it is in, the sensor, the target and the power. Then find the first one that is wrong. If the values are right but nothing moves, the problem is in the wiring or the configuration. If a value never changes, that code isn't running. `telemetry.setAutoClear(false)` keeps old lines. For graphs, use FTC Dashboard or Panels in practice, or log the run and open it in SolversScope.

## Drive forward a distance in autonomous with encoders (Java code)
```java
static final double TICKS_PER_INCH = 537.7 / (Math.PI * 104 / 25.4); // 312 RPM motor, 104 mm wheel

void driveInches(double inches, double power) {
  int ticks = (int) Math.round(inches * TICKS_PER_INCH);
  for (DcMotor motor : motors) {
    motor.setTargetPosition(motor.getCurrentPosition() + ticks);
    motor.setMode(DcMotor.RunMode.RUN_TO_POSITION); // after the target
    motor.setPower(power);
  }
  while (opModeIsActive() && motors[0].isBusy()) {
    telemetry.addData("Ticks left", motors[0].getTargetPosition() - motors[0].getCurrentPosition());
    telemetry.update();
  }
  for (DcMotor motor : motors) {
    motor.setPower(0);
    motor.setMode(DcMotor.RunMode.RUN_USING_ENCODER);
  }
}
```
After `waitForStart()`: `driveInches(24, 0.4);`. Use your own motor's ticks and wheel size. `motors` is an array of the drive motors with their directions already set. If it goes too far or not far enough, measure and correct TICKS_PER_INCH. A negative distance drives backward.

## Turn to an angle with the IMU (Java code)
```java
void turnTo(double targetDegrees) {
  double error;
  do {
    double heading = imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES);
    error = AngleUnit.normalizeDegrees(targetDegrees - heading);
    double power = Range.clip(error * 0.015, -0.5, 0.5);
    if (Math.abs(power) < 0.1) power = Math.copySign(0.1, power); // enough to move
    leftDrive.setPower(-power); // positive error: turn left
    rightDrive.setPower(power);
  } while (opModeIsActive() && Math.abs(error) > 1.5);
  leftDrive.setPower(0);
  rightDrive.setPower(0);
}
```
Set up the IMU first (`imu.initialize` with the hub's direction) and call `imu.resetYaw()` in init. Turning left makes the heading go up. If it spins the wrong way without stopping, swap the two signs. If it swings back and forth, lower 0.015. On a mecanum robot, give both left motors one power and both right motors the other.

## Move an arm or slide to set heights with buttons (Java code)
```java
lift.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER); // start at the bottom
lift.setTargetPosition(0);
lift.setMode(DcMotor.RunMode.RUN_TO_POSITION);
lift.setPower(0.8);
waitForStart();
int target = 0;
while (opModeIsActive()) {
  if (gamepad2.a) target = 0;
  if (gamepad2.b) target = 800;
  if (gamepad2.y) target = 1600;
  target += (int) (-gamepad2.left_stick_y * 15); // small changes by hand
  target = Range.clip(target, 0, 1700); // never past the ends
  lift.setTargetPosition(target);
  telemetry.addData("Lift", "%d of %d", lift.getCurrentPosition(), target);
  telemetry.update();
}
```
The order matters: target first, then `RUN_TO_POSITION`, then power. The motor holds the height by itself. Find your own numbers by moving it by hand and reading the telemetry. If it goes the wrong way, reverse the motor.

## Hold an arm at a position with a PID controller (Java code)
```java
double kP = 0.005, kI = 0, kD = 0.0002;
double target = 500; // encoder ticks
double sum = 0, lastError = 0;
ElapsedTime timer = new ElapsedTime();
waitForStart();
timer.reset();
while (opModeIsActive()) {
  double dt = Math.max(timer.seconds(), 0.001);
  timer.reset();
  double error = target - arm.getCurrentPosition();
  sum = Range.clip(sum + error * dt, -1000, 1000); // limits windup
  double power = kP * error + kI * sum + kD * (error - lastError) / dt;
  lastError = error;
  arm.setPower(Range.clip(power, -1, 1));
}
```
The motor runs with `RUN_WITHOUT_ENCODER`, which still reads the encoder. Tune kP first until it gets there without swinging, then a little kD, and kI only if it stops short. An arm that sags needs a constant power against gravity more than it needs kI.

## Choose the alliance and start side before the match (Java code)
```java
boolean isRed = true;
boolean isLeft = true;
while (opModeInInit()) { // after INIT, before START
  if (gamepad1.b) isRed = true;
  if (gamepad1.x) isRed = false;
  if (gamepad1.dpad_left) isLeft = true;
  if (gamepad1.dpad_right) isLeft = false;
  telemetry.addData("Alliance (B red, X blue)", isRed ? "RED" : "BLUE");
  telemetry.addData("Side (dpad)", isLeft ? "LEFT" : "RIGHT");
  telemetry.update();
}
if (isRed) {
  telemetry.addLine("Running the red auto");
}
```
One auto with a choice is easier to keep working than four copies. Add it to the pre-match checklist so that nobody forgets it.

## Should we use threads in FTC Java code?
Almost never. Two threads that use the same motor or variable cause bugs that come and go. The hub handles one command at a time, so threads don't make hardware faster either. To do two things at once, use one loop: each mechanism gets an `update()` method that does a little work and returns at once, and a state machine or timer decides what's next. Loop slow? Use bulk reads and fewer I2C reads. If you do need a thread (such as for slow math), stop it when the OpMode ends, and only share simple values marked `volatile`.

## Write clean Java code for the robot, and what judges like to see
- Names say what it is, with the unit: `armTargetTicks`, not `x2`. Classes start with a capital (`Intake`), methods and variables don't (`setPower`), constants are `ALL_CAPS`.
- One class for each mechanism. OpModes only say what to do and when.
- No loose numbers in the middle of the code: name them in Constants.
- Short methods that do one thing. A comment says why, not what.
- Delete dead code: Git remembers it.
- Use Git: small commits with a message, and a tag for the version that worked at an event. Don't change code right before a match without testing.
In the portfolio, show a diagram of your classes or states, a problem that you solved with sensors or control, and data from before and after.

## Android Studio, OnBot Java or Blocks: which should we use?
- Blocks: drag and drop in a web browser. Best for a first week or a team that has never programmed. It can show the Java it makes, which is a good way to move on.
- OnBot Java: real Java in a web browser on the robot. Nothing to install, but little help with mistakes, and adding libraries is harder.
- Android Studio: the full tool. It finds errors while you type, works with Git, and is what libraries such as Pedro Pathing, Road Runner and SolversLib expect. It needs a good laptop and some setup.
Start with Blocks or OnBot Java if you're new, and move to Android Studio when more than one person writes code or you want a library.

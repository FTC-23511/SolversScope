# FTC software and tools that teams use (our own words; names checked against each project's docs and source, 2026-12-27)

## What is Pedro Pathing?
Pedro Pathing is a free, open-source path-following library for FTC robots. You describe a route on the field as lines and curves, and it drives the robot along it by itself, mostly in autonomous. It is made by FTC community members, not by FIRST, and is one of the two best-known FTC path followers (the other is Road Runner).
- Paths are straight lines or Bezier curves, so the robot can take smooth turns without stopping.
- It reads the robot's position from a localizer (such as odometry pods) many times a second, and corrects the motors when the robot is off the path or gets pushed.
- It follows the path by where the robot is, not by a timer, so a delay doesn't make it cut corners.
- It works with mecanum and swerve drivetrains.
- It can also drive in TeleOp: field-centric driving, holding a spot, or driving to a spot by itself.
The current version is Pedro Pathing 3 (3.0.x), a rewrite with a new way to write paths and a new following algorithm called Foresight. Code for Pedro 1 or 2 does not work in it without changes. The Seattle Solvers robot uses Pedro Pathing 3.

## Pedro Pathing: what you need, and how to install it
You need a mecanum or swerve drivetrain, a way to know the robot's position (a localizer), and Android Studio.
Localizers it supports: goBILDA Pinpoint, OctoQuad, SparkFun OTOS, two dead wheels with the IMU, three dead wheels, and three dead wheels with the IMU.
Two ways to install:
- Easiest: clone the Pedro Pathing Quickstart project in Android Studio (File > New > Project from Version Control). It is the normal FTC project with Pedro already added.
- In a project you already have: add the Dairy Foundation releases repository and the dependencies `com.pedropathing:revhub` and `com.pedropathing:tuning` to `build.dependencies.gradle`, sync Gradle, then copy the `pedro` package from the Quickstart into TeamCode.
Then tune it before you write autos. The exact version numbers are on the installation page of Pedro's own docs.

## How to write a path in Pedro Pathing 3 (code)
```java
import static com.pedropathing.api.Paths.*;
import com.pedropathing.api.PoseFactory;
import com.pedropathing.math.Pose;
import com.pedropathing.paths.Path;

PoseFactory p = PoseFactory.degrees();   // x inches, y inches, heading degrees
Pose start = p.of(9, 60, 0);
Pose control = p.of(40, 60, 0);
Pose score = p.of(48, 84, 90);

Path straight = line(start, score).linear(start, score);
Path curved = curve(start, control, score).tangent();
Path both = path(straight, line(score, start).constant(score)); // one after the other
```
A curve starts at its first pose and ends at its last. The poses between only pull the curve toward them. `through(...)` makes a curve that passes through every pose.
Which way the robot faces: `.linear(a, b)` turns steadily from one heading to the other, `.constant(pose)` keeps one heading, `.tangent()` faces along the path (the default), `.reverseTangent()` drives it backward, `.facingPoint(pose)` keeps facing a point.
These poses are only examples: use your own.

## Pedro Pathing 3 autonomous example: an auto that drives to two points (code)
```java
import static com.pedropathing.api.Paths.*;
import com.pedropathing.api.PoseFactory;
import com.pedropathing.follower.Follower;
import com.pedropathing.math.Pose;

@Autonomous(name = "Pedro Example")
public class PedroExample extends OpMode {
  private final PoseFactory p = PoseFactory.degrees();
  private final Pose start = p.of(9, 60, 0);
  private final Pose score = p.of(48, 84, 90);
  private Follower follower;
  private int step = 0;

  @Override public void init() {
    follower = Constants.create(hardwareMap); // your tuned Constants class
    follower.setPose(start);
  }
  @Override public void start() {
    follower.follow(line(start, score).linear(start, score));
  }
  @Override public void loop() {
    follower.update(); // every loop, or the robot doesn't move
    if (step == 0 && !follower.isBusy()) {
      // reached the end: score here, then drive back
      follower.follow(line(score, start).linear(score, start));
      step = 1;
    }
  }
}
```
For more points, add more steps. SolversLib's `FollowPathCommand` or Pedro's Ivy library can also run steps in order.

## How to drive with Pedro Pathing 3 in TeleOp (code)
```java
// in init():
follower = Constants.create(hardwareMap); // your tuned Constants class
follower.setPose(startPose);
// in loop(), field-centric driving:
follower.manual(ManualDrive.fieldCentric(
    -gamepad1.left_stick_y, gamepad1.left_stick_x,
    gamepad1.right_stick_x, follower.pose().heading()));
follower.update();
telemetry.addData("Position", follower.pose()); // inches, heading in radians
```
For robot-centric driving, call `follower.manual(forward, lateral, turn)`. `ManualDrive.driveOrHold(follower, forward, lateral, turn)` holds the robot in place when the sticks are let go. `follower.hold(pose)` holds a spot, and `follower.follow(path)` drives a path by itself. To keep the position from autonomous, save `follower.pose()` in a static variable when the auto stops and pass it to `setPose` in TeleOp.

## Pedro Pathing coordinates
Pedro uses inches. (0, 0) is the bottom left corner of the field, x goes right and y goes up, so the center is (72, 72). Heading 0 faces right (+x), 90 degrees faces up (+y), and turning left (counter-clockwise) is positive. `PoseFactory.degrees()` lets you write degrees; `new Pose(x, y, heading)` and `pose.heading()` use radians.
FTC's own coordinates and Road Runner have (0, 0) in the center of the field instead. From FTC coordinates to Pedro: `new Pose(y + 72, 72 - x, heading - Math.PI / 2)`.

## How to tune Pedro Pathing 3
Tuning measures how your robot really drives. Pedro 3 does most of it with AutoTune, a web page that the robot itself serves: connect to the robot's Wi-Fi and open 192.168.43.1:10158 (Control Hub). In order:
1. Drivetrain: enter the motor names, check that each wheel turns the right way.
2. Localization: set up your localizer. Test: push the robot forward and x must go up; push it left and y must go up.
3. Foresight: it drives by itself to measure top speed, slowing down and braking, forward and sideways. Give it plenty of room.
4. Constants: copy the settings it writes into your `Constants.java`.
5. Test: run the Line, Curved and Hold tests.
Tune again when the robot's weight, wheels or drivetrain change. Most bad paths come from bad localization, so check that first.

## Pedro Pathing problems: the robot doesn't follow the path
- It doesn't move: `follower.update()` must run in every loop. Call `follower.follow(path)` only one time, when the path starts: calling it again in each loop starts the path over.
- It drives the wrong way or spins: a motor direction is wrong, or the localizer counts backward. Push the robot by hand and watch x, y and heading.
- It ends in the wrong place: check that `setPose` matches where the robot really starts, then the pod offsets and directions.
- It wobbles or overshoots: run the Foresight tuning again.
- Old examples don't compile: names changed in Pedro 3.

## Pedro Pathing 2 code in Pedro 3: what changed
Older tutorials show Pedro 2. The nearest names in Pedro 3 are:
- `Constants.createFollower(hardwareMap)` is now `Constants.create(hardwareMap)`
- `follower.setStartingPose(pose)` is now `follower.setPose(pose)`
- `follower.followPath(path)` is now `follower.follow(path)`
- `follower.pathBuilder().addPath(new BezierLine(a, b))` is now `Paths.line(a, b)`; `new BezierCurve(...)` is now `Paths.curve(...)`; a PathChain is now `Paths.path(path1, path2)`
- `setLinearHeadingInterpolation`, `setConstantHeadingInterpolation` and `setTangentHeadingInterpolation` are now `.linear()`, `.constant()` and `.tangent()`
- `startTeleopDrive()` and `setTeleOpDrive(...)` are now `follower.manual(...)`
- `follower.isBusy()` and `follower.update()` are the same
- The old PIDF tuners are replaced by AutoTune and Foresight

## What is Road Runner?
Road Runner is a free, open-source motion planning library for FTC by Acme Robotics. You write a trajectory, and it drives the robot along it at planned speeds, mostly in autonomous. It works with mecanum and tank drivetrains.
- It plans the speed for every moment of the move (a motion profile), then corrects with feedback. So it follows a timed plan, while Pedro Pathing follows by position.
- The current version is 1.0. Code for the old 0.5 version doesn't work in it.
- Autos are built from Actions, which can run one after another or at the same time.
- Localizers: drive encoders, two or three dead wheels, goBILDA Pinpoint and SparkFun OTOS.
- Most teams start from the Road Runner quickstart project, which also has FTC Dashboard. MeepMeep previews its paths on a computer.
It is not the cartoon bird: in FTC, Road Runner is the library.

## Road Runner 1.0 autonomous example (code)
```java
@Autonomous
public class RoadRunnerExample extends LinearOpMode {
  @Override public void runOpMode() {
    Pose2d begin = new Pose2d(0, 0, 0); // inches, radians
    MecanumDrive drive = new MecanumDrive(hardwareMap, begin);
    Action auto = drive.actionBuilder(begin)
        .splineTo(new Vector2d(30, 30), Math.PI / 2)
        .waitSeconds(0.5)
        .strafeTo(new Vector2d(0, 30))
        .turn(Math.toRadians(90))
        .build();
    waitForStart();
    Actions.runBlocking(auto);
  }
}
```
`MecanumDrive` comes from the quickstart. Other builder steps: `lineToX`, `lineToY`, `splineToLinearHeading`, `splineToConstantHeading`, `strafeToLinearHeading`, `turnTo`, `setTangent`, `stopAndAdd(action)` (stop and do something) and `afterTime(seconds, action)` (do it while driving). `SequentialAction` and `ParallelAction` combine actions.

## How to tune Road Runner 1.0
Use the OpModes in the quickstart, in this order:
1. Set the motor names, IMU and localizer in `MecanumDrive`, and check the directions with `MecanumDirectionDebugger` or `DeadWheelDirectionDebugger`.
2. `ForwardPushTest`: push the robot forward a measured distance to get `inPerTick`.
3. `ForwardRampLogger` (with dead wheels) for kS and kV. `LateralPushTest` or `LateralRampLogger` for sideways.
4. `AngularRampLogger` for the track width.
5. `ManualFeedforwardTuner` for kA, then `ManualFeedbackTuner` for the feedback gains.
6. `SplineTest` to check it.
FTC Dashboard shows the graphs while tuning.

## Road Runner or Pedro Pathing: which should we use?
Both are good, free and used by many teams. The main differences:
- Pedro Pathing follows by position: if the robot is pushed or slowed, it carries on from where it is. Road Runner follows a timed plan, which makes the time of each move easy to predict.
- Pedro 3 tunes itself mostly through a web page (AutoTune). Road Runner is tuned with a list of OpModes and graphs.
- Pedro works with mecanum and swerve. Road Runner works with mecanum and tank.
- Pedro also has driving for TeleOp. Road Runner is mostly for autonomous.
For a new mecanum team, Pedro Pathing 3 is a good first choice, and it is what the Seattle Solvers use. Stay with Road Runner if your team already knows it or has a tank drive. Either one needs good localization: odometry pods help more than the choice of library.

## Do we need a path-following library? Simple ways to drive in autonomous
No. A first auto can drive by encoder counts (`RUN_TO_POSITION`) and turn with the IMU, which is enough to leave the wall or park. A path follower such as Pedro Pathing or Road Runner is worth it when the auto makes several moves, drives curves or must be accurate every time. It takes odometry and tuning first.
Words you will meet:
- Localization: knowing where the robot is.
- Pose: x, y and heading.
- Bezier curve: a smooth curve set by a start point, an end point and control points that pull it to the side. Pedro Pathing's curves are Bezier curves.
- Spline: smooth curves joined together. Road Runner uses splines.
- Pure pursuit: a simple path follower that always steers toward a point a set distance ahead on the path. SolversLib and FTCLib include one.
- Motion profile: a plan of the speed at each moment, with limited acceleration.

## What is FTC Dashboard?
FTC Dashboard is a web page that runs on the robot, by Acme Robotics. Connect the computer to the robot's Wi-Fi and open 192.168.43.1:8080/dash (Control Hub). It shows telemetry as text and graphs, draws the robot on a field, shows the camera, and changes numbers while the robot runs.
- To change a number live, put `@Config` above the class and make the field `public static` and not `final`.
- To send telemetry to both the Driver Station and the Dashboard: `telemetry = new MultipleTelemetry(telemetry, FtcDashboard.getInstance().getTelemetry());`
- Changes made there are lost on restart: copy good values into the code.
It is for practice. For competition see rule R704.

## What is Panels?
Panels is a dashboard for FTC robots by Lazar, from team 19234 ByteForce. It does the same kind of job as FTC Dashboard: live telemetry, graphs, a field view, the camera, changing numbers while the robot runs, and starting OpModes. Connect to the robot's Wi-Fi and open 192.168.43.1:8001 (Control Hub).
- To change numbers live, put `@Configurable` above the class (FTC Dashboard uses `@Config`).
- Telemetry goes through `PanelsTelemetry`.
- The Pedro Pathing Quickstart comes with it.
It is for practice. For competition see rule R704.

## What is MeepMeep?
MeepMeep is a program for your computer that shows Road Runner paths on a picture of the field. You write the path, run it, and see a robot drive it, without a robot. It helps to check an auto before trying it. It only shows the plan: a real robot can slip or be badly tuned. For Pedro Pathing, use Pedro's own visualizer instead, a web page where you draw the path and it writes the code.

## What is SolversLib?
SolversLib is an FTC programming library made by our own team, FTC 23511 Seattle Solvers. It is a maintained continuation of FTCLib, and hundreds of teams use it.
- Command-based programming: `CommandOpMode`, `SubsystemBase`, `InstantCommand`, `SequentialCommandGroup`, `ParallelCommandGroup`.
- Easier hardware: `MotorEx`, `MotorGroup`, `ServoEx`, `CRServoEx`, and `GamepadEx` for buttons.
- PID and feedforward controllers, kinematics, and pure pursuit.
- A Pedro Pathing module with `FollowPathCommand`, `HoldPointCommand` and `TurnToCommand`. SolversLib 0.3.6 and newer needs Pedro Pathing 3.
To install it, add the Dairy Foundation releases repository and `org.solverslib:core` (and `org.solverslib:pedroPathing` for Pedro). To move from FTCLib, change `com.arcrobotics.ftclib` to `com.seattlesolvers.solverslib` in the imports. Never have both in one project. It has no vision part: use the SDK's VisionPortal.

## SolversLib command-based example (code)
```java
@TeleOp
public class MyTeleOp extends CommandOpMode {
  @Override public void initialize() {
    Intake intake = new Intake(hardwareMap); // your class, extends SubsystemBase
    register(intake);
    GamepadEx driver = new GamepadEx(gamepad1);
    driver.getGamepadButton(GamepadKeys.Button.A)
        .whenPressed(new InstantCommand(intake::on, intake))
        .whenReleased(new InstantCommand(intake::off, intake));
  }
}
```
In an auto with Pedro Pathing, run steps in order:
```java
schedule(new SequentialCommandGroup(
    new FollowPathCommand(follower, toScore),
    new InstantCommand(shooter::fire, shooter),
    new FollowPathCommand(follower, toPark)));
```
`follower.update()` still has to run every loop.

## What is command-based programming?
A way to organize robot code. A subsystem is one part of the robot (drivetrain, intake, lift) with its motors and sensors. A command is something it does ("intake on", "lift to top", "follow this path"). A scheduler runs the commands and doesn't let two commands use one subsystem at the same time. Commands can run one after another or together, which makes autos short to write.
FTC libraries that do this: SolversLib (by Seattle Solvers), FTCLib (the older one it came from), NextFTC (written in Kotlin) and Mercurial (by Dairy). You don't need one: a state machine with `switch` or an enum is fine for a simple robot.

## What are FTCLib, NextFTC, Dairy and Sloth?
- FTCLib: an older library for FTC with command-based programming, motor and gamepad helpers and controllers. SolversLib is its maintained continuation, so new projects should use that.
- NextFTC: a library built around commands and triggers, written in Kotlin and usable from Java. It has a Pedro Pathing module.
- Dairy: a group of open-source FTC libraries from the Dairy Foundation, such as Mercurial (commands) and Sloth. It also hosts the downloads of Pedro Pathing and SolversLib.
- Sloth: hot reload. It sends only your changed TeamCode to the robot, in about a second, instead of installing the whole app again. Changing libraries still needs a full install.

## What is a Limelight?
The Limelight 3A is a smart camera for robots. It has its own computer inside, so finding things in the picture doesn't slow the Control Hub. It plugs into the Control Hub by USB, and the FTC SDK supports it directly (`Limelight3A`).
- It can find AprilTags, colored objects and objects that a neural network was trained on. You set these up as "pipelines" in its web page.
- The robot code asks for the latest result: `tx` is how far the target is to the side and `ty` how far up or down, in degrees.
- A normal USB webcam with the SDK's VisionPortal is cheaper and also reads AprilTags.
The SDK sample is SensorLimelight3A. Rule R702 covers its software.

## EasyOpenCV or VisionPortal: which should we use for the camera?
Use VisionPortal. It is the FTC SDK's own way to use cameras: it reads AprilTags, finds colors and runs your own OpenCV code (a VisionProcessor), several at once. EasyOpenCV is the older community library for running OpenCV on a camera. It has been inside the SDK since version 8.2 and old code that uses it still works, but new code is simpler with VisionPortal.

## goBILDA Pinpoint, SparkFun OTOS or OctoQuad: what do they do?
All three help the robot know where it is, and Pedro Pathing supports all three.
- goBILDA Pinpoint: reads two odometry pods and has its own IMU. It works out x, y and heading by itself and sends them over I2C. The usual choice.
- SparkFun OTOS: a sensor that watches the floor tiles with light, like a computer mouse. No pods, but it must sit at the right height and be kept clean.
- OctoQuad: reads up to 8 encoders at once, and can also work out the position from pods.
Two dead wheels plugged into motor encoder ports with the hub's IMU also work, and cost less.

## AdvantageScope, AdvantageKit and SolversScope: how are they related?
AdvantageScope is a free program by FRC team 6328 for looking at robot logs and live data, with graphs and 2D and 3D fields. SolversScope, this app, is built from AdvantageScope by Seattle Solvers for FTC, with the shooter, driving and robot-code simulators added. AdvantageKit is team 6328's logging library for FRC robot code: it records every input so that a match can be replayed.

## What are OPR and FTCScout?
OPR (Offensive Power Rating) estimates how many points one team adds to its alliance. Match scores are for two teams together, so it is worked out from all matches with least squares. It is a rough guide for scouting: it is unreliable after only a few matches, and it doesn't count for rankings.
FTCScout is a free website by FTC alumni with teams, events, match results and statistics such as OPR.

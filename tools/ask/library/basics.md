# FTC basics (our own words)

## Motor power: the range is -1 to 1
DcMotor `setPower` takes a number from -1.0 to 1.0. Negative power is normal: it turns the motor the other way. 0 stops it. Anything outside the range is cut to -1 or 1.
- To limit a value: `power = Math.max(-1.0, Math.min(1.0, power));` or `Range.clip(power, -1.0, 1.0)`.
- To flip which way is forward: `motor.setDirection(DcMotorSimple.Direction.REVERSE)`. On most drivetrains one side has to be reversed.
- With zero power, `ZeroPowerBehavior.BRAKE` resists turning and `FLOAT` lets the motor coast.

## Servo positions: 0 to 1
A standard Servo takes `setPosition` from 0.0 to 1.0, which covers the range of angles it is programmed for (not degrees). A continuous rotation servo is a CRServo and takes `setPower` from -1 to 1, like a motor. A standard servo doesn't report where it is: `getPosition` only returns the last position you asked for. `scaleRange` limits how far it can turn.

## Motor run modes and encoders
- `RUN_WITHOUT_ENCODER`: power goes straight to the motor. The encoder can still be read.
- `RUN_USING_ENCODER`: the hub controls speed, so `setVelocity` (ticks per second) works properly.
- `RUN_TO_POSITION`: call `setTargetPosition` first, then set this mode, then give it power. The hub drives to the target.
- `STOP_AND_RESET_ENCODER`: stops the motor and sets the count to 0.
Distance = ticks / ticks per wheel turn x wheel circumference. Wheel circumference = 3.1416 x wheel diameter.
Example: a goBILDA 312 RPM motor gives 537.7 ticks per turn. With a 104 mm wheel (326.7 mm around) that is about 1.65 ticks per mm.

## LinearOpMode and OpMode
- LinearOpMode: write everything in `runOpMode()`. Set up hardware, call `waitForStart()`, then loop with `while (opModeIsActive())`. Good for beginners and autos.
- OpMode: the SDK calls `init()`, `init_loop()`, `start()`, `loop()` and `stop()` for you. Never use long waits or endless loops inside `loop()`.
- Put `@TeleOp(name="...")` or `@Autonomous(name="...")` above the class so it shows on the Driver Station. `@Disabled` hides it.
- `telemetry.addData("Name", value)` then `telemetry.update()` shows values on the Driver Station.

## Hardware map: "device not found" errors
`hardwareMap.get(DcMotor.class, "leftFront")` looks a device up by the name in the active robot configuration on the Driver Station. The name must match exactly, including capital letters, and the class must match the device type. If it says it can't find the hardware device: check that the right configuration is active, the spelling, and that the device is on the port you configured.

## Mecanum drive code
```java
double y = -gamepad1.left_stick_y; // up on the stick is negative
double x = gamepad1.left_stick_x * 1.1; // helps strafing
double turn = gamepad1.right_stick_x;
double max = Math.max(Math.abs(y) + Math.abs(x) + Math.abs(turn), 1);
leftFront.setPower((y + x + turn) / max);
leftBack.setPower((y - x + turn) / max);
rightFront.setPower((y - x - turn) / max);
rightBack.setPower((y + x - turn) / max);
```
From above, the rollers of the four wheels should form an X. If the robot spins or goes sideways when it should go forward, check motor directions and which motor is in which port.

## Gamepad values
Sticks go from -1 to 1, and pushing a stick up gives a negative y. Triggers go from 0 to 1. Buttons are true or false. To act once per press, compare with the last loop (`if (gamepad1.a && !lastA)`) or use `gamepad1.aWasPressed()` in recent SDK versions.

## Control Hub ports
A REV Control Hub or Expansion Hub has 4 motor ports (0 to 3), 6 servo ports (0 to 5), 4 I2C buses (0 to 3), 8 digital channels (0 to 7) and 4 analog inputs (0 to 3). Analog inputs read 0 to 3.3 V. The Control Hub has a built-in IMU on I2C bus 0. What is legal on a competition robot, and how many of each, is in the ROBOT rules (the R rules).

## AprilTag detection code (SDK 12.0, this season)
```java
AprilTagProcessor aprilTag = AprilTagProcessor.easyCreateWithDefaults();
VisionPortal portal = VisionPortal.easyCreateWithDefaults(
    hardwareMap.get(WebcamName.class, "Webcam 1"), aprilTag);
// in the loop:
for (AprilTagDetection detection : aprilTag.getDetections()) {
  if (detection instanceof AprilTagClusterDetection) {
    AprilTagClusterDetection cluster = (AprilTagClusterDetection) detection;
    telemetry.addData("Cluster", cluster.metadata.name);
    telemetry.addData("Range, bearing", "%.1f in, %.1f deg",
        detection.ftcPose.range, detection.ftcPose.bearing);
  } else {
    telemetry.addData("Tag", ((AprilTagSingleDetection) detection).id);
  }
}
telemetry.update();
```
SDK 12.0 changed this: a detection is now a single tag or a cluster (a group of tags read together), so older code that reads `detection.id` no longer compiles. In BIOBUZZ each cluster's origin is the center of the CELL opening, which makes aiming easy. The full sample is ConceptAprilTag.

## Which way the robot faces: the IMU
Use the `IMU` interface with a `RevHubOrientationOnRobot` that says which way the hub's logo and USB ports face. Read heading with `imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES)`. Turning left (counter-clockwise from above) makes yaw go up, from -180 to 180. `imu.resetYaw()` makes the current direction 0.

## Field-centric driving
Field-centric driving moves the robot the way the driver pushes the stick, however the robot is turned. Rotate the stick by minus the heading (radians) before the mecanum math:
```java
double rotX = x * Math.cos(-heading) - y * Math.sin(-heading);
double rotY = x * Math.sin(-heading) + y * Math.cos(-heading);
```

## PID and feedforward for FTC mechanisms
Power = kP x error + kI x sum of error + kD x change of error, plus feedforward.
- Start with only kP. Raise it until the mechanism gets there quickly and just starts to swing past, then add kD to calm it. Use kI only for a small error that never goes away.
- Lift: add a constant power that holds it up against gravity (kG). Arm: that power times the cosine of its angle from level.
- Flywheel: use mostly feedforward (kV x target speed) with a small kP. Or `setVelocity` with `setVelocityPIDFCoefficients`.
- Divide by the battery voltage (multiply power by 12 / voltage) so it behaves the same on a low battery.

## Can AprilTags tell us where our robot is on the field? Not this season
No. The BIOBUZZ AprilTags are on the HIVE CELLS, which move when the HIVE tips, so the SDK 12.0 notes say they are not suitable for finding the robot's place on the field. Use them to aim at the CELL. To know where the robot is, use odometry pods (dead wheels) or drive encoders with an IMU.

## Knowing where the robot is (localization)
- Drive encoders: free, but wheel slip makes them drift, mostly when strafing.
- Dead wheels (odometry pods): small free wheels with encoders. Two pods and an IMU, or three pods.
- goBILDA Pinpoint: a small computer that reads two pods and its own IMU and gives x, y and heading.
- SparkFun OTOS: an optical sensor that looks at the tiles.
- AprilTags: when tags are fixed to the field, a camera can work out the robot's place and correct drift. Not this season: the BIOBUZZ tags are on the HIVE CELLS and move when it tips, so the SDK 12.0 notes say they are not suitable for finding the robot's place on the field. Use them to aim at the CELL.
Common path-following libraries that teams use are Pedro Pathing and Road Runner: they use the position to drive the robot along a path.

## Why a loop is slow, and how to speed it up
Every hardware read or write takes a few milliseconds. Turn on bulk reads: set every `LynxModule` to `LynxModule.BulkCachingMode.AUTO` (or MANUAL and clear the cache once per loop), so all encoders on a hub are read together. Don't write the same power again and again. I2C sensors are the slowest, so read them only when needed. `sleep()` in a loop also stops everything else.

## Robot disconnects or restarts in a match
Common causes: a loose or worn XT30 power plug, a low battery, a damaged main power switch, static, a loose USB or RS-485 cable between hubs, or an OpMode that crashed or never ends. A low battery (below about 12 V at rest) drops further when motors pull hard, and the hub can restart. Read the robot's log files and the Driver Station message to find out which.

## Gear ratios, speed and torque
Output speed = motor speed / ratio. Output torque = motor torque x ratio, minus friction. A 2:1 reduction halves the speed and doubles the torque. Drive speed = RPM / 60 x wheel circumference. Example: 312 RPM on a 104 mm wheel is about 1.7 m/s before losses. A motor makes the most power at about half its free speed, and it overheats if held stalled.

## Where to find official answers
The Competition Manual is the final word on rules, and it changes with Team Updates on Thursdays. Official questions go to the FTC Q&A. If the rules sheet here and the current manual disagree, the manual is right. FTC Docs and the samples in the FtcRobotController project explain the software.

## Who founded FIRST and when?

FIRST was founded in 1989 by inventor Dean Kamen. Woodie Flowers, a professor at MIT, helped create its first robotics competition, which was held in 1992. FIRST stands for "For Inspiration and Recognition of Science and Technology". It runs FIRST LEGO League, FIRST Tech Challenge (FTC) and FIRST Robotics Competition (FRC).

# Complete FTC programs

Ask starts from these when it is asked for code. Every one is compiled against the FTC SDK (12.0): do that again after editing. The imports are added by `fixFtcCode`.

## Mecanum drive TeleOp with slow mode
```java
@TeleOp(name = "Mecanum TeleOp")
public class MecanumTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx leftFront = hardwareMap.get(DcMotorEx.class, "leftFront");
    DcMotorEx leftBack = hardwareMap.get(DcMotorEx.class, "leftBack");
    DcMotorEx rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");
    DcMotorEx rightBack = hardwareMap.get(DcMotorEx.class, "rightBack");
    leftFront.setDirection(DcMotorSimple.Direction.REVERSE);
    leftBack.setDirection(DcMotorSimple.Direction.REVERSE);
    waitForStart();
    while (opModeIsActive()) {
      double y = -gamepad1.left_stick_y; // up on the stick is negative
      double x = gamepad1.left_stick_x * 1.1; // helps strafing
      double turn = gamepad1.right_stick_x;
      double speed = gamepad1.right_bumper ? 0.4 : 1.0; // slow while held
      double max = Math.max(Math.abs(y) + Math.abs(x) + Math.abs(turn), 1);
      leftFront.setPower((y + x + turn) / max * speed);
      leftBack.setPower((y - x + turn) / max * speed);
      rightFront.setPower((y - x - turn) / max * speed);
      rightBack.setPower((y + x - turn) / max * speed);
    }
  }
}
```

## Field-centric mecanum drive TeleOp with the IMU and a heading reset button
```java
@TeleOp(name = "Field Centric TeleOp")
public class FieldCentricTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx leftFront = hardwareMap.get(DcMotorEx.class, "leftFront");
    DcMotorEx leftBack = hardwareMap.get(DcMotorEx.class, "leftBack");
    DcMotorEx rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");
    DcMotorEx rightBack = hardwareMap.get(DcMotorEx.class, "rightBack");
    leftFront.setDirection(DcMotorSimple.Direction.REVERSE);
    leftBack.setDirection(DcMotorSimple.Direction.REVERSE);
    IMU imu = hardwareMap.get(IMU.class, "imu");
    // How the Control Hub is mounted on the robot
    imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(
        RevHubOrientationOnRobot.LogoFacingDirection.UP,
        RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
    waitForStart();
    while (opModeIsActive()) {
      if (gamepad1.optionsWasPressed()) imu.resetYaw(); // forward is now where the robot faces
      double heading = imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.RADIANS);
      double stickY = -gamepad1.left_stick_y;
      double stickX = gamepad1.left_stick_x;
      double turn = gamepad1.right_stick_x;
      double x = (stickX * Math.cos(-heading) - stickY * Math.sin(-heading)) * 1.1;
      double y = stickX * Math.sin(-heading) + stickY * Math.cos(-heading);
      double speed = 1.0;
      double max = Math.max(Math.abs(y) + Math.abs(x) + Math.abs(turn), 1);
      leftFront.setPower((y + x + turn) / max * speed);
      leftBack.setPower((y - x + turn) / max * speed);
      rightFront.setPower((y - x - turn) / max * speed);
      rightBack.setPower((y + x - turn) / max * speed);
    }
  }
}
```

## Tank drive TeleOp (one stick for each side)
```java
@TeleOp(name = "Tank TeleOp")
public class TankTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx left = hardwareMap.get(DcMotorEx.class, "left");
    DcMotorEx right = hardwareMap.get(DcMotorEx.class, "right");
    left.setDirection(DcMotorSimple.Direction.REVERSE);
    waitForStart();
    while (opModeIsActive()) {
      left.setPower(-gamepad1.left_stick_y);
      right.setPower(-gamepad1.right_stick_y);
    }
  }
}
```

## Arcade drive TeleOp (one stick drives, one turns)
```java
@TeleOp(name = "Arcade TeleOp")
public class ArcadeTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx left = hardwareMap.get(DcMotorEx.class, "left");
    DcMotorEx right = hardwareMap.get(DcMotorEx.class, "right");
    left.setDirection(DcMotorSimple.Direction.REVERSE);
    waitForStart();
    while (opModeIsActive()) {
      double drive = -gamepad1.left_stick_y;
      double turn = gamepad1.right_stick_x;
      left.setPower(Range.clip(drive + turn, -1, 1));
      right.setPower(Range.clip(drive - turn, -1, 1));
    }
  }
}
```

## Claw or gripper servo toggle TeleOp: open and close with one button
```java
@TeleOp(name = "Claw TeleOp")
public class ClawTeleOp extends LinearOpMode {
  static final double OPEN = 0.6;
  static final double CLOSED = 0.2;

  @Override
  public void runOpMode() {
    Servo claw = hardwareMap.get(Servo.class, "claw");
    boolean open = false;
    claw.setPosition(CLOSED);
    waitForStart();
    while (opModeIsActive()) {
      if (gamepad1.aWasPressed()) { // once for each press
        open = !open;
        claw.setPosition(open ? OPEN : CLOSED);
      }
      telemetry.addData("Claw", open ? "open" : "closed");
      telemetry.update();
    }
  }
}
```

## Servo positions on buttons or the dpad (wrist, bucket, hood)
```java
@TeleOp(name = "Wrist TeleOp")
public class WristTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    Servo wrist = hardwareMap.get(Servo.class, "wrist");
    waitForStart();
    while (opModeIsActive()) {
      if (gamepad1.dpad_down) wrist.setPosition(0.2);
      if (gamepad1.dpad_left) wrist.setPosition(0.5);
      if (gamepad1.dpad_up) wrist.setPosition(0.8);
      telemetry.addData("Wrist", wrist.getPosition());
      telemetry.update();
    }
  }
}
```

## Intake motor TeleOp: run in or out while a button is held
```java
@TeleOp(name = "Intake TeleOp")
public class IntakeTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx intake = hardwareMap.get(DcMotorEx.class, "intake");
    waitForStart();
    while (opModeIsActive()) {
      if (gamepad1.left_bumper) {
        intake.setPower(1); // in, while held
      } else if (gamepad1.right_bumper) {
        intake.setPower(-1); // out, while held
      } else {
        intake.setPower(0);
      }
    }
  }
}
```

## Lift, slide or arm motor to set heights in encoder ticks (RUN_TO_POSITION) with buttons
```java
@TeleOp(name = "Lift TeleOp")
public class LiftTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx lift = hardwareMap.get(DcMotorEx.class, "lift");
    lift.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER); // start at the bottom
    lift.setTargetPosition(0); // the target comes before RUN_TO_POSITION
    lift.setMode(DcMotor.RunMode.RUN_TO_POSITION);
    lift.setPower(0.8); // the most it may use: it holds the height by itself
    waitForStart();
    while (opModeIsActive()) {
      if (gamepad2.y) lift.setTargetPosition(1200);
      if (gamepad2.a) lift.setTargetPosition(0);
      telemetry.addData("Lift", "%d of %d", lift.getCurrentPosition(), lift.getTargetPosition());
      telemetry.update();
    }
  }
}
```

## Limit switch: a touch sensor stops the lift motor and zeroes its encoder
```java
@TeleOp(name = "Lift Limit TeleOp")
public class LiftLimitTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx lift = hardwareMap.get(DcMotorEx.class, "lift");
    TouchSensor bottom = hardwareMap.get(TouchSensor.class, "bottom");
    waitForStart();
    while (opModeIsActive()) {
      double power = -gamepad2.left_stick_y;
      if (bottom.isPressed() && power < 0) power = 0; // may still go up
      lift.setPower(power);
      if (bottom.isPressed() && lift.getCurrentPosition() != 0) {
        lift.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
        lift.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER);
      }
      telemetry.addData("At the bottom", bottom.isPressed());
      telemetry.update();
    }
  }
}
```

## Autonomous that drives forward by time, waits and stops
```java
@Autonomous(name = "Timed Auto")
public class TimedAuto extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx left = hardwareMap.get(DcMotorEx.class, "left");
    DcMotorEx right = hardwareMap.get(DcMotorEx.class, "right");
    left.setDirection(DcMotorSimple.Direction.REVERSE);
    waitForStart();
    left.setPower(0.5);
    right.setPower(0.5);
    sleep(2000); // milliseconds
    left.setPower(0);
    right.setPower(0);
    sleep(500);
  }
}
```

## Mecanum autonomous by time: forward, strafe right or left, turn
```java
@Autonomous(name = "Mecanum Timed Auto")
public class MecanumTimedAuto extends LinearOpMode {
  DcMotorEx leftFront, leftBack, rightFront, rightBack;

  @Override
  public void runOpMode() {
    leftFront = hardwareMap.get(DcMotorEx.class, "leftFront");
    leftBack = hardwareMap.get(DcMotorEx.class, "leftBack");
    rightFront = hardwareMap.get(DcMotorEx.class, "rightFront");
    rightBack = hardwareMap.get(DcMotorEx.class, "rightBack");
    leftFront.setDirection(DcMotorSimple.Direction.REVERSE);
    leftBack.setDirection(DcMotorSimple.Direction.REVERSE);
    waitForStart();
    drive(0.5, 0, 0, 1000); // forward for 1 second
    drive(0, 0.5, 0, 1500); // strafe right (minus: left)
    drive(0, 0, 0.4, 600); // turn right (minus: left)
  }

  void drive(double y, double x, double turn, long milliseconds) {
    if (!opModeIsActive()) return;
    leftFront.setPower(y + x + turn);
    leftBack.setPower(y - x + turn);
    rightFront.setPower(y - x - turn);
    rightBack.setPower(y + x - turn);
    sleep(milliseconds);
    leftFront.setPower(0);
    leftBack.setPower(0);
    rightFront.setPower(0);
    rightBack.setPower(0);
  }
}
```

## Autonomous that drives a distance in inches with encoders
```java
@Autonomous(name = "Encoder Auto")
public class EncoderAuto extends LinearOpMode {
  static final double TICKS_PER_TURN = 537.7; // goBILDA 312 RPM
  static final double WHEEL_INCHES = 4;
  static final double TICKS_PER_INCH = TICKS_PER_TURN / (Math.PI * WHEEL_INCHES);
  DcMotorEx left, right;

  @Override
  public void runOpMode() {
    left = hardwareMap.get(DcMotorEx.class, "left");
    right = hardwareMap.get(DcMotorEx.class, "right");
    left.setDirection(DcMotorSimple.Direction.REVERSE);
    waitForStart();
    driveInches(24);
    driveInches(-10); // backwards
  }

  void driveInches(double inches) {
    int ticks = (int) (inches * TICKS_PER_INCH);
    left.setTargetPosition(left.getCurrentPosition() + ticks);
    right.setTargetPosition(right.getCurrentPosition() + ticks);
    left.setMode(DcMotor.RunMode.RUN_TO_POSITION);
    right.setMode(DcMotor.RunMode.RUN_TO_POSITION);
    left.setPower(0.5);
    right.setPower(0.5);
    while (opModeIsActive() && left.isBusy() && right.isBusy()) idle();
    left.setPower(0);
    right.setPower(0);
  }
}
```

## Autonomous that turns to an angle (90 degrees) with the IMU
```java
@Autonomous(name = "Turn Auto")
public class TurnAuto extends LinearOpMode {
  DcMotorEx left, right;
  IMU imu;

  @Override
  public void runOpMode() {
    left = hardwareMap.get(DcMotorEx.class, "left");
    right = hardwareMap.get(DcMotorEx.class, "right");
    left.setDirection(DcMotorSimple.Direction.REVERSE);
    imu = hardwareMap.get(IMU.class, "imu");
    imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(
        RevHubOrientationOnRobot.LogoFacingDirection.UP,
        RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
    imu.resetYaw();
    waitForStart();
    turnTo(90); // left; -90 is right
  }

  void turnTo(double degrees) {
    double error;
    do {
      double heading = imu.getRobotYawPitchRollAngles().getYaw(AngleUnit.DEGREES);
      error = AngleUnit.normalizeDegrees(degrees - heading);
      double power = Range.clip(error * 0.015, -0.5, 0.5);
      if (Math.abs(power) < 0.1) power = Math.copySign(0.1, power); // enough to move
      left.setPower(-power);
      right.setPower(power);
    } while (opModeIsActive() && Math.abs(error) > 1.5);
    left.setPower(0);
    right.setPower(0);
  }
}
```

## Autonomous that drives until a distance sensor is close to a wall
```java
@Autonomous(name = "Distance Auto")
public class DistanceAuto extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx left = hardwareMap.get(DcMotorEx.class, "left");
    DcMotorEx right = hardwareMap.get(DcMotorEx.class, "right");
    left.setDirection(DcMotorSimple.Direction.REVERSE);
    DistanceSensor front = hardwareMap.get(DistanceSensor.class, "front");
    waitForStart();
    while (opModeIsActive() && front.getDistance(DistanceUnit.INCH) > 10) {
      left.setPower(0.3);
      right.setPower(0.3);
      telemetry.addData("Distance", "%.1f in", front.getDistance(DistanceUnit.INCH));
      telemetry.update();
    }
    left.setPower(0);
    right.setPower(0);
  }
}
```

## Autonomous with a state machine (enum): drive, lower the arm, park
```java
@Autonomous(name = "State Machine Auto")
public class StateMachineAuto extends LinearOpMode {
  enum State { DRIVE, LOWER_ARM, PARK, DONE }

  @Override
  public void runOpMode() {
    DcMotorEx left = hardwareMap.get(DcMotorEx.class, "left");
    DcMotorEx right = hardwareMap.get(DcMotorEx.class, "right");
    left.setDirection(DcMotorSimple.Direction.REVERSE);
    DcMotorEx arm = hardwareMap.get(DcMotorEx.class, "arm");
    arm.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
    arm.setTargetPosition(0);
    arm.setMode(DcMotor.RunMode.RUN_TO_POSITION);
    arm.setPower(0.5);
    State state = State.DRIVE;
    ElapsedTime timer = new ElapsedTime(); // time in this state
    waitForStart();
    timer.reset();
    while (opModeIsActive() && state != State.DONE) {
      double drive = 0;
      switch (state) {
        case DRIVE:
          drive = 0.5;
          if (timer.seconds() > 1.5) { state = State.LOWER_ARM; timer.reset(); }
          break;
        case LOWER_ARM:
          arm.setTargetPosition(-400);
          if (timer.seconds() > 0.2 && !arm.isBusy()) { state = State.PARK; timer.reset(); }
          break;
        case PARK:
          drive = -0.5;
          if (timer.seconds() > 1.0) state = State.DONE;
          break;
      }
      left.setPower(drive);
      right.setPower(drive);
    }
  }
}
```

## Flywheel shooter TeleOp at a set velocity in ticks per second
```java
@TeleOp(name = "Flywheel TeleOp")
public class FlywheelTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx flywheel = hardwareMap.get(DcMotorEx.class, "flywheel");
    flywheel.setMode(DcMotor.RunMode.RUN_USING_ENCODER); // setVelocity needs it
    waitForStart();
    while (opModeIsActive()) {
      double target = gamepad1.right_trigger > 0.5 ? 2000 : 0; // while held
      flywheel.setVelocity(target);
      boolean ready = target > 0 && Math.abs(flywheel.getVelocity() - target) < 50;
      telemetry.addData("Velocity", "%.0f of %.0f", flywheel.getVelocity(), target);
      telemetry.addData("Ready", ready);
      telemetry.update();
    }
  }
}
```

## PID controller TeleOp that holds an arm at a target position
```java
@TeleOp(name = "Arm PID TeleOp")
public class ArmPidTeleOp extends LinearOpMode {
  static final double KP = 0.005, KI = 0, KD = 0.0002;

  @Override
  public void runOpMode() {
    DcMotorEx arm = hardwareMap.get(DcMotorEx.class, "arm");
    arm.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER);
    arm.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER); // the encoder is still read
    double target = 0, sum = 0, lastError = 0;
    ElapsedTime timer = new ElapsedTime();
    waitForStart();
    timer.reset();
    while (opModeIsActive()) {
      if (gamepad1.y) target = 500;
      if (gamepad1.a) target = 0;
      double dt = Math.max(timer.seconds(), 0.001);
      timer.reset();
      double error = target - arm.getCurrentPosition();
      sum = Range.clip(sum + error * dt, -1000, 1000); // limits windup
      double power = KP * error + KI * sum + KD * (error - lastError) / dt;
      lastError = error;
      arm.setPower(Range.clip(power, -1, 1));
      telemetry.addData("Error", error);
      telemetry.update();
    }
  }
}
```

## Launcher or kicker servo that moves for a short time without stopping the drive (timer, no sleep)
```java
@TeleOp(name = "Kicker TeleOp")
public class KickerTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    DcMotorEx left = hardwareMap.get(DcMotorEx.class, "left");
    DcMotorEx right = hardwareMap.get(DcMotorEx.class, "right");
    left.setDirection(DcMotorSimple.Direction.REVERSE);
    Servo kicker = hardwareMap.get(Servo.class, "kicker");
    ElapsedTime kickTime = new ElapsedTime();
    boolean kicking = false;
    waitForStart();
    while (opModeIsActive()) {
      double drive = -gamepad1.left_stick_y;
      double turn = gamepad1.right_stick_x;
      left.setPower(Range.clip(drive + turn, -1, 1));
      right.setPower(Range.clip(drive - turn, -1, 1));
      if (gamepad1.xWasPressed() && !kicking) {
        kicking = true;
        kickTime.reset();
      }
      if (kickTime.seconds() > 0.3) kicking = false;
      kicker.setPosition(kicking ? 0.8 : 0.2);
    }
  }
}
```

## Color sensor values in telemetry
```java
@TeleOp(name = "Color TeleOp")
public class ColorTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    ColorSensor color = hardwareMap.get(ColorSensor.class, "color");
    waitForStart();
    while (opModeIsActive()) {
      telemetry.addData("Red", color.red());
      telemetry.addData("Green", color.green());
      telemetry.addData("Blue", color.blue());
      telemetry.addData("Looks", color.red() > color.blue() ? "red" : "blue");
      telemetry.update();
    }
  }
}
```

## Webcam AprilTag detection: tag ID, distance and bearing in telemetry
```java
@TeleOp(name = "AprilTag TeleOp")
public class AprilTagTeleOp extends LinearOpMode {
  @Override
  public void runOpMode() {
    AprilTagProcessor aprilTag = AprilTagProcessor.easyCreateWithDefaults();
    VisionPortal portal = VisionPortal.easyCreateWithDefaults(
        hardwareMap.get(WebcamName.class, "Webcam 1"), aprilTag);
    waitForStart();
    while (opModeIsActive()) {
      for (AprilTagDetection detection : aprilTag.getDetections()) {
        if (detection instanceof AprilTagClusterDetection) { // this season's groups of tags
          telemetry.addData("Cluster", ((AprilTagClusterDetection) detection).metadata.name);
        } else {
          telemetry.addData("Tag", ((AprilTagSingleDetection) detection).id);
        }
        if (detection.ftcPose != null) {
          telemetry.addData("Distance", "%.1f in", detection.ftcPose.range);
          telemetry.addData("Bearing", "%.1f deg", detection.ftcPose.bearing);
        }
      }
      telemetry.update();
    }
    portal.close();
  }
}
```

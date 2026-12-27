package org.firstinspires.ftc.teamcode.simtest;

import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DcMotorSimple;
import com.qualcomm.robotcore.hardware.Servo;

@TeleOp(name = "Sim Test", group = "Test")
public class SimTestTeleOp extends LinearOpMode {
    @Override
    public void runOpMode() {
        // 1. Get the hardware. Names must match the Hardware page in Drive Sim
        DcMotorEx fl = hardwareMap.get(DcMotorEx.class, "FL");
        DcMotorEx fr = hardwareMap.get(DcMotorEx.class, "FR");
        DcMotorEx bl = hardwareMap.get(DcMotorEx.class, "BL");
        DcMotorEx br = hardwareMap.get(DcMotorEx.class, "BR");
        DcMotorEx leftIntake = hardwareMap.get(DcMotorEx.class, "leftIntakeMotor");
        DcMotorEx rightIntake = hardwareMap.get(DcMotorEx.class, "rightIntakeMotor");
        DcMotorEx launch = hardwareMap.get(DcMotorEx.class, "launchMotor");
        DcMotorEx launch2 = hardwareMap.get(DcMotorEx.class, "launchMotor2");
        Servo stopper = hardwareMap.get(Servo.class, "stopperServo");
        Servo rightHood = hardwareMap.get(Servo.class, "rightHoodServo");
        Servo leftHood = hardwareMap.get(Servo.class, "leftHoodServo");

        // 2. Set directions and modes, as on the real robot
        fl.setDirection(DcMotorSimple.Direction.REVERSE);
        bl.setDirection(DcMotorSimple.Direction.REVERSE);
        leftIntake.setDirection(DcMotorSimple.Direction.REVERSE);
        launch2.setDirection(DcMotorSimple.Direction.REVERSE);
        for (DcMotorEx m : new DcMotorEx[]{fl, fr, bl, br}) {
            m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
        }

        telemetry.addLine("Ready");
        telemetry.update();
        waitForStart();

        // 3. The loop: read the gamepad, set the motors
        while (opModeIsActive()) {
            double forward = -gamepad1.left_stick_y; // Up on the stick is negative
            double right = gamepad1.left_stick_x;
            double turn = gamepad1.right_stick_x;
            double max = Math.max(1, Math.abs(forward) + Math.abs(right) + Math.abs(turn));
            fl.setPower((forward + right + turn) / max);
            bl.setPower((forward - right + turn) / max);
            fr.setPower((forward - right - turn) / max);
            br.setPower((forward + right - turn) / max);

            // Hold A: spin the flywheel. Right bumper: open the stopper and feed. Left trigger: intake
            double target = gamepad1.a ? 1975 : 0;
            // The flywheel's encoder is plugged into leftIntakeMotor's port on our robot
            double speed = Math.abs(leftIntake.getVelocity());
            double power = target == 0 ? 0 : Math.max(0, Math.min(1, target / 2800 + 0.003 * (target - speed)));
            launch.setPower(power);
            launch2.setPower(power);
            boolean feed = gamepad1.right_bumper;
            stopper.setPosition(feed ? 0.52 : 0.70);
            double intake = feed ? 0.8 : gamepad1.left_trigger;
            leftIntake.setPower(intake);
            rightIntake.setPower(intake);
            rightHood.setPosition(0.452);
            leftHood.setPosition(1 - 0.452);

            telemetry.addData("Flywheel", "%.0f / %.0f", speed, target);
            telemetry.addData("FL encoder", fl.getCurrentPosition());
            telemetry.update();
        }
    }
}

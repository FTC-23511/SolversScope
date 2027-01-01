// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import java.nio.*;
import org.firstinspires.ftc.robotcore.external.navigation.Quaternion;
import org.json.*;

/** The I2C devices the Drive Sim knows, by their registers. */
final class Chips {
    private Chips() {}

    /** The chip for a robot configuration's device type, or null when it isn't simulated. */
    static I2cChip create(String xmlTag, String name, JSONObject options) {
        switch (xmlTag) {
            case "goBILDAPinpoint": return new Pinpoint(name);
            case "OctoQuadFTC": return new OctoQuad(name);
            case "SparkFunOTOS": return new Otos(name);
            case "RevColorSensorV3": return new ColorV3(name);
            case "REV_VL53L0X_RANGE_SENSOR": return new Distance2m(name);
            case "LynxEmbeddedIMU": case "AdafruitBNO055IMU": case "ControlHubImuBHI260AP": case "RevExternalImu":
                return new Bno055(name, options.optJSONObject("imuMount"));
            default: return null;
        }
    }

    static int address(I2cChip chip) {
        if (chip instanceof Pinpoint) return 0x31;
        if (chip instanceof OctoQuad) return 0x30;
        if (chip instanceof Otos) return 0x17;
        if (chip instanceof ColorV3) return 0x52;
        if (chip instanceof Distance2m) return 0x29;
        return 0x28;
    }

    static double value(String device, int index) {
        JSONArray a = Sensors.now().devices.optJSONArray(device);
        return a == null ? 0 : a.optDouble(index, 0);
    }

    /** Plain memory with a few live registers. */
    abstract static class Memory extends I2cChip {
        final byte[] mem = new byte[256];
        void refresh(int register, int count) {}
        void wrote(int register, byte[] data) {}
        @Override byte[] read(int register, int count) {
            refresh(register, count);
            byte[] out = new byte[count];
            for (int i = 0; i < count; i++) out[i] = mem[(register + i) & 0xFF];
            return out;
        }
        @Override void write(int register, byte[] data) {
            for (int i = 0; i < data.length; i++) mem[(register + i) & 0xFF] = data[i];
            wrote(register, data);
        }
        void put16(int register, double v) {
            int i = (int) Math.max(-32768, Math.min(32767, Math.round(v)));
            mem[register] = (byte) i;
            mem[register + 1] = (byte) (i >> 8);
        }
        void putU16(int register, int v) {
            mem[register] = (byte) v;
            mem[register + 1] = (byte) (v >> 8);
        }
    }

    /**
     * The hub's IMU, as a BNO055. The Control Hub's newer BHI260AP is answered by this too (both are used through the
     * SDK's IMU interface, so robot code sees no difference). Device data: yaw, pitch, roll (rad), yaw/pitch/roll rate (rad/s).
     */
    static final class Bno055 extends Memory {
        final String name;
        final RevHubOrientationOnRobot mount;
        Bno055(String name, JSONObject mounts) {
            this.name = name;
            JSONObject m = mounts == null ? null : mounts.optJSONObject(name);
            RevHubOrientationOnRobot.LogoFacingDirection logo = RevHubOrientationOnRobot.LogoFacingDirection.UP;
            RevHubOrientationOnRobot.UsbFacingDirection usb = RevHubOrientationOnRobot.UsbFacingDirection.FORWARD;
            if (m != null) {
                logo = RevHubOrientationOnRobot.LogoFacingDirection.valueOf(m.optString("logo", "UP"));
                usb = RevHubOrientationOnRobot.UsbFacingDirection.valueOf(m.optString("usb", "FORWARD"));
            }
            RevHubOrientationOnRobot q;
            try {
                q = new RevHubOrientationOnRobot(logo, usb);
            } catch (IllegalArgumentException e) {
                Link.log(6, "Drive Sim", "The IMU's mounting (" + logo + ", " + usb + ") isn't possible; using logo UP, USB FORWARD.");
                q = new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD);
            }
            mount = q;
            reset();
        }
        private void reset() {
            mem[0x00] = (byte) 0xA0;
            mem[0x01] = (byte) 0xFB;
            mem[0x02] = 0x32;
            mem[0x03] = 0x0F;
            mem[0x34] = 30; // Temperature
            mem[0x35] = (byte) 0xFF; // Calibrated
            mem[0x36] = 0x0F; // Self test passed
            mem[0x39] = 0; // Idle
            mem[0x3D] = 0; // Config mode
        }
        @Override void wrote(int register, byte[] data) {
            if (register == 0x3F && (data[0] & 0x20) != 0) reset();
            if (register == 0x3D) mem[0x39] = (byte) ((data[0] & 0xF) == 0 ? 0 : (data[0] & 0xF) >= 8 ? 5 : 6);
            if (register == 0x07) mem[0x07] = 0; // The second page isn't kept apart
            mem[0x00] = (byte) 0xA0;
        }
        @Override void refresh(int register, int count) {
            if (register + count <= 0x08 || register >= 0x34) return;
            double yaw = value(name, 0), pitch = value(name, 1), roll = value(name, 2);
            // Robot frame: X right, Y forward, Z up. Pitch turns about X, roll about Y
            Quaternion q = about(0, 0, 1, yaw).multiply(about(1, 0, 0, pitch), 0).multiply(about(0, 1, 0, roll), 0);
            // The SDK turns the chip's reading into the robot's with the mounting the code declares; this is that math
            // backwards with the mounting the robot really has, so a wrong declaration reads wrong, as on the robot
            Quaternion seen = mount.imuCoordinateSystemOrientationFromPerspectiveOfRobot();
            q = seen.inverse().multiply(q, 0).multiply(mount.imuRotationOffset().inverse(), 0).multiply(seen, 0).normalized();
            put16(0x20, q.w * 16384);
            put16(0x22, q.x * 16384);
            put16(0x24, q.y * 16384);
            put16(0x26, q.z * 16384);
            org.firstinspires.ftc.robotcore.external.matrices.VectorF rate = mount.angularVelocityTransform().inverse().applyToVector(
                    new org.firstinspires.ftc.robotcore.external.matrices.VectorF((float) value(name, 4), (float) value(name, 5), (float) value(name, 3)));
            double unit = (mem[0x3B] & 2) != 0 ? 900 : 16 * 180 / Math.PI;
            put16(0x14, rate.get(0) * unit);
            put16(0x16, rate.get(1) * unit);
            put16(0x18, rate.get(2) * unit);
            double angle = (mem[0x3B] & 4) != 0 ? 900 : 16 * 180 / Math.PI;
            double w = q.w, x = q.x, y = q.y, z = q.z;
            double heading = -Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)); // BNO055: clockwise is positive
            if (heading < 0) heading += 2 * Math.PI;
            put16(0x1A, heading * angle);
            put16(0x1C, Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x)))) * angle);
            put16(0x1E, Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * angle);
            Quaternion g = q.conjugate().multiply(new Quaternion(0, 0, 0, 9.81f, 0), 0).multiply(q, 0);
            for (int r : new int[] {0x08, 0x2E}) {
                put16(r, g.x * 100);
                put16(r + 2, g.y * 100);
                put16(r + 4, g.z * 100);
            }
        }
        private static Quaternion about(double x, double y, double z, double angle) {
            double s = Math.sin(angle / 2);
            return new Quaternion((float) Math.cos(angle / 2), (float) (x * s), (float) (y * s), (float) (z * s), 0);
        }
    }

    /** REV Color Sensor V3 (APDS-9151). Data: proximity count, green, blue, red raw counts. */
    static final class ColorV3 extends Memory {
        final String name;
        ColorV3(String name) {
            this.name = name;
            mem[6] = (byte) 0xC2;
        }
        @Override void refresh(int register, int count) {
            mem[6] = (byte) 0xC2;
            mem[7] = 0x09; // New proximity and light data
            putU16(0x08, (int) Math.min(2047, value(name, 0)));
            for (int i = 0; i < 3; i++) putU16(0x0D + 3 * i, (int) Math.min(65535, value(name, 1 + i)));
        }
    }

    /** REV 2m Distance Sensor (VL53L0X). Data: mm. */
    static final class Distance2m extends Memory {
        final String name;
        Distance2m(String name) {
            this.name = name;
            live();
        }
        private void live() {
            mem[0xC0] = (byte) 0xEE;
            mem[0xC1] = (byte) 0xAA;
            mem[0xC2] = 0x10;
            mem[0x83] = 1; // SPAD info ready
            mem[0x92] = 0x05;
            mem[0x13] = 0x07; // A measurement is ready
            mem[0x00] = (byte) (mem[0x00] & ~1); // Start bit clears itself
        }
        @Override void refresh(int register, int count) {
            live();
            int mm = (int) Math.round(value(name, 0));
            if (mm > 2000) mm = 8190; // What the sensor answers when nothing is close enough to see
            mem[0x1E] = (byte) (mm >> 8);
            mem[0x1F] = (byte) mm;
        }
    }

    /** Works out a pose from two dead wheels and a gyro, as the odometry computers do. mm and radians. */
    static final class DeadReckoner {
        double x, y, h, vx, vy, vh;
        double headingOffset;
        private double lastX, lastY, lastGyro;
        private long last = 0;
        private boolean first = true;

        /** podX/podY: mm rolled by each wheel. xOffset: the forward wheel's sideways spot (left +); yOffset: the strafe wheel's forward spot. */
        void step(double podX, double podY, double gyro, double xOffset, double yOffset, long nanos) {
            if (first) {
                first = false;
                headingOffset = h - gyro;
            } else {
                double dh = gyro - lastGyro;
                double dx = podX - lastX + xOffset * dh;
                double dy = podY - lastY - yOffset * dh;
                double s = Math.abs(dh) < 1e-9 ? 1 : Math.sin(dh / 2) / (dh / 2);
                double mid = h + dh / 2;
                double fx = s * (dx * Math.cos(mid) - dy * Math.sin(mid));
                double fy = s * (dx * Math.sin(mid) + dy * Math.cos(mid));
                x += fx;
                y += fy;
                h = gyro + headingOffset;
                double dt = (nanos - last) / 1e9;
                if (dt > 1e-4) {
                    double k = Math.min(1, dt / 0.02);
                    vx += (fx / dt - vx) * k;
                    vy += (fy / dt - vy) * k;
                    vh += (dh / dt - vh) * k;
                }
            }
            lastX = podX;
            lastY = podY;
            lastGyro = gyro;
            last = nanos;
        }
        void set(double x, double y, double h) {
            this.x = x;
            this.y = y;
            headingOffset += h - this.h;
            this.h = h;
        }
    }

    /** goBILDA Pinpoint, firmware V3. Data: X pod counts, Y pod counts, gyro heading (rad). */
    static final class Pinpoint extends I2cChip {
        final String name;
        final DeadReckoner odo = new DeadReckoner();
        final float[] f = new float[32];
        int[] scope = {3, 5, 6, 7, 8, 9, 10, 11, 12, 13};
        int signX = 1, signY = 1;
        double zeroX = 0, zeroY = 0;
        long calibratedAt = System.nanoTime() + 300_000_000L;
        Pinpoint(String name) {
            this.name = name;
            f[14] = 13.26291192f; // Ticks per mm, though goBILDA's driver calls the register MM_PER_TICK
            f[17] = 1;
            Sensors.onFrame(this::step);
        }
        private synchronized void step(Sensors.Frame frame) {
            double mm = 1 / f[14];
            odo.step(signX * value(name, 0) * mm, signY * value(name, 1) * mm, value(name, 2) * f[17], f[15], f[16], frame.nanos);
        }
        private int intOf(int register) {
            switch (register) {
                case 1: return 1;
                case 2: return 3;
                case 3: return System.nanoTime() < calibratedAt ? 2 : 1;
                case 5: return 650; // us per loop
                case 6: return (int) Math.round(signX * (value(name, 0) - zeroX));
                case 7: return (int) Math.round(signY * (value(name, 1) - zeroY));
                default: return 0;
            }
        }
        private int raw(int register) {
            switch (register) {
                case 1: case 2: case 3: case 5: case 6: case 7: return intOf(register);
                case 8: return Float.floatToIntBits((float) odo.x);
                case 9: return Float.floatToIntBits((float) odo.y);
                case 10: return Float.floatToIntBits((float) odo.h);
                case 11: return Float.floatToIntBits((float) odo.vx);
                case 12: return Float.floatToIntBits((float) odo.vy);
                case 13: return Float.floatToIntBits((float) odo.vh);
                case 19: return Float.floatToIntBits((float) Math.cos(odo.h / 2));
                case 22: return Float.floatToIntBits((float) Math.sin(odo.h / 2));
                default: return register < f.length ? Float.floatToIntBits(f[register]) : 0;
            }
        }
        @Override byte[] read(int register, int count) {
            ByteBuffer b = ByteBuffer.allocate(Math.max(count, 101) + 4).order(ByteOrder.LITTLE_ENDIAN);
            if (register == 18) for (int r : scope) b.putInt(raw(r));
            else b.putInt(raw(register));
            byte crc = (byte) 0x90;
            for (int i = 0; i < b.position(); i++) {
                crc ^= b.get(i);
                for (int k = 0; k < 8; k++) crc = (byte) ((crc & 0x80) != 0 ? (crc << 1) ^ 0x31 : crc << 1);
            }
            b.put(crc);
            return java.util.Arrays.copyOf(b.array(), count);
        }
        @Override void write(int register, byte[] data) {
            if (register == 25) {
                scope = new int[data.length];
                int n = 0;
                for (byte v : data) if (v > 0) scope[n++] = v;
                scope = java.util.Arrays.copyOf(scope, n);
                return;
            }
            if (data.length < 4) return;
            ByteBuffer b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
            if (register == 4) {
                int v = b.getInt();
                if ((v & 2) != 0) {
                    odo.set(0, 0, 0);
                    zeroX = value(name, 0);
                    zeroY = value(name, 1);
                }
                if ((v & 3) != 0) calibratedAt = System.nanoTime() + 250_000_000L;
                if ((v & 4) != 0) signY = -1;
                if ((v & 8) != 0) signY = 1;
                if ((v & 16) != 0) signX = -1;
                if ((v & 32) != 0) signX = 1;
                return;
            }
            float v = b.getFloat();
            if (register == 8) odo.set(v, odo.y, odo.h);
            else if (register == 9) odo.set(odo.x, v, odo.h);
            else if (register == 10) odo.set(odo.x, odo.y, v);
            else if (register < f.length) {
                f[register] = v;
                // New scales count from here on: they don't move the robot
                if (register == 14 || register == 17) odo.first = true;
            }
        }
    }

    /** SparkFun OTOS. Data: x, y (m, in the sensor's start frame), heading (rad), vx, vy (m/s), rate (rad/s). */
    static final class Otos extends Memory {
        final String name;
        double ox, oy, oh; // Where the sensor's start point is in the frame the code set
        Otos(String name) {
            this.name = name;
            mem[0x00] = 0x5F;
            mem[0x01] = 0x10;
            mem[0x02] = 0x10;
        }
        @Override void wrote(int register, byte[] data) {
            mem[0x00] = 0x5F;
            if (register == 0x06) mem[0x06] = 0; // Calibration finishes at once
            if (register == 0x0F) mem[0x0F] = 0x04; // Self test passed
            if (register == 0x07) { ox = -value(name, 0); oy = -value(name, 1); oh = -value(name, 2); }
            if (register == 0x20 && data.length >= 6) {
                ByteBuffer b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
                double x = b.getShort() * 10 / 32768.0, y = b.getShort() * 10 / 32768.0, h = b.getShort() * Math.PI / 32768;
                oh = h - value(name, 2);
                double c = Math.cos(oh), s = Math.sin(oh);
                ox = x - (value(name, 0) * c - value(name, 1) * s);
                oy = y - (value(name, 0) * s + value(name, 1) * c);
            }
        }
        @Override void refresh(int register, int count) {
            if (register >= 0x32 || register + count <= 0x20) return;
            double c = Math.cos(oh), s = Math.sin(oh);
            double x = value(name, 0), y = value(name, 1), vx = value(name, 3), vy = value(name, 4);
            put16(0x20, (ox + x * c - y * s) * 3276.8);
            put16(0x22, (oy + x * s + y * c) * 3276.8);
            put16(0x24, Math.IEEEremainder(oh + value(name, 2), 2 * Math.PI) * 32768 / Math.PI);
            put16(0x26, (vx * c - vy * s) * 6553.6);
            put16(0x28, (vx * s + vy * c) * 6553.6);
            put16(0x2A, value(name, 5) * 180 / Math.PI * 32768 / 2000);
        }
    }

    /** OctoQuad FTC Edition MK2, firmware 3.1. Data: 8 channel counts, 8 counts/s, gyro heading (rad). */
    static final class OctoQuad extends Memory {
        final String name;
        final DeadReckoner odo = new DeadReckoner();
        final double[] zero = new double[8];
        final byte[][] params = new byte[256][];
        final int[] interval = {50, 50, 50, 50, 50, 50, 50, 50};
        int directions = 0, portX = 0, portY = 1;
        float ticksX = 1, ticksY = 1, offsetX = 0, offsetY = 0, scalar = 1;
        long boot = System.nanoTime(), runningAt = System.nanoTime();
        OctoQuad(String name) {
            this.name = name;
            identity();
            Sensors.onFrame(this::step);
        }
        private void identity() {
            mem[0] = 0x51;
            mem[1] = 3;
            mem[2] = 1;
            mem[3] = 0;
            mem[0x0C] = 5; // Yaw axis: Z
        }
        private double count(int port) {
            double sign = (directions >> port & 1) != 0 ? -1 : 1;
            return sign * (value(name, port) - zero[port]);
        }
        private synchronized void step(Sensors.Frame frame) {
            double signX = (directions >> portX & 1) != 0 ? -1 : 1, signY = (directions >> portY & 1) != 0 ? -1 : 1;
            if (System.nanoTime() < runningAt) return;
            odo.step(signX * value(name, portX) / ticksX, signY * value(name, portY) / ticksY, value(name, 16) * scalar,
                    -offsetY, -offsetX, frame.nanos);
        }
        @Override void refresh(int register, int count) {
            if (register + count <= 0x0C) return;
            boolean running = System.nanoTime() >= runningAt;
            mem[0x0D] = (byte) (running ? 4 : 3); // RUNNING / CALIBRATING_IMU
            put16(0x0E, odo.vx);
            put16(0x10, odo.vy);
            put16(0x12, odo.vh * 600);
            put16(0x14, odo.x);
            put16(0x16, odo.y);
            put16(0x18, Math.IEEEremainder(odo.h, 2 * Math.PI) * 5000);
            putU16(0x1A, crc(0x0D, 13));
            for (int i = 0; i < 8; i++) {
                int v = (int) Math.round(count(i));
                for (int k = 0; k < 4; k++) mem[0x1C + 4 * i + k] = (byte) (v >> (8 * k));
                double sign = (directions >> i & 1) != 0 ? -1 : 1;
                put16(0x3C + 2 * i, sign * value(name, 8 + i) * interval[i] / 1000);
            }
            putU16(0x4C, crc(0x1C, 48));
        }
        private int crc(int from, int length) {
            int crc = 0xFFFF;
            for (int i = 0; i < length; i++) {
                crc ^= (mem[from + i] & 0xFF) << 8;
                for (int k = 0; k < 8; k++) crc = (crc & 0x8000) != 0 ? (crc << 1) ^ 0x1DCF : crc << 1;
                crc &= 0xFFFF;
            }
            return crc ^ 0xFFFF;
        }
        private void result(byte[] data) {
            for (int i = 0; i < 7; i++) mem[5 + i] = i < data.length ? data[i] : 0;
        }
        @Override void wrote(int register, byte[] data) {
            identity();
            ByteBuffer b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
            if (register == 0x14 && data.length >= 6) odo.set(b.getShort(), b.getShort(), b.getShort() / 5000.0);
            else if (register == 0x18) odo.set(odo.x, odo.y, b.getShort() / 5000.0);
            if (register != 4) return;
            int command = b.get();
            if (command == 20) {
                for (int i = 0; i < 8; i++) zero[i] = value(name, i);
                directions = 0;
                calibrate();
            } else if (command == 21) {
                int mask = b.hasRemaining() ? b.get() & 0xFF : 0xFF;
                for (int i = 0; i < 8; i++) if ((mask >> i & 1) != 0) zero[i] = value(name, i);
            } else if (command == 40) {
                calibrate();
            } else if (command == 1) {
                int p = b.get() & 0xFF;
                byte[] rest = new byte[b.remaining()];
                b.duplicate().get(rest);
                params[p] = rest;
                if (p == 0) directions = b.get() & 0xFF;
                else if (p == 3) interval[b.get()] = b.get() & 0xFF;
                else if (p == 50) ticksX = b.getFloat();
                else if (p == 51) ticksY = b.getFloat();
                else if (p == 52) offsetX = b.getFloat();
                else if (p == 53) offsetY = b.getFloat();
                else if (p == 54) scalar = b.getFloat();
                else if (p == 55) portX = b.get();
                else if (p == 56) portY = b.get();
            } else if (command == 2) {
                int p = b.get() & 0xFF;
                if (p == 200) {
                    int ms = (int) ((System.nanoTime() - boot) / 1_000_000L);
                    result(new byte[] {(byte) ms, (byte) (ms >> 8), (byte) (ms >> 16), (byte) (ms >> 24)});
                } else if (p == 3) {
                    result(new byte[] {(byte) interval[b.get()]});
                } else {
                    result(params[p] == null ? new byte[7] : params[p]);
                }
            }
        }
        private void calibrate() {
            odo.set(0, 0, 0);
            odo.vx = odo.vy = odo.vh = 0;
            runningAt = System.nanoTime() + 1_500_000_000L; // ESTIMATED, as in the robot repo's sim
        }
    }
}

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

import com.qualcomm.hardware.lynx.*;
import com.qualcomm.hardware.lynx.commands.*;
import com.qualcomm.hardware.lynx.commands.standard.*;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.usb.RobotUsbModule;
import com.qualcomm.robotcore.util.SerialNumber;
import java.lang.reflect.*;
import java.nio.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.locks.ReentrantLock;
import org.firstinspires.ftc.robotcore.internal.hardware.TimeWindow;

/**
 * The REV hubs, from the wire's point of view. The FTC SDK runs unchanged above this: each command it would send to a
 * Control Hub or Expansion Hub arrives here as its real payload bytes, takes about as long as it does on the robot, and
 * gets the answer the hub's firmware would give from the simulated robot's sensors.
 */
public final class HubEmulator {
    /** ESTIMATED: one command's round trip to a Control Hub, and the extra over the RS485 wire to an Expansion Hub. */
    static double parentMs = 1.9, childExtraMs = 0.9;

    static final class Motor {
        int mode = 0; // 0 power, 1 velocity, 2 position
        boolean brake = true;
        boolean enabled = false;
        int power = 0; // -32767..32767
        int targetVelocity = 0;
        int target = 0;
        int tolerance = 5;
        int alertMa = 9200;
        int algorithm = 0;
        int[] velocityPid = {10 << 16, 3 << 16, 0, 0};
        int[] positionPid = {10 << 16, 3277, 0, 0};
        /** The simulated encoder's count when the code last reset it. */
        double zero = 0;
    }

    final class Hub {
        final int index, address;
        final Motor[] motors = {new Motor(), new Motor(), new Motor(), new Motor()};
        final int[] pulse = {1500, 1500, 1500, 1500, 1500, 1500};
        final int[] frame = {20000, 20000, 20000, 20000, 20000, 20000};
        final boolean[] servoOn = new boolean[6];
        int outputs = 0, outputValues = 0; // Digital channels set as outputs, and what they put out
        final Map<Integer, Map<Integer, I2cChip>> chips = new HashMap<>(); // bus -> address -> chip
        final long[] i2cDone = new long[4];
        final byte[][] i2cResult = new byte[4][];
        final int[] i2cStatus = new int[4];
        final int[] i2cSpeed = new int[4];

        Hub(int index, int address) {
            this.index = index;
            this.address = address;
        }

        I2cChip chip(int bus, int addr) {
            return chips.getOrDefault(bus, Collections.emptyMap()).get(addr);
        }

        int position(int port) {
            return (int) Math.round(Sensors.encoder(index, port) - motors[port].zero);
        }

        boolean atTarget(int port) {
            Motor m = motors[port];
            return m.mode != 2 || Math.abs(position(port) - m.target) <= m.tolerance;
        }

        int digital() {
            return (Sensors.bits(Sensors.now().digital, index, 0xFF) & ~outputs) | (outputValues & outputs);
        }

        void failSafe() {
            for (Motor m : motors) {
                m.enabled = false;
                m.power = 0;
                m.targetVelocity = 0;
            }
            Arrays.fill(servoOn, false);
        }
    }

    final List<Hub> hubs = new ArrayList<>();
    final Map<Integer, LynxModule> modules = new LinkedHashMap<>();
    final LynxUsbDevice device;
    private final ReentrantLock wire = new ReentrantLock(true);
    private final SerialNumber serial;
    private final Object changed = new Object();
    private boolean dirty = true;
    volatile long commands = 0;

    HubEmulator(SerialNumber serial) {
        this.serial = serial;
        device = (LynxUsbDevice) Proxy.newProxyInstance(getClass().getClassLoader(), new Class<?>[] {LynxUsbDevice.class}, this::call);
        Thread sender = new Thread(this::sendOutputs, "hub outputs");
        sender.setDaemon(true);
        sender.start();
    }

    /** The hubs, in the order SolversScope numbers them (the robot configuration's order). */
    Hub add(int address) {
        for (Hub h : hubs) if (h.address == address) return h;
        Hub h = new Hub(hubs.size(), address);
        hubs.add(h);
        return h;
    }

    private Object call(Object proxy, Method method, Object[] args) throws Throwable {
        switch (method.getName()) {
            case "transmit":
                try {
                    transmit((LynxMessage) args[0]);
                } catch (RuntimeException | LinkageError e) {
                    Link.log(6, "Drive Sim", "The simulated hub failed on " + args[0].getClass().getSimpleName() + ": " + Runner.trace(e));
                    throw e;
                }
                return null;
            case "acquireNetworkTransmissionLock": wire.lockInterruptibly(); return null;
            case "releaseNetworkTransmissionLock": if (wire.isHeldByCurrentThread()) wire.unlock(); return null;
            case "getSerialNumber": return serial;
            case "getArmingState": return RobotUsbModule.ARMINGSTATE.ARMED;
            case "failSafe":
                for (Hub h : hubs) h.failSafe();
                touch();
                return null;
            case "getManufacturer": return HardwareDevice.Manufacturer.Lynx;
            case "getDeviceName": return "Control Hub Portal";
            case "getConnectionInfo": return "USB (embedded)";
            case "getVersion": return 1;
            case "getGlobalWarnings": return new ArrayList<String>();
            case "hashCode": return System.identityHashCode(proxy);
            case "equals": return proxy == args[0];
            case "toString": return "simulated REV hub";
            default:
                Class<?> r = method.getReturnType();
                return r == boolean.class ? (Object) false : r == int.class ? (Object) 0 : null;
        }
    }

    /** Waits a precise time: sleep is only good to a millisecond or two. */
    static void waitUntil(long nanos) throws InterruptedException {
        long left;
        while ((left = nanos - System.nanoTime()) > 0) {
            if (Thread.interrupted()) throw new InterruptedException();
            if (left > 1_600_000L) Thread.sleep((left - 1_400_000L) / 1_000_000L, 0);
            else if (left > 150_000L) java.util.concurrent.locks.LockSupport.parkNanos(left - 120_000L);
            else Thread.onSpinWait();
        }
    }

    private void transmit(LynxMessage message) throws InterruptedException {
        message.noteHasBeenTransmitted();
        message.setNanotimeLastTransmit(System.nanoTime());
        message.resetModulePingTimer();
        if (!(message instanceof LynxRespondable)) return;
        LynxRespondable<?> command = (LynxRespondable<?>) message;
        LynxModule module = modules.get(message.getModuleAddress());
        Hub hub = null;
        for (Hub h : hubs) if (h.address == message.getModuleAddress()) hub = h;
        if (hub == null || module == null) return; // Nobody answers: the SDK times out, as with an unplugged hub
        long start = System.nanoTime();
        waitUntil(start + (long) ((hub.index == 0 ? parentMs : parentMs + childExtraMs) * 0.5e6));
        commands++;
        byte[] bytes = message.toPayloadByteArray();
        ByteBuffer in = ByteBuffer.wrap(bytes == null ? new byte[0] : bytes).order(LynxDatagram.LYNX_ENDIAN);
        int nack = -1;
        ByteBuffer out = ByteBuffer.allocate(128).order(LynxDatagram.LYNX_ENDIAN);
        try {
            nack = handle(hub, message.getClass().getSimpleName(), in, out, message);
        } catch (BufferUnderflowException | ArrayIndexOutOfBoundsException e) {
            nack = 0;
        }
        waitUntil(start + (long) ((hub.index == 0 ? parentMs : parentMs + childExtraMs) * 1e6));
        if (nack >= 0) {
            command.onNackReceived(new LynxNack(module, nack));
        } else if (command.isResponseExpected()) {
            answer(command, module, Arrays.copyOf(out.array(), out.position()));
        } else {
            command.onAckReceived(new LynxAck(module, false));
        }
        module.finishedWithMessage(message);
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static void answer(LynxRespondable command, LynxModule module, byte[] payload) {
        try {
            Class<?> type = LynxCommand.getResponseClass(command.getClass());
            LynxMessage response = null;
            for (Constructor<?> c : type.getDeclaredConstructors()) {
                if (c.getParameterCount() == 1 && c.getParameterTypes()[0].isInstance(module)) {
                    c.setAccessible(true);
                    response = (LynxMessage) c.newInstance(module);
                }
            }
            if (response == null) throw new NoSuchMethodException(type.getName());
            response.setPayloadTimeWindow(new TimeWindow());
            if (payload.length > 0) response.fromPayloadByteArray(payload);
            command.onResponseReceived(response);
        } catch (ReflectiveOperationException e) {
            Link.log(6, "Drive Sim", "This SDK version's " + command.getClass().getSimpleName() + " isn't supported: " + e);
            command.onNackReceived(new LynxNack(module, 253));
        }
    }

    private void touch() {
        synchronized (changed) {
            dirty = true;
            changed.notifyAll();
        }
    }

    /** Runs one command. Returns a NACK reason code, or -1. */
    private int handle(Hub h, String name, ByteBuffer in, ByteBuffer out, LynxMessage message) {
        switch (name) {
            case "LynxQueryInterfaceCommand":
                out.putShort((short) 4096).putShort((short) 54);
                return -1;
            case "LynxFailSafeCommand":
                h.failSafe();
                touch();
                return -1;
            case "LynxGetModuleStatusCommand":
                out.put((byte) 0).put((byte) 0);
                return -1;
            case "LynxReadVersionStringCommand": {
                byte[] text = "HW: 20, Maj: 1, Min: 8, Eng: 2".getBytes();
                out.put((byte) text.length).put(text);
                return -1;
            }
            case "LynxGetBulkInputDataCommand": {
                Sensors.Frame f = Sensors.now();
                out.put((byte) h.digital());
                for (int i = 0; i < 4; i++) out.putInt(h.position(i));
                int status = Sensors.bits(f.overCurrent, h.index, 0) & 0xF;
                for (int i = 0; i < 4; i++) if (h.atTarget(i)) status |= 16 << i;
                out.put((byte) status);
                for (int i = 0; i < 4; i++) out.putShort((short) Math.round(Sensors.at(f.hubSpeed, h.index, i, 0)));
                for (int i = 0; i < 4; i++) out.putShort((short) Math.round(Sensors.at(f.analog, h.index, i, 0)));
                return -1;
            }
            case "LynxGetADCCommand": {
                out.putShort((short) Math.round(adc(h, in.get())));
                return -1;
            }
            case "LynxSetMotorChannelModeCommand": {
                Motor m = h.motors[in.get()];
                m.mode = in.get();
                m.brake = in.get() == 0;
                m.power = 0;
                m.targetVelocity = 0;
                break;
            }
            case "LynxGetMotorChannelModeCommand": {
                Motor m = h.motors[in.get()];
                out.put((byte) m.mode).put((byte) (m.brake ? 0 : 1));
                return -1;
            }
            case "LynxSetMotorChannelEnableCommand": h.motors[in.get()].enabled = in.get() != 0; break;
            case "LynxGetMotorChannelEnableCommand": out.put((byte) (h.motors[in.get()].enabled ? 1 : 0)); return -1;
            case "LynxSetMotorChannelCurrentAlertLevelCommand": h.motors[in.get()].alertMa = in.getShort(); break;
            case "LynxGetMotorChannelCurrentAlertLevelCommand": out.putShort((short) h.motors[in.get()].alertMa); return -1;
            case "LynxResetMotorEncoderCommand": {
                int port = in.get();
                h.motors[port].zero = Math.round(Sensors.encoder(h.index, port));
                break;
            }
            case "LynxSetMotorConstantPowerCommand": h.motors[in.get()].power = in.getShort(); break;
            case "LynxGetMotorConstantPowerCommand": out.putShort((short) h.motors[in.get()].power); return -1;
            case "LynxSetMotorTargetVelocityCommand": h.motors[in.get()].targetVelocity = in.getShort(); break;
            case "LynxGetMotorTargetVelocityCommand": out.putShort((short) h.motors[in.get()].targetVelocity); return -1;
            case "LynxSetMotorTargetPositionCommand": {
                Motor m = h.motors[in.get()];
                m.target = in.getInt();
                m.tolerance = in.getShort();
                break;
            }
            case "LynxGetMotorTargetPositionCommand": {
                Motor m = h.motors[in.get()];
                out.putInt(m.target).putShort((short) m.tolerance);
                return -1;
            }
            case "LynxIsMotorAtTargetCommand": out.put((byte) (h.atTarget(in.get()) ? 1 : 0)); return -1;
            case "LynxGetMotorEncoderPositionCommand": out.putInt(h.position(in.get())); return -1;
            case "LynxSetMotorPIDControlLoopCoefficientsCommand":
            case "LynxSetMotorPIDFControlLoopCoefficientsCommand": {
                Motor m = h.motors[in.get()];
                int[] pid = in.get() == 2 ? m.positionPid : m.velocityPid;
                boolean f = name.contains("PIDF");
                for (int i = 0; i < 3; i++) pid[i] = in.getInt();
                pid[3] = f ? in.getInt() : 0;
                m.algorithm = f && in.hasRemaining() ? in.get() : f ? 1 : 0;
                break;
            }
            case "LynxGetMotorPIDControlLoopCoefficientsCommand":
            case "LynxGetMotorPIDFControlLoopCoefficientsCommand": {
                Motor m = h.motors[in.get()];
                int[] pid = in.get() == 2 ? m.positionPid : m.velocityPid;
                boolean f = name.contains("PIDF");
                for (int i = 0; i < (f ? 4 : 3); i++) out.putInt(pid[i]);
                if (f) out.put((byte) m.algorithm);
                return -1;
            }
            case "LynxSetServoConfigurationCommand": h.frame[in.get()] = in.getShort() & 0xFFFF; break;
            case "LynxGetServoConfigurationCommand": out.putShort((short) h.frame[in.get()]); return -1;
            case "LynxSetServoPulseWidthCommand": h.pulse[in.get()] = in.getShort() & 0xFFFF; break;
            case "LynxGetServoPulseWidthCommand": out.putShort((short) h.pulse[in.get()]); return -1;
            case "LynxSetServoEnableCommand": h.servoOn[in.get()] = in.get() != 0; break;
            case "LynxGetServoEnableCommand": out.put((byte) (h.servoOn[in.get()] ? 1 : 0)); return -1;
            case "LynxSetDIODirectionCommand": {
                int bit = 1 << in.get();
                h.outputs = in.get() != 0 ? h.outputs | bit : h.outputs & ~bit;
                break;
            }
            case "LynxGetDIODirectionCommand": out.put((byte) ((h.outputs >> in.get()) & 1)); return -1;
            case "LynxSetSingleDIOOutputCommand": {
                int bit = 1 << in.get();
                h.outputValues = in.get() != 0 ? h.outputValues | bit : h.outputValues & ~bit;
                break;
            }
            case "LynxSetAllDIOOutputsCommand": h.outputValues = in.get() & 0xFF; break;
            case "LynxGetSingleDIOInputCommand": out.put((byte) ((h.digital() >> in.get()) & 1)); return -1;
            case "LynxGetAllDIOInputsCommand": out.put((byte) h.digital()); return -1;
            case "LynxI2cConfigureChannelCommand": h.i2cSpeed[in.get()] = in.get(); return -1;
            case "LynxI2cConfigureQueryCommand": out.put((byte) h.i2cSpeed[in.get()]); return -1;
            case "LynxI2cWriteSingleByteCommand": return i2c(h, in.get(), in.get(), new byte[] {in.get()}, -1, 0);
            case "LynxI2cWriteMultipleBytesCommand": {
                int bus = in.get(), addr = in.get();
                byte[] data = new byte[in.get() & 0xFF];
                in.get(data);
                return i2c(h, bus, addr, data, -1, 0);
            }
            case "LynxI2cReadSingleByteCommand": return i2c(h, in.get(), in.get(), null, -1, 1);
            case "LynxI2cReadMultipleBytesCommand": return i2c(h, in.get(), in.get(), null, -1, in.get() & 0xFF);
            case "LynxI2cWriteReadMultipleBytesCommand": {
                int bus = in.get(), addr = in.get(), count = in.get() & 0xFF, register = in.get() & 0xFF;
                return i2c(h, bus, addr, null, register, count);
            }
            case "LynxI2cReadStatusQueryCommand":
            case "LynxI2cWriteStatusQueryCommand": {
                int bus = in.get();
                if (System.nanoTime() < h.i2cDone[bus]) return 41; // Still on the wire: the SDK asks again
                byte[] result = h.i2cResult[bus];
                if (result == null) return 42;
                h.i2cResult[bus] = null;
                out.put((byte) h.i2cStatus[bus]).put((byte) result.length);
                if (name.contains("Read")) out.put(result);
                return -1;
            }
            default:
                // LEDs, keep-alives, logging, phone charging: nothing to simulate, the hub just says OK
                if (((LynxRespondable<?>) message).isResponseExpected()) return -1;
                return -1;
        }
        touch();
        return -1;
    }

    private double adc(Hub h, int channel) {
        Sensors.Frame f = Sensors.now();
        if (channel < 4) return Sensors.at(f.analog, h.index, channel, 0);
        if (channel >= 8 && channel < 12) return Sensors.at(f.current, h.index, channel - 8, 0);
        if (channel == 7) return f.hubCurrent == null || h.index >= f.hubCurrent.length ? 200 : f.hubCurrent[h.index];
        if (channel == 12) return 5020;
        if (channel == 13) return f.batteryMv;
        if (channel == 14) return 340; // 34.0 C
        return 40;
    }

    private int i2c(Hub h, int bus, int addr, byte[] write, int register, int read) {
        I2cChip chip = h.chip(bus, addr & 0x7F);
        double hz = h.i2cSpeed[bus] == 1 ? 400e3 : h.i2cSpeed[bus] == 2 ? 1e6 : 100e3;
        int bytes = 2 + (write == null ? 1 : write.length) + read;
        h.i2cDone[bus] = System.nanoTime() + (long) (bytes * 9 / hz * 1e9);
        h.i2cStatus[bus] = 0;
        if (chip == null) {
            h.i2cStatus[bus] = 1; // Address not acknowledged: nothing plugged in there
            h.i2cResult[bus] = new byte[0];
            return -1;
        }
        synchronized (chip) {
            if (write != null) {
                if (write.length > 0) chip.pointer = write[0] & 0xFF;
                if (write.length > 1) chip.write(chip.pointer, Arrays.copyOfRange(write, 1, write.length));
                h.i2cResult[bus] = new byte[0];
            } else {
                if (register >= 0) chip.pointer = register;
                byte[] data = chip.read(chip.pointer, read);
                h.i2cResult[bus] = Arrays.copyOf(data, read);
            }
        }
        return -1;
    }

    /** Sends what the hubs are putting out whenever it changes. */
    private void sendOutputs() {
        StringBuilder s = new StringBuilder();
        while (true) {
            synchronized (changed) {
                try {
                    while (!dirty) changed.wait();
                } catch (InterruptedException e) {
                    return;
                }
                dirty = false;
            }
            s.setLength(0);
            s.append("{\"t\":\"out\",\"h\":[");
            for (int i = 0; i < hubs.size(); i++) {
                Hub h = hubs.get(i);
                s.append(i > 0 ? ",{\"m\":[" : "{\"m\":[");
                for (int p = 0; p < 4; p++) {
                    Motor m = h.motors[p];
                    s.append(p > 0 ? ",[" : "[").append(m.mode).append(',').append(m.brake ? 1 : 0).append(',').append(m.enabled ? 1 : 0)
                            .append(',').append(m.power).append(',').append(m.targetVelocity).append(',').append((long) (m.target + m.zero))
                            .append(',').append(m.alertMa).append(',').append(m.algorithm);
                    for (int v : m.velocityPid) s.append(',').append(v);
                    for (int v : m.positionPid) s.append(',').append(v);
                    s.append(']');
                }
                s.append("],\"s\":[");
                for (int p = 0; p < 6; p++) s.append(p > 0 ? "," : "").append(h.servoOn[p] ? h.pulse[p] : -1);
                s.append("],\"o\":").append(h.outputs).append(",\"ov\":").append(h.outputValues).append('}');
            }
            Link.send(s.append("]}").toString());
        }
    }
}

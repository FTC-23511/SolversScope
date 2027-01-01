// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package com.qualcomm.robotcore.eventloop.opmode;

import com.qualcomm.robotcore.hardware.*;
import com.qualcomm.robotcore.robocol.TelemetryMessage;
import java.util.*;
import java.util.concurrent.*;
import org.firstinspires.ftc.robotcore.internal.opmode.OpModeServices;

/**
 * Runs one OpMode the way the Robot Controller app's OpModeManagerImpl does (this is in its package to reach the same
 * calls): INIT, START, the event loop, STOP, and stopping an OpMode that throws or gets stuck.
 */
public final class SimOpModeHost {
    /** What the host tells the outside. */
    public interface Listener {
        void state(String state, String name, Throwable error);
        void telemetry(TelemetryMessage message);
        /** stop() didn't return: the real app restarts the robot controller. */
        void stuck(String name);
    }

    private final OpModeManagerImpl manager;
    private final Listener listener;
    private final Gamepad pad1 = new Gamepad(), pad2 = new Gamepad();
    private volatile Gamepad latest1 = new Gamepad(), latest2 = new Gamepad();
    private HardwareMap map;
    private OpMode active;
    private String name = "";
    private boolean running = false;
    private volatile boolean stopRequested = false;

    public SimOpModeHost(OpModeManagerImpl manager, Listener listener) {
        this.manager = manager;
        this.listener = listener;
        OpModeManagerImpl.preventDangerousHardwareAccess = true;
    }

    /** The manager some drivers look up (the OctoQuad's, for one). It is only a list of listeners here. */
    public static void register(OpModeManagerImpl manager) {
        OpModeManagerImpl.mapActivityToOpModeManager.put(null, manager);
    }

    public void setHardwareMap(HardwareMap map) {
        this.map = map;
        manager.hardwareMap = map;
    }

    public void gamepads(Gamepad one, Gamepad two) {
        latest1 = one;
        latest2 = two;
    }

    public boolean isActive() { return active != null; }

    public void init(OpMode opMode, String name) {
        if (active != null) stop(null);
        this.name = name;
        active = opMode;
        running = false;
        stopRequested = false;
        threadError = null;
        pad1.reset();
        pad2.reset();
        opMode.gamepad1 = pad1;
        opMode.gamepad2 = pad2;
        opMode.hardwareMap = map;
        opMode.internalOpModeServices = new OpModeServices() {
            @Override public void refreshUserTelemetry(TelemetryMessage telemetry, double interval) { listener.telemetry(telemetry); }
            @Override public void requestOpModeStop(OpMode stopping) { if (stopping == active) stopRequested = true; }
        };
        OpModeManagerImpl.preventDangerousHardwareAccess = false;
        manager.setActiveOpMode(opMode, name);
        manager.resetHardwareForOpMode();
        opMode.resetRuntime();
        for (OpModeManagerNotifier.Notifications n : notified()) n.onOpModePreInit(opMode);
        opMode.internalInit();
        listener.state("init", name, null);
    }

    public void start() {
        if (active == null || running) return;
        for (OpModeManagerNotifier.Notifications n : notified()) n.onOpModePreStart(active);
        if (!check()) return;
        active.internalStart();
        running = true;
        listener.state("running", name, null);
    }

    /** One turn of the Robot Controller's event loop. */
    public void loop() {
        if (active == null) return;
        Gamepad a = latest1, b = latest2;
        if (!a.equals(active.previousGamepad1Data) || !b.equals(active.previousGamepad2Data)) {
            active.newGamepadDataAvailable(a, b);
            active.previousGamepad1Data = a;
            active.previousGamepad2Data = b;
        }
        if (!check()) return;
        active.internalOnEventLoopIteration();
        if (stopRequested) stop(null);
        else if (active.opModeThreadFinished && check()) stop(crash());
    }

    /**
     * The OpMode's thread died of an Error (endless recursion, a failed assert, a native library). The SDK only logs that and the
     * robot sits there; here it is shown.
     */
    private Throwable crash() {
        for (int i = 0; i < 20 && threadError == null; i++) {
            try {
                Thread.sleep(5); // The SDK's thread pool is still logging it
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        Throwable e = threadError;
        if (e instanceof LinkageError && String.valueOf(e).contains("opencv")) {
            return new UnsupportedOperationException("Camera code (VisionPortal, AprilTagProcessor, EasyOpenCV) can't run in the Drive Sim: "
                    + "it needs the Control Hub's own OpenCV library. Skip it when the webcam isn't found.", e);
        }
        return e != null ? e : new IllegalStateException("The OpMode's thread stopped unexpectedly. See the log.");
    }

    /** The last Error that ended a thread of the SDK's thread pools. */
    public static volatile Throwable threadError;

    private boolean check() {
        try {
            active.internalThrowOpModeExceptionIfPresent();
            return true;
        } catch (OpModeManagerImpl.ForceStopException e) {
            stop(null);
        } catch (Throwable e) {
            stop(e);
        }
        return false;
    }

    private List<OpModeManagerNotifier.Notifications> notified() {
        List<OpModeManagerNotifier.Notifications> all = new ArrayList<>();
        synchronized (manager.listeners) {
            for (OpModeManagerNotifier.Notifications n : manager.listeners) all.add(n);
        }
        for (HardwareDevice d : map.unsafeIterable()) {
            if (d instanceof OpModeManagerNotifier.Notifications) all.add((OpModeManagerNotifier.Notifications) d);
        }
        return all;
    }

    public void stop(Throwable error) {
        OpMode stopping = active;
        if (stopping == null) return;
        active = null;
        OpModeManagerImpl.preventDangerousHardwareAccess = true;
        for (RobotCoreLynxModule m : map.getAll(RobotCoreLynxModule.class)) m.attemptFailSafeAndIgnoreErrors();
        CountDownLatch done = new CountDownLatch(1);
        Thread stopper = new Thread(() -> {
            try {
                stopping.internalStop();
            } finally {
                done.countDown();
            }
        }, "stop " + name);
        stopper.setDaemon(true);
        stopper.start();
        try {
            // The real app gives an OpMode 900 ms, then forces it, then restarts
            if (!done.await(2500, TimeUnit.MILLISECONDS)) {
                listener.stuck(name);
                return;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        if (error == null) {
            // An error thrown on the way out still shows
            try {
                stopping.internalThrowOpModeExceptionIfPresent();
            } catch (OpModeManagerImpl.ForceStopException e) {
                // Forced
            } catch (Throwable e) {
                error = e;
            }
        }
        for (OpModeManagerNotifier.Notifications n : notified()) n.onOpModePostStop(stopping);
        for (RobotCoreLynxModule m : map.getAll(RobotCoreLynxModule.class)) m.attemptFailSafeAndIgnoreErrors();
        listener.state("stopped", name, error);
    }
}

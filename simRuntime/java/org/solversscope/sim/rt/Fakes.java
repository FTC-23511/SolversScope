// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

import android.content.SharedPreferences;
import java.io.File;
import java.lang.reflect.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import org.firstinspires.ftc.robotcore.external.Telemetry;
import org.solversscope.sim.boot.Boot;

/** Stand-ins for the parts of the phone/Control Hub app that don't exist on a computer. */
public final class Fakes {
    private static final Map<Class<?>, Object> made = new ConcurrentHashMap<>();
    private static final Map<String, Object> saved = new ConcurrentHashMap<>();
    private static final sun.misc.Unsafe UNSAFE;
    private static Object telemetry;

    static {
        try {
            Field f = sun.misc.Unsafe.class.getDeclaredField("theUnsafe");
            f.setAccessible(true);
            UNSAFE = (sun.misc.Unsafe) f.get(null);
        } catch (ReflectiveOperationException e) {
            throw new RuntimeException(e);
        }
    }

    /** An object of a class without running its constructor. */
    public static <T> T allocate(Class<T> type) {
        try {
            return type.cast(UNSAFE.allocateInstance(type));
        } catch (InstantiationException e) {
            throw new RuntimeException(e);
        }
    }

    /** Fills in what android.os.Build says about the device, as a Control Hub's Android 7.1. */
    static void describeDevice() throws ReflectiveOperationException {
        for (Class<?> type : new Class<?>[] {android.os.Build.class, android.os.Build.VERSION.class}) {
            Class.forName(type.getName(), true, Boot.loader);
            for (Field f : type.getFields()) {
                if (f.getType() == String.class) putStatic(f, f.getName().equals("RELEASE") ? "7.1.2" : "Drive Sim");
                if (f.getName().equals("SDK_INT")) UNSAFE.putInt(UNSAFE.staticFieldBase(f), UNSAFE.staticFieldOffset(f), 25);
            }
        }
    }

    private static void putStatic(Field f, Object value) {
        UNSAFE.putObject(UNSAFE.staticFieldBase(f), UNSAFE.staticFieldOffset(f), value);
    }

    public static <T> T make(Class<T> type) {
        return type.cast(made.computeIfAbsent(type, Fakes::allocate));
    }

    public static File folder(String name) {
        File f = new File(Boot.arg("STORAGE"), name);
        f.mkdirs();
        return f;
    }

    public static Object dashboard() throws ClassNotFoundException {
        return make(Class.forName("com.acmerobotics.dashboard.FtcDashboard", false, Boot.loader));
    }

    /** A Telemetry that shows nothing (FTC Dashboard's). */
    public static synchronized Object telemetry() {
        if (telemetry == null) telemetry = silent(Telemetry.class);
        return telemetry;
    }

    private static Object silent(Class<?> type) {
        return Proxy.newProxyInstance(Boot.loader, new Class<?>[] {type}, (proxy, method, args) -> {
            Class<?> r = method.getReturnType();
            if (method.getName().equals("equals")) return proxy == args[0];
            if (r == boolean.class) return true;
            if (r == int.class) return 0;
            if (r == String.class) return "";
            if (r.isInstance(proxy)) return proxy;
            if (r.isInterface()) return silent(r);
            return null;
        });
    }

    /** Saved settings, kept in memory while the sim runs. */
    public static SharedPreferences preferences() {
        return (SharedPreferences) Proxy.newProxyInstance(Boot.loader, new Class<?>[] {SharedPreferences.class}, (p, method, args) -> {
            switch (method.getName()) {
                case "contains": return saved.containsKey((String) args[0]);
                case "getAll": return new HashMap<>(saved);
                case "edit": return editor();
                case "toString": return "preferences";
                case "hashCode": return 1;
                case "equals": return p == args[0];
                default:
                    if (method.getName().startsWith("get")) {
                        Object v = saved.get((String) args[0]);
                        return v == null ? args[1] : v;
                    }
                    return null;
            }
        });
    }

    private static SharedPreferences.Editor editor() {
        return (SharedPreferences.Editor) Proxy.newProxyInstance(Boot.loader, new Class<?>[] {SharedPreferences.Editor.class}, (p, method, args) -> {
            String n = method.getName();
            if (n.equals("commit")) return true;
            if (n.equals("apply")) return null;
            if (n.equals("clear")) saved.clear();
            else if (n.equals("remove") || (n.startsWith("put") && args[1] == null)) saved.remove((String) args[0]);
            else if (n.startsWith("put")) saved.put((String) args[0], args[1]);
            return p;
        });
    }
}

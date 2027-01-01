// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

import org.json.*;

/** What the simulated robot's sensors read right now (SolversScope sends a frame every few milliseconds). */
public final class Sensors {
    public static final class Frame {
        long nanos;
        /** Per hub: encoder counts, counts/s (instant), counts/s as the hub's firmware measures it, motor mA. */
        double[][] encoder, speed, hubSpeed, current;
        double[][] analog; // mV
        int[] digital; // Bit per pin, 1 = 3.3 V
        double[] hubCurrent; // mA
        int[] overCurrent; // Bit per motor
        double batteryMv = 12500;
        /** By name in the robot configuration. */
        JSONObject devices = new JSONObject();
    }

    private static volatile Frame frame = new Frame();
    private static volatile boolean received = false;
    private static final java.util.List<java.util.function.Consumer<Frame>> listeners = new java.util.concurrent.CopyOnWriteArrayList<>();

    private Sensors() {}

    static void onFrame(java.util.function.Consumer<Frame> listener) { listeners.add(listener); }

    static boolean ready() { return received; }

    static Frame now() { return frame; }

    static void receive(JSONObject m) {
        Frame f = new Frame();
        f.nanos = System.nanoTime();
        f.encoder = table(m, "e");
        f.speed = table(m, "v");
        f.hubSpeed = table(m, "hv");
        f.current = table(m, "c");
        f.analog = table(m, "a");
        f.digital = ints(m, "d");
        f.overCurrent = ints(m, "oc");
        f.hubCurrent = row(m.optJSONArray("hc"));
        f.batteryMv = m.optDouble("vb", 12500);
        f.devices = m.optJSONObject("dev") == null ? new JSONObject() : m.getJSONObject("dev");
        frame = f;
        received = true;
        for (java.util.function.Consumer<Frame> l : listeners) l.accept(f);
    }

    /** A motor port's count, carried on at its speed since the last frame. */
    static double encoder(int hub, int port) {
        Frame f = frame;
        double age = Math.min(0.05, (System.nanoTime() - f.nanos) / 1e9);
        return at(f.encoder, hub, port, 0) + at(f.speed, hub, port, 0) * age;
    }

    static double at(double[][] t, int hub, int port, double fallback) {
        return t == null || hub >= t.length || t[hub] == null || port >= t[hub].length ? fallback : t[hub][port];
    }

    static int bits(int[] t, int hub, int fallback) { return t == null || hub >= t.length ? fallback : t[hub]; }

    private static double[] row(JSONArray a) {
        if (a == null) return null;
        double[] out = new double[a.length()];
        for (int i = 0; i < out.length; i++) out[i] = a.optDouble(i, 0);
        return out;
    }

    private static double[][] table(JSONObject m, String key) {
        JSONArray a = m.optJSONArray(key);
        if (a == null) return null;
        double[][] out = new double[a.length()][];
        for (int i = 0; i < out.length; i++) out[i] = row(a.optJSONArray(i));
        return out;
    }

    private static int[] ints(JSONObject m, String key) {
        double[] r = row(m.optJSONArray(key));
        if (r == null) return null;
        int[] out = new int[r.length];
        for (int i = 0; i < out.length; i++) out[i] = (int) r[i];
        return out;
    }
}

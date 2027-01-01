// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

import java.io.*;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
import org.solversscope.sim.boot.Boot;

/** One JSON object per line, to and from SolversScope. */
public final class Link {
    private static Writer file;
    private static long logWindow = 0;
    private static int logCount = 0;

    private Link() {}

    public static void send(String json) {
        PrintStream out = Boot.link;
        synchronized (out) {
            out.print(json);
            out.print('\n');
            out.flush();
        }
    }

    public static void send(JSONObject message) {
        send(message.toString());
    }

    /** level: Android's 2 (verbose) to 7. Everything goes to the log file; info and up also to the app. */
    public static synchronized void log(int level, String tag, String message) {
        try {
            if (file == null) {
                File f = new File(Boot.arg("STORAGE"), "robotControllerLog.txt");
                file = new OutputStreamWriter(new BufferedOutputStream(new FileOutputStream(f)), StandardCharsets.UTF_8);
            }
            file.write(java.time.LocalTime.now() + " " + "??VDIWEF".charAt(Math.max(0, Math.min(7, level))) + "/" + tag + ": " + message + "\n");
            if (level >= 5) file.flush();
        } catch (IOException e) {
            // The app still gets it
        }
        if (level < 4) return;
        long now = System.nanoTime();
        if (now - logWindow > 1_000_000_000L) {
            logWindow = now;
            logCount = 0;
        }
        if (++logCount > 200) return; // A print in a fast loop must not drown the link
        send(new JSONObject().put("t", "log").put("lv", level).put("tag", String.valueOf(tag)).put("s", String.valueOf(message)));
    }

    public static synchronized void flushLog() {
        try {
            if (file != null) file.flush();
        } catch (IOException e) {
            // Nothing to do
        }
    }

    /** System.out / System.err of the robot code. */
    static PrintStream printStream(int level) {
        return new PrintStream(new OutputStream() {
            private final ByteArrayOutputStream line = new ByteArrayOutputStream();
            @Override public synchronized void write(int b) {
                if (b == '\n') {
                    String s = new String(line.toByteArray(), StandardCharsets.UTF_8);
                    line.reset();
                    log(level, level > 4 ? "System.err" : "System.out", s);
                } else if (b != '\r') {
                    line.write(b);
                }
            }
        }, true);
    }
}

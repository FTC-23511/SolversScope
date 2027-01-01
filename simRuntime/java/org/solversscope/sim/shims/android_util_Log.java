// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import java.io.PrintWriter;
import java.io.StringWriter;
import org.solversscope.sim.rt.Link;

/** android.util.Log: goes to the Drive Sim's log. */
public final class android_util_Log {
    private static int out(int level, String tag, String message, Throwable e) {
        Link.log(level, tag, e == null ? message : message + "\n" + getStackTraceString(e));
        return 0;
    }

    public static int v(String t, String m) { return out(2, t, m, null); }
    public static int v(String t, String m, Throwable e) { return out(2, t, m, e); }
    public static int d(String t, String m) { return out(3, t, m, null); }
    public static int d(String t, String m, Throwable e) { return out(3, t, m, e); }
    public static int i(String t, String m) { return out(4, t, m, null); }
    public static int i(String t, String m, Throwable e) { return out(4, t, m, e); }
    public static int w(String t, String m) { return out(5, t, m, null); }
    public static int w(String t, String m, Throwable e) { return out(5, t, m, e); }
    public static int w(String t, Throwable e) { return out(5, t, "", e); }
    public static int e(String t, String m) { return out(6, t, m, null); }
    public static int e(String t, String m, Throwable e) { return out(6, t, m, e); }
    public static int wtf(String t, String m) { return out(7, t, m, null); }
    public static int println(int level, String t, String m) { return out(level, t, m, null); }
    public static boolean isLoggable(String tag, int level) { return true; }

    public static String getStackTraceString(Throwable e) {
        if (e == null) return "";
        StringWriter text = new StringWriter();
        e.printStackTrace(new PrintWriter(text));
        return text.toString();
    }
}

// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package android.os;

/** The Control Hub's system settings (a hidden Android class the SDK finds by name). */
public class SystemProperties {
    public static String get(String key) { return ""; }
    public static String get(String key, String fallback) { return fallback; }
    public static int getInt(String key, int fallback) { return fallback; }
    public static long getLong(String key, long fallback) { return fallback; }
    public static boolean getBoolean(String key, boolean fallback) { return fallback; }
    public static void set(String key, String value) {}
    public static void addChangeCallback(Runnable r) {}
}

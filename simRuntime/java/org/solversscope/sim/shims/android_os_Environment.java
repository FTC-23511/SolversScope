// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import java.io.File;
import org.solversscope.sim.boot.Boot;

/** The Robot Controller's storage is a folder on this computer. */
public final class android_os_Environment {
    public static File getExternalStorageDirectory() { return new File(Boot.arg("STORAGE")); }
    public static File getDataDirectory() { return new File(Boot.arg("STORAGE"), "data"); }
    public static File getExternalStoragePublicDirectory(String type) { return new File(Boot.arg("STORAGE"), type); }
    public static String getExternalStorageState() { return "mounted"; }
    public static String getExternalStorageState(File path) { return "mounted"; }
    public static boolean isExternalStorageManager() { return true; }
}

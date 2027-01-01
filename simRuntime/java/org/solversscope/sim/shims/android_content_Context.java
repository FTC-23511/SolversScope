// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import android.content.Context;

public final class android_content_Context {
    public static String getString(Context c, int id) { return org.solversscope.sim.boot.SimClassLoader.resourceName(id); }
    public static String getString(Context c, int id, Object[] args) {
        return org.solversscope.sim.boot.SimClassLoader.resourceName(id) + " " + java.util.Arrays.toString(args);
    }
    public static CharSequence getText(Context c, int id) { return org.solversscope.sim.boot.SimClassLoader.resourceName(id); }
}

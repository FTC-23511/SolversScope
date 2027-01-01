// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import android.content.res.*;

public final class android_content_res_Resources {
    public static AssetManager getAssets(Resources r) { return org.solversscope.sim.rt.Fakes.make(AssetManager.class); }
    public static String getString(Resources r, int id) { return org.solversscope.sim.boot.SimClassLoader.resourceName(id); }
    public static String getString(Resources r, int id, Object[] args) {
        return org.solversscope.sim.boot.SimClassLoader.resourceName(id) + " " + java.util.Arrays.toString(args);
    }
    public static String getResourceEntryName(Resources r, int id) { return ""; }
}

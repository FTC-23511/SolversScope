// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

/** The SDK's lookup of a text resource by name. */
public final class com_qualcomm_robotcore_util_ClassUtil {
    public static int getStringResId(String name, Class<?> c) { return org.solversscope.sim.boot.SimClassLoader.resource(name); }
}

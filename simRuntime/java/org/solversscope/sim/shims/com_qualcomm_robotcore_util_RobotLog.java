// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import com.qualcomm.robotcore.eventloop.opmode.SimOpModeHost;
import com.qualcomm.robotcore.util.RobotLog;

/** The SDK's log, also noting an Error that ended a thread: the SDK only writes it down. */
public final class com_qualcomm_robotcore_util_RobotLog {
    public static void ee(String tag, Throwable e, String message) {
        if (e instanceof Error) SimOpModeHost.threadError = e;
        RobotLog.ee(tag, message + "\n" + android_util_Log.getStackTraceString(e));
    }
}

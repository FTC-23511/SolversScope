// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import android.hardware.usb.*;
import java.util.HashMap;

/** Nothing is plugged in over USB. */
public final class android_hardware_usb_UsbManager {
    public static HashMap<String, UsbDevice> getDeviceList(UsbManager m) { return new HashMap<>(); }
}

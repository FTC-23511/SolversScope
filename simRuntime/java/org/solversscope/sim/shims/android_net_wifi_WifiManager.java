// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import android.net.wifi.WifiManager;
import org.solversscope.sim.rt.Fakes;

/** Enough Wi-Fi for the SDK's Driver Station link class to load (telemetry.speak and other messages go through it). */
public final class android_net_wifi_WifiManager {
    public static WifiManager.WifiLock createWifiLock(WifiManager w, int mode, String tag) { return Fakes.make(WifiManager.WifiLock.class); }
    public static WifiManager.WifiLock createWifiLock(WifiManager w, String tag) { return Fakes.make(WifiManager.WifiLock.class); }
}

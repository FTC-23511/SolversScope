// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import android.content.*;
import android.content.res.*;
import java.io.File;
import org.solversscope.sim.boot.Boot;
import org.solversscope.sim.rt.Fakes;

/** What robot code asks the app for: its assets, its files, its saved settings. */
public final class android_content_ContextWrapper {
    public static Context getApplicationContext(ContextWrapper c) { return c; }
    public static Context getBaseContext(ContextWrapper c) { return c; }
    public static String getPackageName(ContextWrapper c) { return "com.qualcomm.ftcrobotcontroller"; }
    public static AssetManager getAssets(ContextWrapper c) { return Fakes.make(AssetManager.class); }
    public static Resources getResources(ContextWrapper c) { return Fakes.make(Resources.class); }
    public static ClassLoader getClassLoader(ContextWrapper c) { return Boot.loader; }
    public static File getFilesDir(ContextWrapper c) { return Fakes.folder("files"); }
    public static File getCacheDir(ContextWrapper c) { return Fakes.folder("cache"); }
    public static File getExternalFilesDir(ContextWrapper c, String type) { return Fakes.folder("files"); }
    public static SharedPreferences getSharedPreferences(ContextWrapper c, String name, int mode) { return Fakes.preferences(); }
    public static Object getSystemService(ContextWrapper c, String name) {
        if (name.equals("usb")) return Fakes.make(android.hardware.usb.UsbManager.class);
        if (name.equals("wifi")) return Fakes.make(android.net.wifi.WifiManager.class);
        return null;
    }
}

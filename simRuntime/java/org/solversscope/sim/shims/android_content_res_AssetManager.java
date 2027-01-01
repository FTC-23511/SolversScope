// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import android.content.res.AssetManager;
import java.io.*;
import org.solversscope.sim.boot.Boot;

/** The app's assets are the project's src/main/assets folder. */
public final class android_content_res_AssetManager {
    public static InputStream open(AssetManager a, String name) throws IOException {
        return new FileInputStream(new File(Boot.arg("ASSETS"), name));
    }
    public static InputStream open(AssetManager a, String name, int mode) throws IOException { return open(a, name); }
    public static String[] list(AssetManager a, String name) {
        String[] files = new File(Boot.arg("ASSETS"), name).list();
        return files == null ? new String[0] : files;
    }
}

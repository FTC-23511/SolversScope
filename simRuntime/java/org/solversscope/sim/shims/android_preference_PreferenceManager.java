// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

import android.content.*;
import org.solversscope.sim.rt.Fakes;

public final class android_preference_PreferenceManager {
    public static SharedPreferences getDefaultSharedPreferences(Context c) { return Fakes.preferences(); }
}

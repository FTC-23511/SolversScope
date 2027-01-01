// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.shims;

public final class android_text_TextUtils {
    public static boolean isEmpty(CharSequence s) { return s == null || s.length() == 0; }
    public static boolean equals(CharSequence a, CharSequence b) {
        return a == b || (a != null && b != null && a.toString().equals(b.toString()));
    }
    public static String join(CharSequence delimiter, Object[] tokens) { return join(delimiter, java.util.Arrays.asList(tokens)); }
    public static String join(CharSequence delimiter, Iterable tokens) {
        StringBuilder out = new StringBuilder();
        for (Object token : tokens) {
            if (out.length() > 0) out.append(delimiter);
            out.append(token);
        }
        return out.toString();
    }
}

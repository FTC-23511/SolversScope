// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package android.util;

import java.util.*;

public final class ArrayMap<K, V> extends LinkedHashMap<K, V> {
    public ArrayMap() {}
    public ArrayMap(int capacity) {}
    public K keyAt(int index) { return new ArrayList<>(keySet()).get(index); }
    public V valueAt(int index) { return new ArrayList<>(values()).get(index); }
}

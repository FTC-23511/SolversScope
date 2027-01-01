// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package android.util;

import java.util.*;

public class SparseBooleanArray implements Cloneable {
    private final TreeMap<Integer, Boolean> map = new TreeMap<>();
    public SparseBooleanArray() {}
    public SparseBooleanArray(int capacity) {}
    public boolean get(int key) { return map.getOrDefault(key, false); }
    public boolean get(int key, boolean fallback) { return map.getOrDefault(key, fallback); }
    public void put(int key, boolean value) { map.put(key, value); }
    public void append(int key, boolean value) { map.put(key, value); }
    public void delete(int key) { map.remove(key); }
    public void clear() { map.clear(); }
    public int size() { return map.size(); }
    public int keyAt(int index) { return new ArrayList<>(map.keySet()).get(index); }
    public boolean valueAt(int index) { return new ArrayList<>(map.values()).get(index); }
    public int indexOfKey(int key) { return new ArrayList<>(map.keySet()).indexOf(key); }
}

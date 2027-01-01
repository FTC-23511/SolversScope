// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package android.util;

import java.util.*;

public class SparseIntArray implements Cloneable {
    private final TreeMap<Integer, Integer> map = new TreeMap<>();
    public SparseIntArray() {}
    public SparseIntArray(int capacity) {}
    public int get(int key) { return map.getOrDefault(key, 0); }
    public int get(int key, int fallback) { return map.getOrDefault(key, fallback); }
    public void put(int key, int value) { map.put(key, value); }
    public void append(int key, int value) { map.put(key, value); }
    public void delete(int key) { map.remove(key); }
    public void clear() { map.clear(); }
    public int size() { return map.size(); }
    public int keyAt(int index) { return new ArrayList<>(map.keySet()).get(index); }
    public int valueAt(int index) { return new ArrayList<>(map.values()).get(index); }
    public int indexOfKey(int key) { return new ArrayList<>(map.keySet()).indexOf(key); }
}

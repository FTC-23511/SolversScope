// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package android.util;

import java.util.*;

public class LongSparseArray<E> implements Cloneable {
    private final TreeMap<Long, E> map = new TreeMap<>();
    public LongSparseArray() {}
    public LongSparseArray(int capacity) {}
    public E get(long key) { return map.get(key); }
    public E get(long key, E fallback) { return map.getOrDefault(key, fallback); }
    public void put(long key, E value) { map.put(key, value); }
    public void append(long key, E value) { map.put(key, value); }
    public void delete(long key) { map.remove(key); }
    public void remove(long key) { map.remove(key); }
    public void clear() { map.clear(); }
    public int size() { return map.size(); }
    public long keyAt(int index) { return new ArrayList<>(map.keySet()).get(index); }
    public E valueAt(int index) { return new ArrayList<>(map.values()).get(index); }
    public int indexOfKey(long key) { return new ArrayList<>(map.keySet()).indexOf(key); }
}

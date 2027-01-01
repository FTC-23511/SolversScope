// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

package org.solversscope.sim.rt;

/** A device on a hub's I2C bus, seen through its registers. The device's real driver talks to it. */
abstract class I2cChip {
    /** The register the last write pointed at. */
    int pointer = 0;

    abstract byte[] read(int register, int count);

    abstract void write(int register, byte[] data);
}

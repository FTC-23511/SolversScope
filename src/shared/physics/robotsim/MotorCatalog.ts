// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Motors and servos the Drive Sim knows, with the numbers from their makers' spec sheets (12 V motors, 6 V servos).
 * Gear motor numbers are at the output shaft. Pick "Custom" for anything that isn't here.
 */

const KGCM = 0.0980665; // Nm

export interface MotorSpec {
  id: string;
  name: string;
  /** Output shaft, 12 V, nothing attached. */
  freeRpm: number;
  stallNm: number;
  stallAmps: number;
  freeAmps: number;
  /** Encoder counts per turn of the output shaft. */
  ticksPerRev: number;
  /** Motor turns per output turn: the rotor's own inertia is felt this much, squared. */
  gearing: number;
  /** Which way the output shaft turns (looking at the shaft) when the hub gives it positive raw power. */
  ccw: boolean;
}

const gobilda = (rpm: number, gearing: number, kgcm: number, ticks: number): MotorSpec => ({
  id: "gobilda-" + rpm,
  name: "goBILDA " + rpm + " RPM Yellow Jacket",
  freeRpm: rpm,
  stallNm: kgcm * KGCM,
  stallAmps: 9.2,
  freeAmps: 0.25,
  ticksPerRev: ticks,
  gearing,
  ccw: true
});

export const MOTORS: MotorSpec[] = [
  gobilda(6000, 1, 1.47, 28),
  gobilda(1620, 3.7, 5.4, 103.8),
  gobilda(1150, 5.2, 7.9, 145.1),
  gobilda(435, 13.7, 18.7, 384.5),
  gobilda(312, 19.2, 24.3, 537.7),
  gobilda(223, 26.9, 38.0, 751.8),
  gobilda(117, 50.9, 68.4, 1425.1),
  gobilda(84, 71.2, 93.6, 1993.6),
  gobilda(60, 99.5, 133.2, 2786.2),
  gobilda(43, 139, 185, 3895.9),
  gobilda(30, 188, 250, 5281.1),
  {
    id: "rev-hd-bare",
    name: "REV HD Hex (no gearbox)",
    freeRpm: 6000,
    stallNm: 0.105,
    stallAmps: 8.5,
    freeAmps: 0.4,
    ticksPerRev: 28,
    gearing: 1,
    ccw: false
  },
  {
    id: "rev-hd-20",
    name: "REV HD Hex 20:1",
    freeRpm: 300,
    stallNm: 2.1,
    stallAmps: 8.5,
    freeAmps: 0.4,
    ticksPerRev: 560,
    gearing: 20,
    ccw: true
  },
  {
    id: "rev-hd-40",
    name: "REV HD Hex 40:1",
    freeRpm: 150,
    stallNm: 4.2,
    stallAmps: 8.5,
    freeAmps: 0.4,
    ticksPerRev: 1120,
    gearing: 40,
    ccw: true
  },
  {
    id: "rev-core-hex",
    name: "REV Core Hex",
    freeRpm: 125,
    stallNm: 3.2,
    stallAmps: 4.4,
    freeAmps: 0.2,
    ticksPerRev: 288,
    gearing: 72,
    ccw: true
  },
  {
    id: "neverest-20",
    name: "AndyMark NeveRest 20",
    freeRpm: 340,
    stallNm: 1.23,
    stallAmps: 11.5,
    freeAmps: 0.4,
    ticksPerRev: 537.6,
    gearing: 19.2,
    ccw: false
  },
  {
    id: "neverest-40",
    name: "AndyMark NeveRest 40",
    freeRpm: 160,
    stallNm: 2.47,
    stallAmps: 11.5,
    freeAmps: 0.4,
    ticksPerRev: 1120,
    gearing: 40,
    ccw: true
  },
  {
    id: "neverest-60",
    name: "AndyMark NeveRest 60",
    freeRpm: 105,
    stallNm: 3.7,
    stallAmps: 11.5,
    freeAmps: 0.4,
    ticksPerRev: 1680,
    gearing: 60,
    ccw: true
  }
];

export interface ServoSpec {
  id: string;
  name: string;
  /** At 6 V. */
  degPerSec: number;
  stallNm: number;
  stallAmps: number;
  /** Turn between a 500 and a 2500 microsecond pulse (deg). */
  travelDeg: number;
}

const servo = (id: string, name: string, secPer60: number, kgcm: number, stallAmps: number, travelDeg: number) => ({
  id,
  name,
  degPerSec: 60 / secPer60,
  stallNm: kgcm * KGCM,
  stallAmps,
  travelDeg
});

export const SERVOS: ServoSpec[] = [
  servo("gobilda-torque", "goBILDA Dual Mode, Torque", 0.2, 21.6, 2.5, 300),
  servo("gobilda-speed", "goBILDA Dual Mode, Speed", 0.09, 9.3, 2.5, 300),
  servo("gobilda-super-speed", "goBILDA Dual Mode, Super Speed", 0.043, 4.7, 2.5, 300),
  servo("rev-srs", "REV Smart Robot Servo", 0.14, 13.5, 2.0, 270),
  servo("axon-max", "Axon MAX", 0.115, 34, 4.0, 355),
  servo("axon-mini", "Axon MINI", 0.09, 18, 3.0, 355),
  servo("micro", "Micro servo (9 g)", 0.1, 1.8, 0.7, 180)
];

/** Encoders that aren't built into a motor. */
export const ENCODERS: { id: string; name: string; ticksPerRev: number }[] = [
  { id: "rev-through-bore", name: "REV Through Bore Encoder", ticksPerRev: 8192 },
  { id: "amt102", name: "CUI AMT102-V (2048 PPR)", ticksPerRev: 8192 },
  { id: "e4t", name: "US Digital E4T (360 CPR)", ticksPerRev: 1440 }
];

/** Odometry pods: wheel diameter (mm) and encoder counts per turn of the wheel. */
export const ODOMETRY_PODS: { id: string; name: string; wheelMm: number; countsPerTurn: number }[] = [
  { id: "gobilda-4bar", name: "goBILDA 4-Bar Odometry Pod (32 mm)", wheelMm: 32, countsPerTurn: 2000 },
  { id: "gobilda-swingarm", name: "goBILDA Swingarm Odometry Pod (48 mm)", wheelMm: 48, countsPerTurn: 2000 },
  { id: "rev-35mm", name: "35 mm wheel on a REV Through Bore Encoder", wheelMm: 35, countsPerTurn: 8192 }
];

/** ESTIMATED: a 12 V RS-555 size rotor (all of the motors above use about that size). */
export const ROTOR_INERTIA = 7e-6; // kg m^2

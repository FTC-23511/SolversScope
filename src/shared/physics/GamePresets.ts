// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Season presets: the scoring targets, field zones, obstacles and game pieces of an FTC game, in
 * the simulator's field frame.
 *
 * SIM FIELD FRAME (used by Shot Lab / Drive Competition): origin at the field center, viewed from the
 * audience: +X toward the BLUE alliance wall (right), +Y away from the audience (toward the rear
 * wall), +Z up. Red alliance wall is x = -70.674 in. If your robot code uses a different FTC field
 * frame, rotate its poses into this one before comparing.
 */

import { FieldSolid, makeBox, makePrism } from "./FieldSolids";
import { FIELD_HALF_IN, type TargetMouth } from "./PhysicsEngine";
import { DRIVETRAIN, GAME_PIECES, LOOSE_BALLS } from "./RobotConstants";
import type { Vector3 } from "./vector";

const IN = 0.0254;

// ---------------------------------------------------------------------------------------------
// Log frame
// ---------------------------------------------------------------------------------------------

/**
 * Positions written to the log use FTC's traditional field frame (SolversScope "center-rotated"),
 * the frame the bundled 2026-2027 FTC field declares. The 2D/3D field tabs then place simulated
 * robots, pieces and trajectories exactly where the sim had them. Mapping (sim -> log):
 * (x, y) -> (-y, x), heading + 90 deg. SolversScope maps back with (x, y) -> (y, -x).
 */
export function simToLogTranslation<T extends number[]>(p: T): T {
  const out = [...p] as T;
  out[0] = -p[1];
  out[1] = p[0];
  return out;
}

export function simToLogHeading(heading: number): number {
  return heading + Math.PI / 2;
}

/** The other HIVE's up CELL under the field's rotational symmetry (red rear <-> blue audience). */
export function mirrorCell(cell: HiveCell): HiveCell {
  return cell === "rear" ? "audience" : "rear";
}

export type Alliance = "red" | "blue";
export type HiveCell = "rear" | "audience";

export interface PresetPiece {
  id: string;
  name: string;
  /** CSS color for drawing. */
  color: string;
  diameterM: number;
  massKg: number;
  dragCoefficient: number;
  magnusScale: number;
  restitution: number;
}

export interface PresetTarget {
  id: string;
  name: string;
  alliance: Alliance;
  /** launch = pieces are shot in (Shot Lab target); place = scored by placing (drawn only). */
  kind: "launch" | "place";
  x: number;
  y: number;
  /** Height of the opening's center (m). */
  z: number;
  sizeX: number;
  sizeY: number;
  /** Vertical extent of the scoring volume (m). */
  depth: number;
  requireDescending: boolean;
  /** A tilted opening that is the real scoring surface (BIOBUZZ CELL mouths). */
  mouth?: TargetMouth;
}

export interface PresetZone {
  id: string;
  name: string;
  alliance: Alliance;
  kind: "loading" | "garden" | "alliance-area";
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Floor-level obstacle the robot collides with (axis-aligned box, m). */
export interface PresetObstacle {
  id: string;
  name: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Height above the tiles (m). Pieces roll over a short bar but not a FLOWER foot. Default: taller than any piece. */
  height?: number;
}

export interface GamePreset {
  id: string;
  name: string;
  season: string;
  /** Where the numbers came from. */
  source: string;
  wallHeight: number;
  pieces: PresetPiece[];
  /** HIVE CELLs: both cells of both HIVEs (which one is "up" is chosen by the user). */
  cells: (PresetTarget & { hiveCell: HiveCell })[];
  flowers: PresetTarget[];
  zones: PresetZone[];
  obstacles: PresetObstacle[];
  /** HIVE frame outline for drawing (robots can drive under the HIVEs, only the legs block). */
  frame: { minX: number; maxX: number; minY: number; maxY: number };
  /** HIVE pivot positions (for drawing the arms). */
  hives: { alliance: Alliance; x: number; y: number }[];
  starts: Record<Alliance, { x: number; y: number; headingDeg: number }>;
  /** Values that are estimates, not from the manual. Shown in the UI. */
  estimates: string[];
}

// ---------------------------------------------------------------------------------------------
// BIOBUZZ (2026-2027), Competition Manual TU10
// ---------------------------------------------------------------------------------------------

// CELL geometry: the same numbers the team's robot-code sim uses (BioBuzz-2026 repo, globals/Constants
// HIVE_* / CELL_* and sim/BioBuzzField), measured from the field CAD. A CELL is a tray on the HIVE bar,
// closed everywhere except its outer end, the mouth. In the bar's frame (x across the bar, y along it,
// z square to it, pivot at the origin) the tray runs from 9.644 in to the mouth at 21.394 in, is
// +/-10.07 in wide and spans z from -1.47 in (floor) to 12.52 in (roof ridge). The bar tips +/-30 deg
// about the pivot, 43.95 in up. Check: the up mouth then spans 53.4 - 65.5 in above the tiles (manual
// Fig 9-10: 53.5 - 65.6 in).
const HIVE_PIVOT_HEIGHT = 43.95 * IN;
const HIVE_TILT = (30 * Math.PI) / 180;
const CELL_MOUTH_DISTANCE = 21.394 * IN;
const CELL_HALF_WIDTH = 10.07 * IN;
const CELL_FLOOR_OFFSET = -1.47 * IN;
const CELL_RIDGE_HEIGHT = 12.52 * IN;
/** HIVEs are 25.5 in center to center (Fig 9-10); red on the red (left) side. */
const HIVE_X = (25.5 / 2) * IN;

/** The up CELL's mouth in the sim field frame: faces outward along the tipped bar (and 30 deg up). */
export function cellMouth(alliance: Alliance, hiveCell: HiveCell): TargetMouth {
  const pivotX = (alliance === "red" ? -1 : 1) * HIVE_X;
  const side = hiveCell === "rear" ? 1 : -1; // +y end of the bar faces the rear wall
  const angle = side * HIVE_TILT; // raises this end
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // Bar frame -> field: rotate about x by `angle`, then move to the pivot
  const toField = (y: number, z: number): [number, number] => [y * c - z * s, y * s + z * c];
  const midZ = (CELL_FLOOR_OFFSET + CELL_RIDGE_HEIGHT) / 2;
  const [cy, cz] = toField(side * CELL_MOUTH_DISTANCE, midZ);
  const [ny, nz] = toField(side, 0);
  const [vy, vz] = toField(0, 1);
  return {
    center: [pivotX, cy, HIVE_PIVOT_HEIGHT + cz],
    normal: [0, ny, nz],
    u: [1, 0, 0],
    v: [0, vy, vz],
    halfU: CELL_HALF_WIDTH,
    halfV: (CELL_RIDGE_HEIGHT - CELL_FLOOR_OFFSET) / 2
  };
}

function cell(alliance: Alliance, hiveCell: HiveCell): PresetTarget & { hiveCell: HiveCell } {
  const mouth = cellMouth(alliance, hiveCell);
  // Bounding box of the mouth rectangle (for drawing, distances and the dispersion plane)
  const corners = [-1, 1].flatMap((a) =>
    [-1, 1].map((b) =>
      [0, 1, 2].map((i) => mouth.center[i] + a * mouth.halfU * mouth.u[i] + b * mouth.halfV * mouth.v[i])
    )
  );
  const lo = [0, 1, 2].map((i) => Math.min(...corners.map((p) => p[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...corners.map((p) => p[i])));
  return {
    id: "cell-" + alliance + "-" + hiveCell,
    name: (alliance === "red" ? "Red" : "Blue") + " HIVE · " + (hiveCell === "rear" ? "rear" : "audience") + " CELL",
    alliance,
    hiveCell,
    kind: "launch",
    x: mouth.center[0],
    y: mouth.center[1],
    z: mouth.center[2],
    sizeX: hi[0] - lo[0],
    sizeY: Math.max(hi[1] - lo[1], 0.02),
    depth: hi[2] - lo[2],
    requireDescending: false,
    mouth
  };
}

// The HIVE as solids balls bounce off (FieldSolids.ts): the robot repo's BioBuzzField.hive() / addTray() / frame(), with its
// Constants CELL_* numbers. Each CELL is a thin tray (floor, side walls, two sloping roof panels with the slot between them,
// the closed inner end, two brace rods) open only at its mouth; a beam joins the two trays under the pivot. The frame is
// four sloped legs (from the base bars up to the apex) and a crossbar overhead. Without these a ball flew through the trays.
const CELL_NEAR = 9.644 * IN;
const CELL_RIDGE_HALF_WIDTH = 0.57 * IN;
const CELL_ROOF_SLOPE = 0.6396;
const CELL_ROD_X = 9.655 * IN;
const CELL_ROD_ACROSS = 6.22 * IN;
const CELL_ROD_RADIUS = 0.185 * IN;
const TRAY_THICKNESS = 0.25 * IN;
/** Where the frame's legs meet the crossbar (robot repo: ESTIMATED just above the pivot). */
const FRAME_APEX_Z = 46 * IN;
const FRAME_LEG_HALF_THICKNESS = 0.5 * IN;

/** One HIVE bar's solids, tipped `angle` rad (+ raises the rear / +y CELL). Sim frame, metres. */
export function hiveBarSolids(alliance: Alliance, angle: number): FieldSolid[] {
  const origin: Vector3 = [(alliance === "red" ? -1 : 1) * HIVE_X, 0, HIVE_PIVOT_HEIGHT];
  const e = LOOSE_BALLS.trayRestitution;
  const w = CELL_HALF_WIDTH;
  const floor = CELL_FLOOR_OFFSET;
  const ridge = CELL_RIDGE_HEIGHT;
  const rh = CELL_RIDGE_HALF_WIDTH;
  const wallTop = ridge - CELL_ROOF_SLOPE * (w - rh);
  const t = TRAY_THICKNESS;
  const name = alliance + "-hive";
  const solids: FieldSolid[] = [
    makeBox(name + "-beam", -w, w, -CELL_NEAR, CELL_NEAR, floor - t, floor, angle, origin, e)
  ];
  for (const side of [1, -1]) {
    const cell = name + (side > 0 ? "-rear" : "-audience");
    const near = side > 0 ? CELL_NEAR : -CELL_MOUTH_DISTANCE;
    const far = side > 0 ? CELL_MOUTH_DISTANCE : -CELL_NEAR;
    const endLo = side > 0 ? near - t : far;
    const endHi = side > 0 ? near : far + t;
    solids.push(
      makeBox(cell + "-floor", -w - t, w + t, near, far, floor - t, floor, angle, origin, e),
      makeBox(cell + "-wall-left", -w - t, -w, near, far, floor, wallTop, angle, origin, e),
      makeBox(cell + "-wall-right", w, w + t, near, far, floor, wallTop, angle, origin, e),
      makePrism(
        cell + "-roof-left",
        "y",
        [
          [-w, wallTop],
          [-rh, ridge],
          [-rh, ridge + t],
          [-w, wallTop + t]
        ],
        near,
        far,
        angle,
        origin,
        e
      ),
      makePrism(
        cell + "-roof-right",
        "y",
        [
          [rh, ridge],
          [w, wallTop],
          [w, wallTop + t],
          [rh, ridge + t]
        ],
        near,
        far,
        angle,
        origin,
        e
      ),
      makePrism(
        cell + "-end",
        "y",
        [
          [-w, floor],
          [w, floor],
          [w, wallTop],
          [rh, ridge],
          [-rh, ridge],
          [-w, wallTop]
        ],
        endLo,
        endHi,
        angle,
        origin,
        e
      )
    );
    for (const x of [-CELL_ROD_X, CELL_ROD_X]) {
      solids.push(
        makeBox(
          cell + "-rod",
          x - CELL_ROD_RADIUS,
          x + CELL_ROD_RADIUS,
          near,
          far,
          CELL_ROD_ACROSS - CELL_ROD_RADIUS,
          CELL_ROD_ACROSS + CELL_ROD_RADIUS,
          angle,
          origin,
          e
        )
      );
    }
  }
  return solids;
}

/** The HIVE frame above its base bars (the bars themselves are `obstacles`): four sloped legs and the crossbar. */
export function hiveFrameSolids(): FieldSolid[] {
  const e = LOOSE_BALLS.trayRestitution;
  const legX = (FRAME_BAR_IN + FRAME_BAR_OUT) / 2;
  const h = FRAME_LEG_HALF_THICKNESS;
  const origin: Vector3 = [0, 0, 0];
  const solids: FieldSolid[] = [];
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      solids.push(
        makePrism(
          "frame-leg",
          "x",
          [
            [end * FRAME_FOOT_Y - h, 1 * IN],
            [end * FRAME_FOOT_Y + h, 1 * IN],
            [h, FRAME_APEX_Z],
            [-h, FRAME_APEX_Z]
          ],
          side * legX - h,
          side * legX + h,
          0,
          origin,
          e
        )
      );
    }
  }
  solids.push(makeBox("frame-crossbar", -legX, legX, -h, h, FRAME_APEX_Z - h, FRAME_APEX_Z + h, 0, origin, e));
  return solids;
}

/** Bar angle (rad, + raises the rear CELL) with this CELL facing up, fully tipped. */
export function hiveAngleFor(upCell: HiveCell): number {
  return upCell === "rear" ? HIVE_TILT : -HIVE_TILT;
}

const solidsCache = new Map<string, FieldSolid[]>();

/** Both HIVEs and the frame at these bar angles (rad, + raises the rear CELL). Shared: don't change the result. */
export function hiveSolids(angles: { red: number; blue: number }): FieldSolid[] {
  const key = angles.red.toFixed(4) + "," + angles.blue.toFixed(4);
  let solids = solidsCache.get(key);
  if (solids === undefined) {
    solids = [...hiveBarSolids("red", angles.red), ...hiveBarSolids("blue", angles.blue), ...hiveFrameSolids()];
    if (solidsCache.size > 200) solidsCache.clear();
    solidsCache.set(key, solids);
  }
  return solids;
}

/**
 * Bar angles for a shot at `alliance`'s `upCell`: that HIVE fully tipped that way, the other at `angles` when given (the
 * Drive Competition's live bars) or else where the match starts it (red audience CELL up, blue rear CELL up).
 */
export function hiveAnglesForShot(
  alliance: Alliance,
  upCell: HiveCell,
  angles?: { red: number; blue: number }
): { red: number; blue: number } {
  const out = angles !== undefined ? { ...angles } : { red: -HIVE_TILT, blue: HIVE_TILT };
  if (angles === undefined) out[alliance] = hiveAngleFor(upCell);
  return out;
}

function flower(id: string, x: number, y: number): PresetTarget {
  return {
    id,
    name: "FLOWER",
    alliance: "red",
    kind: "place",
    x,
    y,
    // Top opening ~4 in diameter, ~21.5 in above the TILES (9.7)
    z: 21.5 * IN,
    sizeX: 4 * IN,
    sizeY: 4 * IN,
    depth: 2 * IN,
    requireDescending: true
  };
}

const HALF = FIELD_HALF_IN * IN;
/** Wall to pose point for a robot backed against its wall (the back plate touching it). */
const START_BACK = (DRIVETRAIN.lengthIn / 2 - DRIVETRAIN.frameCenterAheadIn + 0.15) * IN;
const FLOWER_INSET = 2.629 * IN; // wall to the FLOWER's axis, from the field CAD

// HIVE frame base bars and FLOWER feet: the solid parts a robot can't drive through, from the robot repo's BioBuzzField
// (FRAME_BAR_IN/OUT, FRAME_FOOT_Y, FLOWER_ALONG, FLOWER_FOOT_*). The frame is two floor bars joined by sloped legs and a
// crossbar high overhead, so a robot can drive between the bars (under the HIVEs) but not across them.
const FRAME_BAR_IN = 24 * IN;
const FRAME_BAR_OUT = 25 * IN;
const FRAME_FOOT_Y = 19.4 * IN;
const FRAME_HX = FRAME_BAR_IN;
const FRAME_HY = FRAME_FOOT_Y;
const FLOWER_ALONG = 23.392 * IN;
const FLOWER_FOOT_ALONG = 5.951 * IN;
const FLOWER_FOOT_DEEP = 5.013 * IN;
const FLOWER_HEIGHT = 22 * IN;

function bar(id: string, minX: number, maxX: number): PresetObstacle {
  return { id, name: "HIVE frame bar", minX, maxX, minY: -FRAME_FOOT_Y, maxY: FRAME_FOOT_Y, height: 1 * IN };
}

/** The box a FLOWER's foot fills against its wall. `wallX` / `wallY` is the wall it sits on (+-1 on one axis). */
function flowerFoot(id: string, wallX: number, wallY: number, along: number): PresetObstacle {
  const half = FLOWER_FOOT_ALONG / 2;
  if (wallX !== 0) {
    const wall = wallX * HALF;
    const inner = wall - wallX * FLOWER_FOOT_DEEP;
    return {
      id,
      name: "FLOWER foot",
      minX: Math.min(wall, inner),
      maxX: Math.max(wall, inner),
      minY: along - half,
      maxY: along + half,
      height: FLOWER_HEIGHT
    };
  }
  const wall = wallY * HALF;
  const inner = wall - wallY * FLOWER_FOOT_DEEP;
  return {
    id,
    name: "FLOWER foot",
    minX: along - half,
    maxX: along + half,
    minY: Math.min(wall, inner),
    maxY: Math.max(wall, inner),
    height: FLOWER_HEIGHT
  };
}

export const BIOBUZZ: GamePreset = {
  id: "biobuzz",
  name: "BIOBUZZ",
  season: "2026-2027",
  source: "FTC BIOBUZZ Competition Manual TU10 (Sections 9.2-9.8; Figures 9-2, 9-4, 9-9, 9-10)",
  // Not in the manual: height of the am-0481 perimeter kit
  wallHeight: 12 * IN,
  pieces: [
    // Perforated polyethylene ball (Gopher ResisDent). Mass/drag/bounce come from RobotConstants.ts (GAME_PIECES):
    // weigh and film real pieces and put the numbers there.
    {
      id: "pollen",
      name: "POLLEN (2.8 in, yellow)",
      color: "#f2c94c",
      diameterM: GAME_PIECES.pollen.diameterIn * IN,
      massKg: GAME_PIECES.pollen.massGrams / 1000,
      dragCoefficient: GAME_PIECES.pollen.dragCoefficient,
      magnusScale: GAME_PIECES.pollen.magnusScale,
      restitution: GAME_PIECES.pollen.restitution
    },
    {
      id: "nectar",
      name: "NECTAR (3.6 in, alliance color)",
      color: "#e5484d",
      diameterM: GAME_PIECES.nectar.diameterIn * IN,
      massKg: GAME_PIECES.nectar.massGrams / 1000,
      dragCoefficient: GAME_PIECES.nectar.dragCoefficient,
      magnusScale: GAME_PIECES.nectar.magnusScale,
      restitution: GAME_PIECES.nectar.restitution
    }
  ],
  cells: [cell("red", "rear"), cell("red", "audience"), cell("blue", "rear"), cell("blue", "audience")],
  // One FLOWER on each wall, near the tile seam 2 tiles from the corner (Fig 9-2 / 9-4), rotationally symmetric
  flowers: [
    flower("flower-rear", -FLOWER_ALONG, HALF - FLOWER_INSET),
    flower("flower-blue", HALF - FLOWER_INSET, FLOWER_ALONG),
    flower("flower-audience", FLOWER_ALONG, -HALF + FLOWER_INSET),
    flower("flower-red", -HALF + FLOWER_INSET, -FLOWER_ALONG)
  ],
  zones: [
    // LOADING ZONE: ~23 in x 11 in against the alliance's wall (Fig 9-2, 9-3)
    {
      id: "lz-red",
      name: "Red LOADING ZONE",
      alliance: "red",
      kind: "loading",
      minX: -HALF,
      maxX: -HALF + 11 * IN,
      minY: 24 * IN,
      maxY: 47 * IN
    },
    {
      id: "lz-blue",
      name: "Blue LOADING ZONE",
      alliance: "blue",
      kind: "loading",
      minX: HALF - 11 * IN,
      maxX: HALF,
      minY: -47 * IN,
      maxY: -24 * IN
    },
    // GARDEN: ~23 in x 2 in strip in opposite corners (red: audience-left, blue: rear-right)
    {
      id: "garden-red",
      name: "Red GARDEN",
      alliance: "red",
      kind: "garden",
      minX: -HALF,
      maxX: -HALF + 23 * IN,
      minY: -HALF,
      maxY: -HALF + 2 * IN
    },
    {
      id: "garden-blue",
      name: "Blue GARDEN",
      alliance: "blue",
      kind: "garden",
      minX: HALF - 23 * IN,
      maxX: HALF,
      minY: HALF - 2 * IN,
      maxY: HALF
    },
    // ALLIANCE AREA: ~97 in wide x 54 in deep outside the alliance wall (9.3, Fig 9-6)
    {
      id: "aa-red",
      name: "Red ALLIANCE AREA",
      alliance: "red",
      kind: "alliance-area",
      minX: -HALF - 54 * IN,
      maxX: -HALF,
      minY: -48.5 * IN,
      maxY: 48.5 * IN
    },
    {
      id: "aa-blue",
      name: "Blue ALLIANCE AREA",
      alliance: "blue",
      kind: "alliance-area",
      minX: HALF,
      maxX: HALF + 54 * IN,
      minY: -48.5 * IN,
      maxY: 48.5 * IN
    }
  ],
  obstacles: [
    bar("frame-bar-red", -FRAME_BAR_OUT, -FRAME_BAR_IN),
    bar("frame-bar-blue", FRAME_BAR_IN, FRAME_BAR_OUT),
    // Same four FLOWERs as the field: red wall (-x), rear wall (+y), blue wall (+x), audience wall (-y)
    flowerFoot("flower-red-foot", -1, 0, -FLOWER_ALONG),
    flowerFoot("flower-rear-foot", 0, 1, -FLOWER_ALONG),
    flowerFoot("flower-blue-foot", 1, 0, FLOWER_ALONG),
    flowerFoot("flower-audience-foot", 0, -1, FLOWER_ALONG)
  ],
  frame: { minX: -FRAME_HX, maxX: FRAME_HX, minY: -FRAME_HY, maxY: FRAME_HY },
  hives: [
    { alliance: "red", x: -HIVE_X, y: 0 },
    { alliance: "blue", x: HIVE_X, y: 0 }
  ],
  // Start touching your own wall, on your side, outside the LOADING ZONE (G304)
  starts: {
    red: { x: -HALF + START_BACK, y: -12 * IN, headingDeg: 0 },
    blue: { x: HALF - START_BACK, y: 12 * IN, headingDeg: 180 }
  },
  estimates: [
    "POLLEN / NECTAR mass, drag, Magnus and bounce (not in the manual: weigh and film real pieces)",
    "Perimeter wall height (12 in, from the am-0481 kit)",
    "CELL opening footprint (from figures)"
  ]
};

export const GAME_PRESETS: GamePreset[] = [BIOBUZZ];

export function getGamePreset(id: string): GamePreset | null {
  return GAME_PRESETS.find((p) => p.id === id) ?? null;
}

/** The launch target for an alliance given which CELL of its HIVE is facing up. */
export function upwardCell(preset: GamePreset, alliance: Alliance, up: HiveCell): PresetTarget {
  return preset.cells.find((c) => c.alliance === alliance && c.hiveCell === up)!;
}

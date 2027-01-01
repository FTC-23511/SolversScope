// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Splits a robot CAD (.glb) into the frame and its moving parts, so the Drive Sim can turn each part with the motor that turns
 * it. The person clicks the pieces that belong to each part (src/hub/cadPartPicker.ts); a new robot is saved next to the
 * original: model.glb without them, model_0.glb, model_1.glb... with only them.
 */

import fs from "fs";
import path from "path";
import { getUserAssetsPath } from "./assetLoader";
import { readGlb, splitGlb } from "./glbSplit";

/**
 * Makes "<robot> (moving parts)" from an installed robot and returns its name.
 * @param modelPath the robot asset's model.glb (percent-encoded, as in the assets list)
 */
export function splitRobotCad(robot: string, modelPath: string, parts: { name: string; nodes: number[] }[]): string {
  const file = decodeURIComponent(modelPath);
  const config = JSON.parse(fs.readFileSync(path.join(path.dirname(file), "config.json"), "utf-8"));
  const source = readGlb(fs.readFileSync(file));
  const split = splitGlb(source, parts);
  const position: [number, number, number] = config.position ?? [0, 0, 0];

  const name = robot + " (moving parts)";
  const target = path.join(getUserAssetsPath(), "Robot_" + name.replace(/[^A-Za-z0-9_-]+/g, "_"));
  const write = target + ".new";
  fs.rmSync(write, { recursive: true, force: true });
  fs.mkdirSync(write, { recursive: true });
  fs.writeFileSync(path.join(write, "model.glb"), split.frame);
  split.parts.forEach((part, k) => fs.writeFileSync(path.join(write, "model_" + k + ".glb"), part));
  fs.writeFileSync(
    path.join(write, "config.json"),
    JSON.stringify(
      {
        ...config,
        name,
        // Each part stays where it is in the CAD; the Drive Sim turns it about its own pivot from there
        components: parts.map(() => ({ zeroedRotations: config.rotations ?? [], zeroedPosition: position })),
        splitFrom: robot,
        partNames: parts.map((p) => p.name),
        partNodes: parts.map((p) => p.nodes)
      },
      null,
      2
    )
  );
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(write, target);
  return name;
}

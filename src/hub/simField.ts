// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * The auto sim's 3D Field view for the Drive Sim: the 3D Field tab of www/layouts/biobuzz-sim.json (same field, pieces, HIVE
 * models and graphics) with its sources pointed at this sim's own log keys, and the robot drawn with the chosen CAD.
 */

import TabType from "../shared/TabType";
import { SIM_LAYOUT_URL, TIPPING_FIELD_ID, isHiveModel } from "./simLayout";

type SourceState = { logKey: string; type?: string; options?: Record<string, string> } & Record<string, unknown>;
export type LayoutTab = { sources?: SourceState[] } & Record<string, unknown>;

export async function loadLayoutField(): Promise<LayoutTab | null> {
  try {
    const layout = await (await fetch(SIM_LAYOUT_URL)).json();
    const tabs = layout.hubs?.[0]?.state?.tabs?.tabs as { type: number; controller?: LayoutTab }[] | undefined;
    return tabs?.find((tab) => tab.type === TabType.Field3d)?.controller ?? null;
  } catch (error) {
    console.error("Drive Sim: could not load the sim layout", error);
    return null;
  }
}

/** The robot CAD that will be drawn: the one picked if installed, else the layout's team CAD, else any FTC robot. */
export function chooseRobotModel(wanted: string, layout: LayoutTab | null): string {
  const robots = (window.assets?.robots ?? []).filter((r) => !isHiveModel(r.name));
  const has = (name: string | undefined) => name !== undefined && robots.some((r) => r.name === name);
  if (wanted !== "" && has(wanted)) return wanted;
  const team = layout?.sources?.find((s) => s.logKey === "RealOutputs/Field/Robot")?.options?.model;
  if (has(team)) return team!;
  const ftc = robots.filter((r) => r.isFTC);
  return (ftc.find((r) => r.name === "Drive Base") ?? ftc[0] ?? robots[0])?.name ?? "";
}

/** State for a Field3dController that draws the sim logged under `prefix`. */
export function simFieldState(layout: LayoutTab | null, prefix: string, model: string, parts: number) {
  const names = ["Pollen", "HeldPollen", "NectarRed", "NectarBlue", "HiveRed", "HiveBlue", "LastShot"];
  const fields = window.assets?.field3ds ?? [];
  const tipping = fields.some((field) => field.id === TIPPING_FIELD_ID);
  const sources: SourceState[] = [];
  for (const source of layout?.sources ?? []) {
    const name = source.logKey.replace("RealOutputs/Field/", "");
    if (name === "Robot") {
      sources.push({ ...source, logKey: prefix + "/Pose", options: { ...source.options, model } });
      // Component sources belong right after their robot
      for (let i = 0; i < parts; i++) {
        sources.push({
          type: "component",
          logKey: prefix + "/Components/" + i,
          logType: "Pose3d",
          visible: true,
          options: {}
        });
      }
    } else if (names.includes(name) && (tipping || !name.startsWith("Hive"))) {
      sources.push({ ...source, logKey: prefix + "/Field/" + name });
    }
  }
  const year = (id: string) => Number(/(20\d{2})/.exec(id)?.[1] ?? -1);
  const newest = fields.filter((f) => f.isFTC).sort((a, b) => year(b.id) - year(a.id))[0]?.id;
  const game = tipping ? TIPPING_FIELD_ID : newest;
  return {
    state: { ...layout, sources, ...(game !== undefined ? { game } : {}) },
    notice:
      tipping || fields.length === 0
        ? null
        : "Tipping field not installed: HIVEs won't tip on screen (the sim still weighs them)."
  };
}

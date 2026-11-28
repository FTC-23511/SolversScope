// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
// http://github.com/Mechanical-Advantage
//
// Use of this source code is governed by a BSD
// license that can be found in the LICENSE file
// at the root directory of this project.

import Field3dRenderer, { Field3dRendererCommand } from "./Field3dRenderer";
import TabRenderer from "./TabRenderer";

export type CameraPovRendererCommand = { field: Field3dRendererCommand };

/** The 3D field seen through a camera mounted on the robot (the camera comes in the command's `povCamera`). */
export default class CameraPovRenderer implements TabRenderer {
  private renderer: Field3dRenderer | null = null;

  constructor(root: HTMLElement) {
    const template = document.getElementById("renderer3");
    if (template === null) return;
    const view = template.cloneNode(true) as HTMLElement;
    view.removeAttribute("id");
    view.className = "camerapov-view";
    root.appendChild(view);
    this.renderer = new Field3dRenderer(view);
  }

  saveState(): unknown {
    return this.renderer?.saveState() ?? null;
  }

  restoreState(state: unknown): void {
    this.renderer?.restoreState(state);
  }

  getAspectRatio(): number | null {
    return null;
  }

  render(command: CameraPovRendererCommand): void {
    if (command === null || command === undefined || command.field === undefined) return;
    this.renderer?.render(command.field);
  }
}

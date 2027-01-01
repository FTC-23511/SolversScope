// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Floating RED / BLUE tags above robots in the 3D field (Drive Competition matches), like the alliance flags on a real robot.
 *
 * Each tag is a sprite: a rounded pill in the alliance colour with the word in white and a small pointer down to the
 * robot. It keeps the same size on screen however far the camera is (so a robot across the field is still easy to read,
 * and one right in front of the camera doesn't get a giant tag), draws over the HIVE frame so it is never lost behind
 * it, and is slightly see-through so it doesn't cover the action. Your own robot's tag has a white outline.
 */

import * as THREE from "three";

export type AllianceTag = {
  /** Robot position in the field's log frame (m); the tag floats above it. */
  translation: [number, number, number];
  alliance: "red" | "blue";
  /** This player's own robot (outlined). */
  me: boolean;
};

/** Height of the tag above the tiles (m): above a 29 in robot. */
const TAG_HEIGHT = 0.86;
/** Tag height as a fraction of the view's height factor (sizeAttenuation off: ~3% of the screen with the usual FOV). */
const SCREEN_HEIGHT = 0.032;
const CANVAS_W = 192;
const CANVAS_H = 84;

function makeTexture(alliance: "red" | "blue", me: boolean): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext("2d")!;
  const fill = alliance === "red" ? "#e5484d" : "#3b82f6";
  const pillH = 60;
  const r = pillH / 2;
  const x0 = 6;
  const x1 = CANVAS_W - 6;
  const y0 = 4;
  // Pill + pointer
  ctx.beginPath();
  ctx.moveTo(x0 + r, y0);
  ctx.lineTo(x1 - r, y0);
  ctx.arc(x1 - r, y0 + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(CANVAS_W / 2 + 11, y0 + pillH);
  ctx.lineTo(CANVAS_W / 2, CANVAS_H - 3);
  ctx.lineTo(CANVAS_W / 2 - 11, y0 + pillH);
  ctx.lineTo(x0 + r, y0 + pillH);
  ctx.arc(x0 + r, y0 + r, r, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = me ? 6 : 3;
  ctx.strokeStyle = me ? "#ffffff" : "rgba(0,0,0,0.45)";
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 38px 'Orbitron', 'Inter Variable', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(alliance === "red" ? "RED" : "BLUE", CANVAS_W / 2, y0 + pillH / 2 + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export default class AllianceTags {
  readonly group = new THREE.Group();
  private sprites: THREE.Sprite[] = [];
  private materials = new Map<string, THREE.SpriteMaterial>();

  private material(alliance: "red" | "blue", me: boolean): THREE.SpriteMaterial {
    const key = alliance + (me ? ":me" : "");
    let material = this.materials.get(key);
    if (material === undefined) {
      material = new THREE.SpriteMaterial({
        map: makeTexture(alliance, me),
        transparent: true,
        opacity: 0.88,
        depthTest: false,
        depthWrite: false,
        sizeAttenuation: false,
        fog: false
      });
      this.materials.set(key, material);
    }
    return material;
  }

  update(tags: AllianceTag[]) {
    while (this.sprites.length < tags.length) {
      const sprite = new THREE.Sprite(this.material("red", false));
      sprite.center.set(0.5, 0); // anchored at the pointer's tip
      sprite.renderOrder = 1000;
      sprite.scale.set((SCREEN_HEIGHT * CANVAS_W) / CANVAS_H, SCREEN_HEIGHT, 1);
      this.sprites.push(sprite);
      this.group.add(sprite);
    }
    this.sprites.forEach((sprite, i) => {
      const tag = tags[i];
      sprite.visible = tag !== undefined;
      if (tag === undefined) return;
      sprite.material = this.material(tag.alliance, tag.me);
      sprite.position.set(tag.translation[0], tag.translation[1], TAG_HEIGHT);
    });
  }
}

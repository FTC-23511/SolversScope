// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * "Choose moving parts": shows the robot's CAD and lets you click the pieces that move. The main process then splits the .glb
 * (src/main/electron/cadParts.ts), so the Drive Sim can turn those pieces with their motors.
 */

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { rotationSequenceToQuaternion } from "../shared/geometry";
import type { Config3dRobot } from "../shared/SolversScopeAssets";

export type CadPart = { name: string; nodes: number[] };

const COLORS = ["#f2ce00", "#3b82f6", "#e5484d", "#30a46c", "#c65cd6", "#f2994a", "#3cc8c8", "#9aa0a6"];

/** @param done called with a part's number and middle (inches, robot frame) once the parts are saved */
export function openCadPartPicker(
  robot: Config3dRobot,
  start: CadPart[],
  done: (parts: CadPart[], middles: [number, number, number][]) => void
) {
  const parts: CadPart[] =
    start.length > 0 ? start.map((p) => ({ name: p.name, nodes: [...p.nodes] })) : [{ name: "Part 1", nodes: [] }];
  let active = 0;
  const backdrop = document.createElement("div");
  backdrop.className = "runpicker-backdrop";
  backdrop.innerHTML =
    '<div class="runpicker cadpicker" role="dialog" aria-label="Choose moving parts">' +
    '<div class="runpicker-header"><div class="runpicker-titles"><div class="runpicker-title">Choose moving parts</div>' +
    '<div class="runpicker-subtitle">Click a part on the right, then click its pieces on the robot. Drag to look around, scroll to zoom.</div></div>' +
    '<button type="button" class="runpicker-close" title="Close">✕</button></div>' +
    '<div class="cadpicker-body"><div class="cadpicker-view"><div class="cadpicker-status">Loading the CAD…</div></div>' +
    '<div class="cadpicker-side"><div class="cadpicker-parts"></div><div class="robotsim-buttons"><button type="button" class="add">+ Another moving part</button></div>' +
    '<label class="group"><input type="checkbox" checked /> Click picks the whole sub-assembly</label><div class="hover"></div>' +
    '<div class="robotsim-buttons"><button type="button" class="save primary">Save moving parts</button></div></div></div></div>';
  document.body.appendChild(backdrop);
  const q = <T extends HTMLElement>(selector: string) => backdrop.querySelector(selector) as T;
  const view = q<HTMLElement>(".cadpicker-view");
  const status = q<HTMLElement>(".cadpicker-status");
  const whole = q<HTMLInputElement>(".group input");

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  view.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#17150f");
  scene.add(new THREE.HemisphereLight("#ffffff", "#665f4c", 2.5));
  const sun = new THREE.DirectionalLight("#ffffff", 2);
  sun.position.set(1, -1, 2);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.005, 20);
  camera.up.set(0, 0, 1);
  camera.position.set(0.7, -0.7, 0.6);
  const controls = new OrbitControls(camera, renderer.domElement);

  const meshes: THREE.Mesh[] = [];
  const nodeOf = new Map<THREE.Object3D, number>();
  const originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  const paints = COLORS.map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
  let root: THREE.Object3D | null = null;
  let running = true;

  const close = () => {
    running = false;
    controls.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    backdrop.remove();
  };
  q(".runpicker-close").addEventListener("click", close);

  /** The part a mesh belongs to, from its own node or any it sits in. */
  const partOf = (mesh: THREE.Object3D): number => {
    for (let o: THREE.Object3D | null = mesh; o !== null; o = o.parent) {
      const node = nodeOf.get(o);
      if (node !== undefined) {
        const k = parts.findIndex((p) => p.nodes.includes(node));
        if (k >= 0) return k;
      }
    }
    return -1;
  };
  const paint = () => {
    for (const mesh of meshes) {
      const k = partOf(mesh);
      mesh.material = k < 0 ? originals.get(mesh)! : paints[k % paints.length];
    }
    const list = q(".cadpicker-parts");
    list.replaceChildren();
    parts.forEach((part, k) => {
      const row = document.createElement("div");
      row.className = "part" + (k === active ? " active" : "");
      const swatch = document.createElement("span");
      swatch.style.background = COLORS[k % COLORS.length];
      const name = document.createElement("input");
      name.type = "text";
      name.value = part.name;
      name.addEventListener("focus", () => {
        active = k;
        list.querySelectorAll(".part").forEach((r, i) => r.classList.toggle("active", i === k));
      });
      name.addEventListener("input", () => (part.name = name.value));
      const count = document.createElement("small");
      count.textContent = part.nodes.length + (part.nodes.length === 1 ? " piece" : " pieces");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "✕";
      remove.title = "Remove this part";
      remove.addEventListener("click", (event) => {
        event.stopPropagation();
        parts.splice(k, 1);
        active = Math.max(0, Math.min(active, parts.length - 1));
        paint();
      });
      row.append(swatch, name, count, remove);
      row.addEventListener("click", () => {
        if (active === k) return;
        active = k;
        paint();
      });
      list.appendChild(row);
    });
  };
  q(".add").addEventListener("click", () => {
    parts.push({ name: "Part " + (parts.length + 1), nodes: [] });
    active = parts.length - 1;
    paint();
  });

  const pick = (event: PointerEvent): THREE.Object3D | null => {
    const box = renderer.domElement.getBoundingClientRect();
    const at = new THREE.Vector2(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      1 - ((event.clientY - box.top) / box.height) * 2
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(at, camera);
    let object: THREE.Object3D | null = ray.intersectObjects(meshes, false)[0]?.object ?? null;
    while (object !== null && !nodeOf.has(object)) object = object.parent;
    if (object === null) return null;
    if (whole.checked) {
      // The highest assembly that isn't most of the robot: what holds a gear also holds its screws
      let best = object;
      for (let o = object.parent; o !== null && o !== root; o = o.parent) {
        let inside = 0;
        o.traverse((c) => (inside += Number((c as THREE.Mesh).isMesh === true)));
        if (nodeOf.has(o) && inside <= meshes.length / 4) best = o;
      }
      return best;
    }
    return object;
  };
  let down: [number, number] = [0, 0];
  renderer.domElement.addEventListener("pointerdown", (event) => (down = [event.clientX, event.clientY]));
  renderer.domElement.addEventListener("pointermove", (event) => {
    if (event.buttons === 0) q(".hover").textContent = pick(event)?.userData.name ?? pick(event)?.name ?? "";
  });
  renderer.domElement.addEventListener("pointerup", (event) => {
    if (Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 4 || parts.length === 0) return;
    const object = pick(event);
    if (object === null) return;
    const inside = new Set<number>();
    object.traverse((o) => nodeOf.has(o) && inside.add(nodeOf.get(o)!));
    const had = partOf(object) === active;
    if (had) {
      // Clicking it again takes it out, whichever assembly it was picked with
      for (let o: THREE.Object3D | null = object; o !== null; o = o.parent)
        if (nodeOf.has(o)) inside.add(nodeOf.get(o)!);
    }
    for (const part of parts) part.nodes = part.nodes.filter((n) => !inside.has(n));
    if (!had) parts[active].nodes.push(nodeOf.get(object)!);
    paint();
  });

  q(".save").addEventListener("click", () => {
    const kept = parts.filter((p) => p.nodes.length > 0);
    if (kept.length === 0) {
      status.hidden = false;
      status.textContent = "Click the pieces that move first.";
      return;
    }
    const middles = kept.map((part) => {
      const box = new THREE.Box3();
      root?.traverse((o) => nodeOf.has(o) && part.nodes.includes(nodeOf.get(o)!) && box.expandByObject(o));
      const c = box.getCenter(new THREE.Vector3());
      return [c.x, c.y, c.z].map((v) => Math.round((v / 0.0254) * 100) / 100) as [number, number, number];
    });
    close();
    done(kept, middles);
  });

  new GLTFLoader().loadAsync(robot.path).then(
    (gltf) => {
      if (!running) return;
      root = gltf.scene;
      root.quaternion.copy(rotationSequenceToQuaternion(robot.rotations));
      root.position.set(...robot.position);
      gltf.scene.traverse((o) => {
        const node = gltf.parser.associations.get(o)?.nodes;
        if (node !== undefined) nodeOf.set(o, node);
        if ((o as THREE.Mesh).isMesh) {
          meshes.push(o as THREE.Mesh);
          originals.set(o as THREE.Mesh, (o as THREE.Mesh).material);
        }
      });
      scene.add(root);
      root.updateMatrixWorld(true);
      controls.target.copy(new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3()));
      const pieces = new Set(meshes.map((m) => nodeOf.get(m) ?? nodeOf.get(m.parent!))).size;
      status.hidden = pieces > 1;
      status.textContent =
        "This CAD is one solid piece, so nothing in it can move by itself. Export it from your CAD program as an assembly (separate parts).";
      paint();
    },
    (error) => (status.textContent = "Couldn't open this CAD: " + String(error))
  );
  paint();
  const frame = () => {
    if (!running) return;
    const w = view.clientWidth;
    const h = view.clientHeight;
    const size = renderer.getSize(new THREE.Vector2());
    if (w > 0 && h > 0 && (size.x !== w || size.y !== h)) {
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  };
  frame();
}

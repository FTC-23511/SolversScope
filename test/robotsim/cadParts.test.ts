// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Checks that splitting a robot CAD into moving parts loses nothing and moves nothing (npm run test:cad). */

import crypto from "crypto";
import fs from "fs";
import * as THREE from "three";
import { GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Glb, readGlb, splitGlb, subsetGlb } from "../../src/main/electron/glbSplit";

let failures = 0;
function check(name: string, ok: boolean, info = "") {
  console.log((ok ? "PASS " : "FAIL ") + name + (info === "" ? "" : "  " + info));
  if (!ok) failures++;
}

(globalThis as any).self ??= globalThis;
const load = (data: Buffer): Promise<GLTF> =>
  new Promise((resolve, reject) => new GLTFLoader().parse(new Uint8Array(data).buffer, "", resolve, reject));

/** Every mesh as a hash of where its corners are in the world, its triangles and its color. */
async function meshes(data: Buffer): Promise<string[]> {
  const { scene } = await load(data);
  scene.updateMatrixWorld(true);
  const out: string[] = [];
  const p = new THREE.Vector3();
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const at = mesh.geometry.attributes.position;
    const hash = crypto.createHash("sha1");
    const world = new Float64Array(at.count * 3);
    for (let i = 0; i < at.count; i++)
      p.fromBufferAttribute(at, i)
        .applyMatrix4(mesh.matrixWorld)
        .toArray(world, i * 3);
    hash.update(world);
    if (mesh.geometry.index !== null) hash.update(Uint32Array.from(mesh.geometry.index.array));
    hash.update((mesh.material as THREE.MeshStandardMaterial).color.getHexString());
    out.push(hash.digest("hex"));
  });
  return out.sort();
}

/** Every index in the file points at something, and all data lies inside the file. */
function sound(data: Buffer): boolean {
  const { json: j, bin } = readGlb(data);
  const has = (list: string, i: number | undefined) => i === undefined || (j[list] ?? [])[i] !== undefined;
  const prims = (j.meshes ?? []).flatMap((m: any) => m.primitives);
  return (
    data.readUInt32LE(8) === data.length &&
    (j.scenes ?? []).every((s: any) => s.nodes.every((n: number) => has("nodes", n))) &&
    (j.nodes ?? []).every(
      (n: any) => has("meshes", n.mesh) && (n.children ?? []).every((c: number) => has("nodes", c))
    ) &&
    prims.every(
      (p: any) =>
        has("materials", p.material) &&
        has("accessors", p.indices) &&
        Object.values<number>(p.attributes).every((a) => has("accessors", a))
    ) &&
    (j.accessors ?? []).every((a: any) => has("bufferViews", a.bufferView)) &&
    (j.bufferViews ?? []).every((v: any) => v.byteOffset % 4 === 0 && v.byteOffset + v.byteLength <= bin.length)
  );
}

async function splits(name: string, source: Glb, parts: { nodes: number[] }[], whole: Buffer) {
  const begin = Date.now();
  const result = splitGlb(source, parts);
  const took = Date.now() - begin;
  const files = [result.frame, ...result.parts];
  const before = await meshes(whole);
  const after = (await Promise.all(files.map(meshes))).flat();
  check(
    name + ": every mesh is in exactly one file, unmoved",
    before.join() === after.sort().join(),
    before.length + " meshes in, " + after.length + " out"
  );
  check(name + ": all files are sound", files.every(sound));
  check(
    name + ": files hold only what they need",
    // (tiny files are mostly their list of contents; a shape used in two parts is in both files)
    whole.length < 20000 ||
      (result.frame.length < whole.length * 1.01 && result.parts.every((f) => f.length < whole.length / 2)),
    files.map((f) => Math.round(f.length / 1024)).join(" + ") +
      " KB from " +
      Math.round(whole.length / 1024) +
      " KB, " +
      took +
      " ms"
  );
}

/** Three triangles nested under turned, moved and scaled nodes; two share one mesh, one has a texture in the file. */
function synthetic(): Buffer {
  const positions = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const other = Buffer.from(new Float32Array([0, 0, 0, 0, 2, 0, 0, 0, 3]).buffer);
  const image = Buffer.from([1, 2, 3, 4, 5]);
  const bin = Buffer.concat([positions, other, image, Buffer.alloc(3)]);
  const accessor = (bufferView: number, max: number[]) => ({
    bufferView,
    componentType: 5126,
    count: 3,
    type: "VEC3",
    min: [0, 0, 0],
    max
  });
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: "robot", children: [1, 4], translation: [1, 2, 3] },
      { name: "turret", children: [2, 3], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [2, 2, 2] },
      { name: "hood", mesh: 0, translation: [0, 0.5, 0] },
      { name: "gear", mesh: 1 },
      { name: "frame", mesh: 0, matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1] }
    ],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0 }, material: 1 }] },
      { primitives: [{ attributes: { POSITION: 1 }, material: 0 }] }
    ],
    materials: [
      { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } },
      { pbrMetallicRoughness: { baseColorFactor: [0, 1, 0, 1] } }
    ],
    accessors: [accessor(0, [1, 1, 0]), accessor(1, [0, 2, 3])],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 36 },
      { buffer: 0, byteOffset: 72, byteLength: 5 }
    ],
    images: [{ bufferView: 2, mimeType: "image/png" }],
    textures: [{ source: 0 }],
    buffers: [{ byteLength: 80 }]
  };
  return subsetGlb({ json, bin }, () => true);
}

{
  const whole = synthetic();
  const source = readGlb(whole);
  check("unused pictures are dropped", source.json.images === undefined && source.json.bufferViews.length === 2);
  await splits("nested CAD", source, [{ nodes: [1] }], whole);
  // A piece inside another part's assembly: whichever order they were made in
  for (const parts of [
    [{ nodes: [1] }, { nodes: [2] }],
    [{ nodes: [2] }, { nodes: [1] }]
  ]) {
    const inner = parts.findIndex((p) => p.nodes[0] === 2);
    const result = splitGlb(source, parts);
    const counts = await Promise.all(result.parts.map((p) => meshes(p).then((m) => m.length)));
    check(
      "a hood inside the turret's assembly stays its own part",
      counts[0] === 1 && counts[1] === 1 && readGlb(result.parts[inner]).json.nodes.at(-1).name === "hood",
      counts.join(" + ")
    );
  }
  // Two meshes' data woven together in one view, as some exporters write it
  const woven: Glb = JSON.parse(JSON.stringify({ json: source.json, bin: null }));
  woven.bin = Buffer.alloc(72);
  for (let i = 0; i < 3; i++) {
    source.bin.copy(
      woven.bin,
      i * 24,
      source.json.bufferViews[0].byteOffset + i * 12,
      source.json.bufferViews[0].byteOffset + i * 12 + 12
    );
    source.bin.copy(
      woven.bin,
      i * 24 + 12,
      source.json.bufferViews[1].byteOffset + i * 12,
      source.json.bufferViews[1].byteOffset + i * 12 + 12
    );
  }
  woven.json.bufferViews = [{ buffer: 0, byteLength: 72, byteStride: 24 }];
  woven.json.accessors.forEach((a: any, i: number) => Object.assign(a, { bufferView: 0, byteOffset: i * 12 }));
  const unwoven = splitGlb(woven, [{ nodes: [3] }]);
  const got = (await Promise.all([unwoven.frame, ...unwoven.parts].map(meshes))).flat().sort();
  check("woven vertex data comes apart correctly", got.join() === (await meshes(whole)).join());
  const untouched = JSON.stringify(source.json);
  splitGlb(source, [{ nodes: [1] }]);
  check("splitting leaves the original alone", JSON.stringify(source.json) === untouched);
  let message = "";
  try {
    readGlb(Buffer.from("this is not a model at all"));
  } catch (error) {
    message = String(error);
  }
  check("a file that isn't a .glb is refused", message.includes(".glb"));
}

// The robots installed on this computer (FIRST's CAD isn't in the repo, so some may be missing)
for (const robot of ["Robot_FTCDriveBaseV2", "Robot_FTCSimpleDriveBase", "Robot_BioBuzzHiveRed"]) {
  const file = ["bundledAssets", "lite/static/bundledAssets"]
    .map((d) => d + "/" + robot + "/model.glb")
    .find((f) => fs.existsSync(f));
  if (file === undefined) {
    console.log("SKIP " + robot + " (not on this computer)");
    continue;
  }
  const whole = fs.readFileSync(file);
  const source = readGlb(whole);
  const nodes: any[] = source.json.nodes;
  const assembly = nodes
    .map((n, i) => ({ i, kids: n.children?.length ?? 0 }))
    .filter((n) => n.kids > 1 && n.kids < nodes.length / 4);
  const leaf = nodes.map((n, i) => (n.mesh !== undefined ? i : -1)).filter((i) => i >= 0);
  const parts = [
    { nodes: [assembly.length > 0 ? assembly[Math.floor(assembly.length / 2)].i : leaf[0]] },
    { nodes: leaf.slice(-3) }
  ];
  await splits(robot, source, parts, whole);
}
{
  const file = "bundledAssets/Robot_BioBuzzCad/model.glb";
  const whole = fs.readFileSync(file);
  const same = subsetGlb(readGlb(whole), () => true);
  check("the team CAD survives a rewrite", (await meshes(whole)).join() === (await meshes(same)).join() && sound(same));
}
console.log(failures === 0 ? "\nAll passed" : "\n" + failures + " failed");
if (failures > 0) process.exit(1);

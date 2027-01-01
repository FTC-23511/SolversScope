// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/** Cuts a .glb model into several, each keeping only some nodes and the data those need. No Electron, no files: see cadParts.ts. */

type Gltf = Record<string, any>;
export type Glb = { json: Gltf; bin: Buffer };

export function readGlb(data: Buffer): Glb {
  if (data.length < 20 || data.readUInt32LE(0) !== 0x46546c67) throw new Error("This CAD isn't a .glb file.");
  let json: Gltf | null = null;
  let bin: Buffer = Buffer.alloc(0);
  for (let at = 12; at + 8 <= data.length; ) {
    const length = data.readUInt32LE(at);
    const type = data.readUInt32LE(at + 4);
    const chunk = data.subarray(at + 8, at + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString("utf-8"));
    else if (type === 0x004e4942) bin = chunk;
    at += 8 + length;
  }
  if (json === null) throw new Error("This CAD file has no model in it.");
  return { json, bin };
}

function writeGlb(json: Gltf, bin: Buffer): Buffer {
  const pad = (b: Buffer, fill: number) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const text = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const data = pad(bin, 0);
  const chunk = (b: Buffer, type: number) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(b.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, b]);
  };
  const body = Buffer.concat([chunk(text, 0x4e4f534a), ...(data.length > 0 ? [chunk(data, 0x004e4942)] : [])]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}

/** The same model with only the meshes of nodes that pass `keep`, and only the data those need. */
export function subsetGlb(source: Glb, keep: (node: number) => boolean): Buffer {
  const json: Gltf = JSON.parse(JSON.stringify(source.json));
  // No skins or animations: a robot CAD has none, and the parts are posed by the sim
  delete json.animations;
  delete json.skins;
  const nodes: Gltf[] = json.nodes ?? [];
  const used = nodes.map(() => false);
  const visit = (index: number): boolean => {
    const node = nodes[index];
    delete node.skin;
    if (!keep(index)) delete node.mesh;
    const children: number[] = (node.children ?? []).filter((c: number) => visit(c));
    if (children.length > 0) node.children = children;
    else delete node.children;
    used[index] = node.mesh !== undefined || children.length > 0;
    return used[index];
  };
  for (const scene of json.scenes ?? []) scene.nodes = (scene.nodes ?? []).filter((n: number) => visit(n));

  /** Drops list items nothing points at. `each` calls back with every place that points at the list. */
  const compact = (
    list: string,
    each: (use: (holder: any, key: string | number) => void) => void,
    container: Gltf = json
  ) => {
    const items: any[] | undefined = container[list];
    if (items === undefined) return;
    const map = new Map<number, number>();
    each((holder, key) => {
      const index = holder[key];
      if (typeof index !== "number") return;
      if (!map.has(index)) map.set(index, map.size);
      holder[key] = map.get(index)!;
    });
    const out: any[] = [];
    map.forEach((to, from) => (out[to] = items[from]));
    if (out.length > 0) container[list] = out;
    else delete container[list];
  };
  /** Every texture reference ({index: n}) inside a material, extensions included. */
  const textures = (value: any, use: (holder: any, key: string) => void) => {
    if (typeof value !== "object" || value === null) return;
    for (const [key, child] of Object.entries(value)) {
      if (/texture$/i.test(key) && typeof child === "object" && child !== null && "index" in child) use(child, "index");
      else textures(child, use);
    }
  };
  const live = nodes.filter((_, i) => used[i]);
  const remap = new Map<number, number>();
  nodes.forEach((_, i) => used[i] && remap.set(i, remap.size));
  for (const node of live)
    if (node.children !== undefined) node.children = node.children.map((c: number) => remap.get(c));
  for (const scene of json.scenes ?? []) scene.nodes = scene.nodes.map((n: number) => remap.get(n));
  json.nodes = live;

  compact("meshes", (use) => live.forEach((n) => use(n, "mesh")));
  const primitives: any[] = (json.meshes ?? []).flatMap((m: any) => m.primitives);
  compact("materials", (use) =>
    primitives.forEach((p) => {
      use(p, "material");
      for (const m of p.extensions?.KHR_materials_variants?.mappings ?? []) use(m, "material");
    })
  );
  compact("textures", (use) => (json.materials ?? []).forEach((m: any) => textures(m, use)));
  compact("images", (use) =>
    (json.textures ?? []).forEach((t: any) => {
      use(t, "source");
      for (const e of Object.values<any>(t.extensions ?? {})) use(e, "source");
    })
  );
  compact("accessors", (use) => {
    for (const p of primitives) {
      use(p, "indices");
      for (const set of [p.attributes, ...(p.targets ?? [])]) for (const key of Object.keys(set)) use(set, key);
    }
    for (const n of live) {
      const set = n.extensions?.EXT_mesh_gpu_instancing?.attributes ?? {};
      for (const key of Object.keys(set)) use(set, key);
    }
  });
  // Exporters put a whole robot's data in a few big views, so copy each accessor's own bytes into a view of its own
  const old: any[] = json.bufferViews ?? [];
  const views: any[] = [];
  const pieces: Buffer[] = [];
  let length = 0;
  const add = (data: Buffer, view: object): number => {
    const gap = (4 - (data.length % 4)) % 4;
    pieces.push(data, Buffer.alloc(gap));
    views.push({ ...view, buffer: 0, byteOffset: length, byteLength: data.length });
    length += data.length + gap;
    return views.length - 1;
  };
  const copied = new Map<number, number>();
  /** A view kept as it is (pictures, compressed data). */
  const copyView = (index: number): number => {
    const done = copied.get(index);
    if (done !== undefined) return done;
    const view = old[index];
    const packed = view.extensions?.EXT_meshopt_compression;
    // Compressed: the real data is where the extension says; the plain view is only its size
    const at = packed ?? view;
    const from = at.byteOffset ?? 0;
    const made = add(source.bin.subarray(from, from + at.byteLength), view);
    if (packed !== undefined) {
      views[made].extensions = {
        ...view.extensions,
        EXT_meshopt_compression: { ...packed, buffer: 0, byteOffset: views[made].byteOffset }
      };
      views[made].byteOffset = 0;
      views[made].byteLength = view.byteLength;
    }
    copied.set(index, made);
    return made;
  };
  const SIZES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const COUNTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  for (const a of json.accessors ?? []) {
    if (a.sparse !== undefined) {
      a.sparse.indices.bufferView = copyView(a.sparse.indices.bufferView);
      a.sparse.values.bufferView = copyView(a.sparse.values.bufferView);
    }
    if (a.bufferView === undefined) continue;
    const view = old[a.bufferView];
    const size = SIZES[a.componentType] * COUNTS[a.type];
    if (view.extensions?.EXT_meshopt_compression !== undefined || !(size > 0)) {
      a.bufferView = copyView(a.bufferView);
      continue;
    }
    const from = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const { byteStride, ...rest } = view;
    const stride = byteStride ?? size;
    if (stride === size) {
      a.bufferView = add(source.bin.subarray(from, from + size * a.count), view);
    } else {
      // Interleaved with other data: take only this one's (vertex data starts on multiples of 4 bytes)
      const step = Math.ceil(size / 4) * 4;
      const data = Buffer.alloc(step * a.count);
      for (let i = 0; i < a.count; i++) source.bin.copy(data, i * step, from + i * stride, from + i * stride + size);
      a.bufferView = add(data, step === size ? rest : { ...rest, byteStride: step });
    }
    delete a.byteOffset;
  }
  for (const i of json.images ?? []) if (i.bufferView !== undefined) i.bufferView = copyView(i.bufferView);
  for (const p of primitives) {
    const draco = p.extensions?.KHR_draco_mesh_compression;
    if (draco !== undefined) draco.bufferView = copyView(draco.bufferView);
  }
  if (views.length > 0) json.bufferViews = views;
  else delete json.bufferViews;
  if (length > 0) json.buffers = [{ byteLength: length }];
  else delete json.buffers;
  return writeGlb(json, Buffer.concat(pieces));
}

/** `frame` without the parts' nodes, and one model for each part. A node goes with everything under it. */
export function splitGlb(source: Glb, parts: { nodes: number[] }[]): { frame: Buffer; parts: Buffer[] } {
  const nodes: Gltf[] = source.json.nodes ?? [];
  const owner: number[] = nodes.map(() => -1);
  const claim = (index: number, part: number) => {
    if (index < 0 || index >= nodes.length) return;
    owner[index] = part;
    for (const child of nodes[index].children ?? []) claim(child, part);
  };
  // Outer nodes first, so a piece picked inside another part's assembly stays with its own part
  const depth = nodes.map(() => 0);
  const measure = (index: number, d: number) => {
    depth[index] = d;
    for (const child of nodes[index].children ?? []) measure(child, d + 1);
  };
  const children = new Set(nodes.flatMap((n) => n.children ?? []));
  nodes.forEach((_, i) => !children.has(i) && measure(i, 0));
  parts
    .flatMap((part, k) => part.nodes.map((node) => ({ node, k })))
    .sort((a, b) => (depth[a.node] ?? 0) - (depth[b.node] ?? 0))
    .forEach(({ node, k }) => claim(node, k));
  return {
    frame: subsetGlb(source, (n) => owner[n] === -1),
    parts: parts.map((_, k) => subsetGlb(source, (n) => owner[n] === k))
  };
}

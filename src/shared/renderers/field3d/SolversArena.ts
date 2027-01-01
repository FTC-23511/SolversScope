// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * SolversScope's 3D backdrop: the field sits on a sandy island with palm trees, surrounded by ocean, at an
 * orange sunset. Everything is procedural (no image files):
 *
 *  - Dome: sunset sky (sun disk + glow, lit stratus clouds, distant island silhouettes on the horizon).
 *  - Ocean: a large plane with moving waves, Fresnel sky reflection and the sun's glitter path.
 *  - Sand: the island, with dry/wet sand, a moving foam line, wind ripples and the palms' long shadows.
 *  - Palms: real geometry (curved trunks, drooping fronds with leaflets, dead fronds, coconuts) with bark and
 *    leaf texture drawn in the shader (ring scars, cracks, lichen; midrib, veins, dry tips), lit from the low sun with leaf translucency, and hazed with distance.
 *
 * Built in WPILib coordinates (Z up, field center at the origin); add `group` to the Z-up group.
 * The sun is toward -Y (behind the field from the default camera), the island center is offset away from it.
 */

/** Sun direction (Z up): toward -Y, a little to +X, about 4° above the horizon. */
const SUN_DIR = new THREE.Vector3(0.28, -1, 0.072).normalize();
const SUN_XY = new THREE.Vector2(SUN_DIR.x, SUN_DIR.y).normalize();
/** Island center: offset away from the sun so the sun-side beach is short and the water is in view. */
const ISLAND_CENTER = new THREE.Vector2(-SUN_XY.x * 11, -SUN_XY.y * 11);
const ISLAND_RADIUS = 30;
const MAX_PALMS = 24;
/** What a palm vertex belongs to (the third number of its "surf" attribute); the palm shader textures each one. */
const PALM_TRUNK = 0;
const PALM_LEAF = 1;
const PALM_DEAD_LEAF = 2;
const PALM_STALK = 3;
const PALM_NUT = 4;

/** GLSL shared by every arena shader: noise, the island outline, the sky and a filmic curve. */
const COMMON_GLSL = `
  uniform vec3 sunDir;
  uniform float time;
  uniform vec2 islandCenter;
  uniform float islandRadius;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
               mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) {
      v += a * vnoise(p);
      p = r * p * 2.03;
      a *= 0.5;
    }
    return v;
  }

  /** Island edge radius at angle a (wavy coastline). */
  float islandEdge(float a) {
    return islandRadius + 2.6 * sin(3.0 * a + 1.3) + 1.7 * sin(5.0 * a + 0.4) + 0.9 * sin(11.0 * a + 2.1);
  }
  /** Signed distance inland from the waterline (meters, + = on the island). */
  float inland(vec2 p) {
    vec2 d = p - islandCenter;
    return islandEdge(atan(d.y, d.x)) - length(d);
  }

  const vec3 SUN_COLOR = vec3(1.0, 0.45, 0.12);
  const vec3 HAZE = vec3(0.95, 0.4, 0.15);

  /** Sunset sky radiance for a direction (Z up), linear. Clouds optional (off for reflections). */
  vec3 skyColor(vec3 v, bool clouds) {
    float h = v.z;
    vec2 hz = normalize(v.xy + vec2(1e-5));
    float toward = dot(hz, normalize(sunDir.xy)) * 0.5 + 0.5; // 1 = sun side
    float hp = max(h, 0.0);

    vec3 zenith = vec3(0.04, 0.045, 0.13);
    vec3 upper = mix(vec3(0.2, 0.1, 0.17), vec3(0.5, 0.17, 0.08), toward);
    vec3 lower = mix(vec3(0.75, 0.27, 0.12), vec3(1.05, 0.27, 0.04), toward);
    vec3 horizon = mix(vec3(1.0, 0.42, 0.14), vec3(1.45, 0.5, 0.07), toward * toward);
    vec3 c = mix(horizon, lower, smoothstep(0.0, 0.08, hp));
    c = mix(c, upper, smoothstep(0.06, 0.3, hp));
    c = mix(c, zenith, smoothstep(0.25, 0.85, hp));

    // Sun glow and disk
    float cs = dot(normalize(v), sunDir);
    c += SUN_COLOR * (0.7 * pow(max(cs, 0.0), 10.0) + 0.9 * pow(max(cs, 0.0), 90.0) + 3.0 * pow(max(cs, 0.0), 1500.0));
    float disk = smoothstep(0.99986, 0.99991, cs);
    c = mix(c, vec3(9.0, 5.0, 1.6), disk);

    if (clouds && h > 0.0) {
      // Stratus: project onto a cloud deck, streak along X
      vec2 q = v.xy / (h + 0.06) * 0.35;
      q.x *= 0.45;
      float n = fbm(q + vec2(time * 0.004, 0.0));
      float band = smoothstep(0.02, 0.1, h) * (1.0 - smoothstep(0.35, 0.7, h));
      float cov = smoothstep(0.42, 0.72, n) * band;
      float sunNear = pow(max(cs, 0.0), 6.0);
      vec3 lit = mix(vec3(0.3, 0.11, 0.13), vec3(1.5, 0.42, 0.08), toward * 0.7 + sunNear * 0.6);
      lit += vec3(1.2, 0.6, 0.2) * pow(max(cs, 0.0), 30.0) * 1.5; // silver lining near the sun
      c = mix(c, lit, cov * 0.85);
    }
    return c;
  }

  vec3 filmic(vec3 x) {
    // ACES (Narkowicz), slightly brightened so the dark parts don't crush
    x *= 0.9;
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  /** Aerial perspective toward the horizon haze. */
  vec3 haze(vec3 c, float dist, vec3 dir) {
    float f = 1.0 - exp(-dist / 260.0);
    float toward = pow(max(dot(normalize(dir.xy + vec2(1e-5)), normalize(sunDir.xy)), 0.0), 3.0);
    return mix(c, HAZE * (0.75 + 0.6 * toward), f * 0.85);
  }
`;

export default class SolversArena {
  readonly group = new THREE.Group();
  /** The backdrop dome (own material, not tone mapped by the renderer). */
  readonly dome: THREE.Mesh;
  private uniforms = {
    sunDir: { value: SUN_DIR.clone() },
    time: { value: 0 },
    islandCenter: { value: ISLAND_CENTER.clone() },
    islandRadius: { value: ISLAND_RADIUS }
  };
  private palmShadows: THREE.Vector4[] = [];
  private fog = new THREE.Fog(0xc87050, 45, 220);
  private startTime = performance.now();

  constructor() {
    const u = this.uniforms;

    // Dome: the sky, and the far ocean below the horizon
    const domeMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: u,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader:
        COMMON_GLSL +
        `
        varying vec3 vDir;

        float ridge(float az, float seed) {
          return fbm(vec2(az * 9.0 + seed, seed)) ;
        }

        void main() {
          vec3 v = normalize(vDir);
          vec3 c;
          if (v.z >= 0.0) {
            c = skyColor(v, true);
            // Distant islands on the horizon, away from the sun
            float az = atan(v.y, v.x);
            float away = 1.0 - (dot(normalize(v.xy), normalize(sunDir.xy)) * 0.5 + 0.5);
            float mask = smoothstep(0.35, 0.6, away) * (0.6 + 0.4 * sin(az * 2.0 + 1.0));
            float top = 0.022 * mask * smoothstep(0.42, 0.75, ridge(az, 3.7));
            float top2 = 0.012 * smoothstep(0.55, 0.8, ridge(az, 11.3)) * smoothstep(0.2, 0.5, away);
            vec3 hill = mix(c, vec3(0.32, 0.17, 0.24), 0.75);
            if (v.z < top2) c = mix(c, vec3(0.45, 0.24, 0.28), 0.6);
            if (v.z < top) c = hill;
          } else {
            vec3 r = vec3(v.xy, -v.z);
            c = skyColor(r, false) * 0.35 + vec3(0.02, 0.025, 0.05);
            c = haze(c, 400.0, v);
          }
          gl_FragColor = vec4(filmic(c), 1.0);
          #include <colorspace_fragment>
        }`
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(450, 64, 32), domeMaterial);
    dome.renderOrder = -1000;
    dome.frustumCulled = false;
    this.dome = dome;
    this.group.add(dome);

    // Palms (built first so the sand knows where their shadows fall)
    this.group.add(this.buildPalms());
    while (this.palmShadows.length < MAX_PALMS) this.palmShadows.push(new THREE.Vector4(1e4, 1e4, 1e4, 1e4));

    // Ocean
    const oceanMaterial = new THREE.ShaderMaterial({
      fog: false,
      uniforms: u,
      vertexShader: `
        varying vec3 vPos;
        varying vec3 vCam;
        void main() {
          vPos = position;
          vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader:
        COMMON_GLSL +
        `
        varying vec3 vPos;
        varying vec3 vCam;

        vec2 waveSlope(vec2 p, float lod) {
          vec2 s = vec2(0.0);
          // A few directional swells
          vec2 d1 = normalize(vec2(0.3, 1.0)), d2 = normalize(vec2(-0.7, 0.6)), d3 = normalize(vec2(0.9, 0.2));
          s += d1 * 0.06 * cos(dot(p, d1) * 0.55 - time * 1.1);
          s += d2 * 0.05 * cos(dot(p, d2) * 0.9 - time * 1.5);
          s += d3 * 0.04 * cos(dot(p, d3) * 1.6 - time * 1.9);
          // Small chop (faded with distance so it doesn't shimmer)
          float e = 0.15;
          vec2 q = p * 1.3 + vec2(time * 0.35, time * 0.2);
          float n0 = fbm(q);
          s += lod * 0.07 * vec2(fbm(q + vec2(e, 0.0)) - n0, fbm(q + vec2(0.0, e)) - n0) / e;
          return s;
        }

        void main() {
          vec3 toP = vPos - vCam;
          float dist = length(toP);
          vec3 v = toP / dist;
          float lod = 1.0 - smoothstep(30.0, 160.0, dist);
          vec2 sl = waveSlope(vPos.xy, lod);
          vec3 n = normalize(vec3(-sl, 1.0));
          vec3 r = reflect(v, n);
          r.z = abs(r.z);
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-v, n), 0.0), 5.0);

          float shore = inland(vPos.xy); // negative in the water
          float depth = clamp(-shore / 18.0, 0.0, 1.0);
          vec3 deep = vec3(0.008, 0.014, 0.025);
          vec3 shallow = vec3(0.05, 0.1, 0.09);
          vec3 body = mix(shallow, deep, sqrt(depth));
          // Low sun light scattered in the water
          body += SUN_COLOR * 0.05 * (1.0 - depth);

          vec3 c = mix(body, skyColor(r, false), fres);
          // Sun glitter path
          float spec = pow(max(dot(r, sunDir), 0.0), 600.0) * 30.0 + pow(max(dot(r, sunDir), 0.0), 60.0) * 0.8;
          c += SUN_COLOR * spec;
          // Foam near the island
          float foamBand = exp(-pow((-shore - 1.2 - 0.6 * sin(time * 0.5 + vPos.x * 0.05)) / 1.1, 2.0));
          float foam = foamBand * smoothstep(0.45, 0.75, fbm(vPos.xy * 1.8 + vec2(time * 0.3, 0.0)));
          c = mix(c, vec3(0.95, 0.62, 0.48), foam * 0.6 * lod);

          c = haze(c, dist, v);
          gl_FragColor = vec4(filmic(c), 1.0);
          #include <colorspace_fragment>
        }`
    });
    const ocean = new THREE.Mesh(new THREE.CircleGeometry(440, 128), oceanMaterial);
    ocean.position.z = -0.12;
    ocean.renderOrder = -900;
    this.group.add(ocean);

    // Sand: the island (transparent past the waterline so the ocean shows)
    const sandMaterial = new THREE.ShaderMaterial({
      fog: false,
      transparent: true,
      uniforms: { ...u, palms: { value: this.palmShadows } },
      vertexShader: `
        varying vec3 vPos;
        varying vec3 vCam;
        void main() {
          vPos = position;
          vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader:
        COMMON_GLSL +
        `
        uniform vec4 palms[${MAX_PALMS}];
        varying vec3 vPos;
        varying vec3 vCam;

        float segDist(vec2 p, vec2 a, vec2 b, out float t) {
          vec2 pa = p - a, ba = b - a;
          t = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
          return length(pa - ba * t);
        }

        void main() {
          vec2 p = vPos.xy;
          vec3 toP = vPos - vCam;
          float dist = length(toP);
          float s = inland(p);
          // Waterline moves in and out with the waves
          float swash = 0.9 * sin(time * 0.45 + atan(p.y - islandCenter.y, p.x - islandCenter.x) * 4.0) + 0.4 * sin(time * 0.9);
          float sw = s - 0.8 - swash * 0.5;

          // Meters per pixel here: every detail band fades out before it gets smaller than a pixel (no shimmer)
          float fw = max(fwidth(p.x), fwidth(p.y));
          float dryness = smoothstep(1.5, 4.5, sw);

          // Height field (meters): dunes, lumps, wind ripples (dry sand only), grain
          float lodMid = 1.0 - smoothstep(0.15, 0.5, fw);
          float lodRip = 1.0 - smoothstep(0.012, 0.04, fw);
          float lodGrain = 1.0 - smoothstep(0.0012, 0.004, fw);
          float hgt = fbm(p * 0.07) * 0.6;
          hgt += (fbm(p * 0.7 + 7.0) - 0.5) * 0.05 * lodMid;
          // Ripples: crests across the wind, bent by a warp, asymmetric (steep lee side), patchy
          vec2 warp = vec2(fbm(p * 0.25), fbm(p * 0.25 + 5.2)) * 2.2;
          float phase = dot(p + warp, normalize(vec2(0.3, 1.0))) * 6.2832 / 0.12 + fbm(p * 1.5) * 3.0;
          float crest = pow(0.5 + 0.5 * sin(phase + 0.6 * sin(phase)), 1.6);
          float ripMask = smoothstep(0.3, 0.6, fbm(p * 0.12 + 2.0)) * dryness;
          hgt += crest * 0.006 * lodRip * ripMask;
          // Swash ridges on the wet sand, parallel to the waterline
          float swashLines = pow(0.5 + 0.5 * sin((s + fbm(p * 0.6) * 1.2) * 6.2832 / 0.7), 6.0);
          hgt += swashLines * 0.003 * lodRip * (1.0 - dryness) * smoothstep(0.4, 1.2, sw);
          float grainN = vnoise(p * 220.0);
          hgt += (grainN - 0.5) * 0.0012 * lodGrain;
          // Pebbles (raised) and shells
          vec2 pc = floor(p / 0.3);
          float ph = hash12(pc + 17.0);
          vec2 pCenter = (pc + 0.2 + 0.6 * vec2(hash12(pc + 3.1), hash12(pc + 9.7))) * 0.3;
          float pr = 0.015 + 0.03 * hash12(pc + 1.3);
          float pd = length((p - pCenter) * vec2(1.0, 1.3)) / pr;
          float pebble = (ph > 0.94 ? 1.0 - smoothstep(0.8, 1.0, pd) : 0.0) * lodRip;
          hgt += pebble * sqrt(max(1.0 - pd * pd, 0.0)) * pr * 0.6;
          vec2 sc = floor(p / 0.08);
          vec2 sCenter = (sc + 0.25 + 0.5 * vec2(hash12(sc + 4.4), hash12(sc + 8.8))) * 0.08;
          vec2 sd = p - sCenter;
          float sa = hash12(sc + 2.2) * 6.2832;
          sd = mat2(cos(sa), sin(sa), -sin(sa), cos(sa)) * sd;
          float shell = (hash12(sc + 6.6) > 0.985 ? 1.0 - smoothstep(0.7, 1.0, length(sd * vec2(1.0, 1.6)) / 0.009) : 0.0) * lodRip;

          // Normal from the height field's screen-space slope
          vec3 surf = vec3(p, hgt);
          vec3 n = normalize(cross(dFdx(surf), dFdy(surf)));
          if (n.z < 0.0) n = -n;

          // Color: patchy sand, ripple troughs collect dark minerals, speckled grains, wet sand, wrack line
          vec3 sandLight = vec3(0.72, 0.55, 0.38);
          vec3 sandDark = vec3(0.5, 0.35, 0.23);
          float patchN = fbm(p * 0.3 + 11.0) * 0.6 + fbm(p * 2.2) * 0.4 * lodMid;
          vec3 dry = mix(sandDark, sandLight, smoothstep(0.25, 0.75, patchN));
          dry *= mix(1.0, 0.86 + 0.14 * crest, lodRip * ripMask);
          float g = hash12(floor(p * 400.0));
          float speckle = lodGrain;
          dry = mix(dry, dry * 0.35, step(0.92, g) * speckle);
          dry = mix(dry, vec3(0.85, 0.78, 0.68), step(g, 0.03) * speckle);
          dry *= 0.94 + 0.12 * grainN * lodGrain + 0.06 * (1.0 - lodGrain);
          vec3 wet = vec3(0.27, 0.18, 0.12) * (0.85 + 0.3 * fbm(p * 0.9));
          float wetness = 1.0 - smoothstep(0.0, 3.2 + 1.2 * fbm(p * 0.4), sw);
          vec3 albedo = mix(dry, wet, wetness);
          albedo = mix(albedo, vec3(0.75, 0.68, 0.6) * (0.8 + 0.4 * swashLines), swashLines * 0.25 * (1.0 - dryness) * lodRip * smoothstep(0.4, 1.2, sw));
          // Wrack line: dried seaweed and debris along the last high tide
          float wrackBand = exp(-pow((s - 5.0 - 1.8 * (fbm(p * 0.18) - 0.5) * 2.0) / 0.45, 2.0));
          float wrack = wrackBand * smoothstep(0.48, 0.62, fbm(p * 3.0 + 3.0));
          albedo = mix(albedo, vec3(0.11, 0.09, 0.05) * (0.7 + 0.6 * vnoise(p * 30.0)), wrack * 0.85);
          albedo = mix(albedo, vec3(0.3, 0.27, 0.24) * (0.7 + 0.6 * hash12(pc)), pebble);
          albedo = mix(albedo, vec3(0.92, 0.8, 0.74), shell);

          // Low sun: warm grazing light (strong ripple relief) + cool sky fill
          float sunL = max(dot(n, sunDir), 0.0) * 3.2 + 0.42;
          vec3 light = SUN_COLOR * sunL * 0.85 + vec3(0.16, 0.11, 0.18) * (0.6 + 0.4 * n.z);

          // Palm shadows (trunks + crowns, very long at sunset)
          float shade = 1.0;
          for (int i = 0; i < ${MAX_PALMS}; i++) {
            vec4 pl = palms[i];
            float t;
            float d = segDist(p, pl.xy, pl.zw, t);
            float w = 0.18 + t * 0.5;
            shade *= 1.0 - 0.75 * (1.0 - smoothstep(w * 0.5, w, d));
            float dc = length(p - pl.zw);
            if (dc < 3.6) {
              float crown = (1.0 - smoothstep(1.5, 3.6, dc)) * smoothstep(0.35, 0.6, fbm(p * 1.3 + float(i)));
              shade *= 1.0 - 0.6 * crown;
            }
          }
          light = mix(vec3(0.16, 0.11, 0.18), light, shade);

          vec3 c = albedo * light;
          // Wet sand mirrors the sky
          vec3 v = toP / dist;
          vec3 r = reflect(v, vec3(0.0, 0.0, 1.0));
          float fres = 0.04 + 0.96 * pow(1.0 - max(-v.z, 0.0), 5.0);
          c = mix(c, skyColor(r, false), wetness * fres * 0.7);
          c += SUN_COLOR * pow(max(dot(r, sunDir), 0.0), 200.0) * 4.0 * wetness;
          // Quartz grains catching the sun
          vec3 rg = reflect(v, normalize(n + (vec3(hash12(floor(p * 300.0)), hash12(floor(p * 300.0) + 5.0), 0.0) - 0.5) * 0.8));
          c += SUN_COLOR * step(0.985, hash12(floor(p * 300.0) + 9.0)) * lodGrain * pow(max(dot(rg, sunDir), 0.0), 6.0) * 2.0 * shade;
          // Foam line at the swash edge
          float foam = exp(-pow((sw - 0.15) / 0.25, 2.0)) * smoothstep(0.35, 0.7, fbm(p * 3.0 + vec2(time * 0.2)));
          c = mix(c, vec3(1.0, 0.72, 0.58), foam * 0.75);

          c = haze(c, dist, v);
          float alpha = smoothstep(-0.25, 0.25, sw);
          if (alpha <= 0.001) discard;
          gl_FragColor = vec4(filmic(c), alpha);
          #include <colorspace_fragment>
        }`
    });
    const sand = new THREE.Mesh(new THREE.CircleGeometry(ISLAND_RADIUS + 8, 160), sandMaterial);
    // Keep the shader's coordinates in the arena frame: bake the offset into the geometry instead
    sand.geometry.translate(ISLAND_CENTER.x, ISLAND_CENTER.y, 0);
    sand.position.set(0, 0, -0.03);
    sand.renderOrder = -800;
    this.group.add(sand);
  }

  /** The fog to put on the scene (warm sunset haze; light so the field stays clear). */
  getFog(): THREE.Fog {
    return this.fog;
  }

  /** Advances the water and clouds. The sunset look does not depend on the theme (arguments kept for callers). */
  update(_background: string, _accent: string, _isDark: boolean) {
    this.uniforms.time.value = (performance.now() - this.startTime) / 1000;
  }

  // ---------------------------------------------------------------- Palms

  private buildPalms(): THREE.Object3D {
    let seed = 23511;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    const range = (a: number, b: number) => a + (b - a) * rand();

    // Where the palms go: inland on the island, clear of the field (FRC field is 16.5 x 8.2 m), with a few
    // clusters and some near the beach leaning toward the water.
    const spots: { x: number; y: number }[] = [];
    const edge = (a: number) =>
      ISLAND_RADIUS + 2.6 * Math.sin(3 * a + 1.3) + 1.7 * Math.sin(5 * a + 0.4) + 0.9 * Math.sin(11 * a + 2.1);
    let tries = 0;
    while (spots.length < 22 && tries++ < 4000) {
      const a = range(-Math.PI, Math.PI);
      const r = Math.sqrt(rand()) * ISLAND_RADIUS;
      const x = ISLAND_CENTER.x + Math.cos(a) * r;
      const y = ISLAND_CENTER.y + Math.sin(a) * r;
      const da = Math.atan2(y - ISLAND_CENTER.y, x - ISLAND_CENTER.x);
      const inland = edge(da) - Math.hypot(x - ISLAND_CENTER.x, y - ISLAND_CENTER.y);
      if (inland < 2.5) continue;
      if (Math.abs(x) < 12 && Math.abs(y) < 8) continue; // field + margin
      if (Math.hypot(x, y) < 11) continue;
      // Keep the view from the default camera to the sun open
      const toward = (x * SUN_XY.x + y * SUN_XY.y) / Math.hypot(x, y);
      if (toward > 0.82) continue;
      if (spots.some((s) => Math.hypot(s.x - x, s.y - y) < 3.2)) continue;
      spots.push({ x, y });
    }

    const trunkGeos: THREE.BufferGeometry[] = [];
    const leafGeos: THREE.BufferGeometry[] = [];
    const nutGeos: THREE.BufferGeometry[] = [];
    const up = new THREE.Vector3(0, 0, 1);

    spots.forEach((spot, palmIndex) => {
      const height = range(7, 12.5);
      // Lean toward open water (away from the island center) and a bit random
      const out = new THREE.Vector2(spot.x - ISLAND_CENTER.x, spot.y - ISLAND_CENTER.y).normalize();
      const leanAngle = Math.atan2(out.y, out.x) + range(-0.8, 0.8);
      const lean = range(0.08, 0.32) * height;
      const leanDir = new THREE.Vector3(Math.cos(leanAngle), Math.sin(leanAngle), 0);
      const sway = range(-0.15, 0.15) * height;
      const swayDir = new THREE.Vector3(-leanDir.y, leanDir.x, 0);
      const base = new THREE.Vector3(spot.x, spot.y, -0.05);
      const trunkAt = (t: number) =>
        base
          .clone()
          .addScaledVector(up, t * height)
          .addScaledVector(leanDir, lean * Math.pow(t, 1.7))
          .addScaledVector(swayDir, sway * Math.sin(t * Math.PI) * 0.5 * t);

      // Trunk: tapered tube (the shader adds the bark: surf = turns around, meters up, kind, tree number)
      {
        const rings = 40;
        const sides = 12;
        const pos: number[] = [];
        const col: number[] = [];
        const surf: number[] = [];
        const idx: number[] = [];
        const baseColor = new THREE.Color().setRGB(range(0.3, 0.38), range(0.24, 0.28), 0.19);
        for (let i = 0; i <= rings; i++) {
          const t = i / rings;
          const c = trunkAt(t);
          const tangent = trunkAt(Math.min(1, t + 0.01))
            .sub(trunkAt(Math.max(0, t - 0.01)))
            .normalize();
          const side = new THREE.Vector3().crossVectors(tangent, up).normalize();
          if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
          const other = new THREE.Vector3().crossVectors(side, tangent).normalize();
          const radius = 0.2 * (1 - 0.4 * t) + 0.16 * Math.exp(-t * height * 2.5);
          for (let j = 0; j <= sides; j++) {
            const a = (j / sides) * Math.PI * 2;
            const p = c
              .clone()
              .addScaledVector(side, Math.cos(a) * radius)
              .addScaledVector(other, Math.sin(a) * radius);
            pos.push(p.x, p.y, p.z);
            col.push(baseColor.r, baseColor.g, baseColor.b);
            surf.push(j / sides, t * height, PALM_TRUNK, palmIndex);
          }
        }
        for (let i = 0; i < rings; i++) {
          for (let j = 0; j < sides; j++) {
            const a = i * (sides + 1) + j;
            const b = a + sides + 1;
            idx.push(a, b, a + 1, a + 1, b, b + 1);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        g.setAttribute("surf", new THREE.Float32BufferAttribute(surf, 4));
        trunkGeos.push(g);
      }

      const top = trunkAt(1);

      // Shadow on the sand: trunk from the base toward the shadow of the crown
      if (palmIndex < MAX_PALMS) {
        const tanElev = SUN_DIR.z / Math.hypot(SUN_DIR.x, SUN_DIR.y);
        const len = Math.min(top.z / tanElev, 60);
        this.palmShadows.push(new THREE.Vector4(base.x, base.y, top.x - SUN_XY.x * len, top.y - SUN_XY.y * len));
      }

      // Coconuts
      const nutCount = Math.floor(range(0, 6));
      for (let i = 0; i < nutCount; i++) {
        const g = new THREE.SphereGeometry(range(0.09, 0.12), 8, 6);
        const a = range(0, Math.PI * 2);
        g.translate(top.x + Math.cos(a) * 0.22, top.y + Math.sin(a) * 0.22, top.z - range(0.15, 0.4));
        const n = g.attributes.position.count;
        const col = new Float32Array(n * 3);
        const c = rand() < 0.5 ? [0.28, 0.2, 0.08] : [0.22, 0.26, 0.08];
        const surf = new Float32Array(n * 4);
        for (let k = 0; k < n; k++) {
          col.set(c, k * 3);
          surf.set([0, 0, PALM_NUT, i], k * 4);
        }
        g.setAttribute("color", new THREE.BufferAttribute(col, 3));
        g.setAttribute("surf", new THREE.BufferAttribute(surf, 4));
        g.deleteAttribute("uv");
        nutGeos.push(g);
      }

      // Fronds (surf = base to tip 0..1, edge to edge -1..1, kind, a number per leaflet)
      const frondCount = Math.floor(range(14, 20));
      const pos: number[] = [];
      const col: number[] = [];
      const surf: number[] = [];
      const idx: number[] = [];
      type Uv = [number, number];
      const addTri = (points: THREE.Vector3[], uvs: Uv[], color: THREE.Color, kind: number, id: number) => {
        const i0 = pos.length / 3;
        for (let k = 0; k < 3; k++) {
          pos.push(points[k].x, points[k].y, points[k].z);
          col.push(color.r, color.g, color.b);
          surf.push(uvs[k][0], uvs[k][1], kind, id);
        }
        idx.push(i0, i0 + 1, i0 + 2);
      };
      const addQuad = (points: THREE.Vector3[], uvs: Uv[], color: THREE.Color, kind: number, id: number) => {
        addTri([points[0], points[1], points[2]], [uvs[0], uvs[1], uvs[2]], color, kind, id);
        addTri([points[0], points[2], points[3]], [uvs[0], uvs[2], uvs[3]], color, kind, id);
      };
      for (let f = 0; f < frondCount + 3; f++) {
        const dead = f >= frondCount; // a few brown fronds hanging down the trunk
        const az = dead ? range(0, Math.PI * 2) : (f / frondCount) * Math.PI * 2 + range(-0.2, 0.2);
        const elev = dead ? range(-1.2, -0.9) : f % 3 === 0 ? range(0.6, 1.0) : range(-0.1, 0.5);
        const length = dead ? range(1.8, 2.8) : range(3.2, 4.6);
        const droop = dead ? 0.1 : range(0.35, 0.6);
        const green = dead
          ? new THREE.Color().setRGB(range(0.3, 0.38), range(0.22, 0.26), 0.1)
          : new THREE.Color().setRGB(range(0.06, 0.1), range(0.11, 0.16), range(0.03, 0.05));
        let dir = new THREE.Vector3(Math.cos(az) * Math.cos(elev), Math.sin(az) * Math.cos(elev), Math.sin(elev));
        let p = top.clone().addScaledVector(dir, 0.15);
        const steps = 22;
        const ds = length / steps;
        const rachis: THREE.Vector3[] = [p.clone()];
        const dirs: THREE.Vector3[] = [dir.clone()];
        for (let s = 0; s < steps; s++) {
          dir = dir.clone();
          dir.z -= droop * ds * (0.6 + s / steps);
          dir.normalize();
          p = p.clone().addScaledVector(dir, ds);
          rachis.push(p);
          dirs.push(dir);
        }
        // Rachis (thin ribbon)
        for (let s = 0; s < steps; s++) {
          const side = new THREE.Vector3()
            .crossVectors(dirs[s], up)
            .normalize()
            .multiplyScalar(0.025 * (1 - s / steps));
          const u0 = s / steps;
          const u1 = (s + 1) / steps;
          addQuad(
            [
              rachis[s].clone().add(side),
              rachis[s].clone().sub(side),
              rachis[s + 1].clone().sub(side),
              rachis[s + 1].clone().add(side)
            ],
            [
              [u0, 1],
              [u0, -1],
              [u1, -1],
              [u1, 1]
            ],
            green.clone().multiplyScalar(1.2),
            PALM_STALK,
            f
          );
        }
        // Leaflets: both sides, V-shaped, drooping, longest in the middle
        const leafletsPerSide = dead ? 18 : 34;
        for (let k = 1; k < leafletsPerSide; k++) {
          const t = k / leafletsPerSide;
          const si = Math.min(steps - 1, Math.floor(t * steps));
          const frac = t * steps - si;
          const at = rachis[si].clone().lerp(rachis[si + 1], frac);
          const d = dirs[si];
          const side = new THREE.Vector3().crossVectors(d, up).normalize();
          const down = new THREE.Vector3().crossVectors(side, d).normalize().negate();
          const len = (dead ? 0.35 : 0.85) * Math.sin(Math.PI * (0.12 + 0.88 * t)) * range(0.8, 1.1) + 0.08;
          const width = dead ? 0.02 : 0.045;
          for (const sgn of [-1, 1]) {
            const hang = dead ? 1.2 : range(0.35, 0.75) + t * 0.4;
            const ld = side
              .clone()
              .multiplyScalar(sgn * Math.cos(hang))
              .addScaledVector(down, Math.sin(hang))
              .addScaledVector(d, 0.45)
              .normalize();
            const wdir = new THREE.Vector3().crossVectors(ld, down).normalize().multiplyScalar(width);
            const mid = at.clone().addScaledVector(ld, len * 0.5);
            mid.z -= len * 0.08;
            const tip = at.clone().addScaledVector(ld, len);
            tip.z -= len * 0.3;
            const shade = green.clone().multiplyScalar(range(0.8, 1.15));
            const kind = dead ? PALM_DEAD_LEAF : PALM_LEAF;
            const id = (f * 7 + k * 2 + (sgn + 1) / 2) % 97;
            const half = wdir.clone().multiplyScalar(0.5);
            const midA = mid.clone().add(wdir);
            const midB = mid.clone().sub(wdir);
            addQuad(
              [at.clone().add(half), at.clone().sub(half), midB, midA],
              [
                [0, 1],
                [0, -1],
                [0.5, -1],
                [0.5, 1]
              ],
              shade,
              kind,
              id
            );
            addTri(
              [midA, midB, tip],
              [
                [0.5, 1],
                [0.5, -1],
                [1, 0]
              ],
              shade,
              kind,
              id
            );
          }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute("surf", new THREE.Float32BufferAttribute(surf, 4));
      g.setIndex(idx);
      g.computeVertexNormals();
      leafGeos.push(g);
    });

    const material = new THREE.ShaderMaterial({
      fog: false,
      side: THREE.DoubleSide,
      vertexColors: true,
      uniforms: this.uniforms,
      vertexShader: `
        attribute vec4 surf;
        uniform float time;
        varying vec3 vColor;
        varying vec3 vNormal;
        varying vec3 vPos;
        varying vec3 vCam;
        varying float vLeaf;
        varying vec4 vSurf;
        void main() {
          vec3 p = position;
          float leaf = step(0.5, surf.z) * step(surf.z, 3.5); // leaves and stalks, not trunks or coconuts
          vSurf = surf;
          // Breeze: leaves flutter a little, more toward the tips (higher off the trunk axis = more)
          if (leaf > 0.5) {
            float ph = dot(p.xy, vec2(0.7, 0.4));
            p += vec3(0.03 * sin(time * 1.7 + ph), 0.03 * cos(time * 1.3 + ph), 0.02 * sin(time * 2.3 + ph * 1.7));
          }
          vColor = color;
          vNormal = normal;
          vPos = p;
          vLeaf = leaf;
          vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader:
        COMMON_GLSL +
        `
        varying vec3 vColor;
        varying vec3 vNormal;
        varying vec3 vPos;
        varying vec3 vCam;
        varying float vLeaf;
        varying vec4 vSurf;

        /** Value noise that repeats every "turns" cells in x, so the bark has no seam around the trunk. */
        float barkNoise(vec2 p, float turns) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float x0 = mod(i.x, turns);
          float x1 = mod(i.x + 1.0, turns);
          return mix(mix(hash12(vec2(x0, i.y)), hash12(vec2(x1, i.y)), u.x),
                     mix(hash12(vec2(x0, i.y + 1.0)), hash12(vec2(x1, i.y + 1.0)), u.x), u.y);
        }

        /** Tilts a normal by a height (meters) that varies over the surface. */
        vec3 bumpNormal(vec3 n, vec3 p, float h) {
          vec3 dx = dFdx(p);
          vec3 dy = dFdy(p);
          vec3 r1 = cross(dy, n);
          vec3 r2 = cross(n, dx);
          float det = dot(dx, r1);
          vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
          return normalize(abs(det) * n - grad + n * 1e-12);
        }

        void main() {
          vec3 n = normalize(vNormal);
          if (!gl_FrontFacing) n = -n;

          // Texture: a color multiplier/tint and a bump height per part. Fine detail fades out before it gets
          // smaller than a pixel (px = meters per pixel), so far palms do not shimmer.
          vec3 albedo = vColor;
          float bump = 0.0;
          float px = length(fwidth(vPos));
          float acrossPx = fwidth(vSurf.y);
          float kind = vSurf.z;
          if (kind < 0.5) {
            // Bark: uneven ring scars where old fronds fell off, upright fiber cracks, stains and lichen
            float up = vSurf.y + vSurf.w * 17.0;
            float turn = vSurf.x;
            float wobble = barkNoise(vec2(turn * 6.0, up * 3.0), 6.0) * 0.05 + barkNoise(vec2(turn * 24.0, up * 14.0), 24.0) * 0.016;
            float ring = (up + wobble + vnoise(vec2(up * 2.5, vSurf.w)) * 0.09) / 0.105; // uneven spacing
            float f = fract(ring);
            float ringTone = hash12(vec2(floor(ring), 3.0 + vSurf.w));
            float scar = smoothstep(0.0, 0.1, f) * (1.0 - smoothstep(0.8, 1.0, f)); // 0 in the groove
            scar = mix(1.0, scar, 0.35 + 0.65 * barkNoise(vec2(turn * 8.0, floor(ring) + 0.5), 8.0)); // some grooves are worn away
            float fiber = barkNoise(vec2(turn * 72.0, up * 9.0), 72.0);
            float crack = smoothstep(0.7, 0.9, barkNoise(vec2(turn * 54.0, up * 7.0), 54.0));
            float stain = barkNoise(vec2(turn * 5.0, up * 1.1), 5.0);
            float lichen = smoothstep(0.62, 0.8, barkNoise(vec2(turn * 9.0, up * 5.0), 9.0) * 0.7 + fiber * 0.3);
            float ringFade = 1.0 - smoothstep(0.025, 0.08, px);
            float fineFade = 1.0 - smoothstep(0.006, 0.025, px);
            float tone = mix(0.85, mix(0.5, 1.0, scar) * (0.84 + 0.32 * ringTone), ringFade);
            tone *= mix(1.0, (0.72 + 0.56 * fiber) * (1.0 - 0.35 * crack), fineFade);
            tone *= 0.72 + 0.56 * stain;
            albedo *= tone * 1.12;
            albedo = mix(albedo, vec3(0.36, 0.37, 0.29) * (0.7 + 0.5 * fiber), lichen * 0.45);
            bump = scar * (0.5 + 0.5 * f) * 0.014 * ringFade + (fiber * 0.004 - crack * 0.003) * fineFade;
          } else if (kind < 2.5) {
            // Leaflets: pale midrib, fine veins along the blade, yellowing patches and dry tips
            float along = vSurf.x;
            float across = vSurf.y;
            float id = vSurf.w;
            float dead = step(1.5, kind);
            float fineFade = 1.0 - smoothstep(0.12, 0.5, acrossPx);
            float veinFade = 1.0 - smoothstep(0.03, 0.09, acrossPx); // veins are 0.22 apart
            float rib = 1.0 - smoothstep(0.07, 0.07 + max(0.12, acrossPx), abs(across));
            float vein = 0.5 + 0.5 * cos(across * 28.0 + vnoise(vec2(along * 6.0, id)) * 1.5);
            float patches = vnoise(vec2(along * 7.0 + id * 5.3, across * 1.2 + id));
            float speck = vnoise(vec2(along * 60.0 + id, across * 7.0));
            float age = hash12(vec2(id, 7.0));
            albedo *= 0.78 + 0.44 * patches;
            albedo *= mix(1.0, (0.76 + 0.34 * vein) * (0.85 + 0.3 * speck), veinFade);
            albedo = mix(albedo, albedo * vec3(1.9, 1.35, 0.8), smoothstep(0.55, 0.9, patches) * age * (1.0 - dead));
            float dry = smoothstep(0.72 + 0.2 * age, 1.0, along + 0.12 * (speck - 0.5)) * (1.0 - dead);
            albedo = mix(albedo, vec3(0.27, 0.17, 0.07), dry * 0.8);
            albedo = mix(albedo, albedo * vec3(1.9, 1.7, 1.5) + 0.01, rib * 0.6 * fineFade);
            bump = ((1.0 - across * across) * 0.005 + vein * 0.0012 + rib * 0.002) * veinFade;
          } else if (kind < 3.5) {
            // Stalk: woody and yellower near the trunk, with streaks along it
            float streak = vnoise(vec2(vSurf.x * 30.0 + vSurf.w, vSurf.y * 4.0));
            albedo *= 0.75 + 0.5 * streak;
            albedo = mix(vec3(0.24, 0.17, 0.07) * (0.7 + 0.6 * streak), albedo, smoothstep(0.0, 0.35, vSurf.x));
          } else {
            // Coconut husk
            albedo *= 0.7 + 0.6 * vnoise(vec2(atan(n.y, n.x) * 9.0, vPos.z * 25.0));
          }
          n = bumpNormal(n, vPos, bump);

          vec3 toP = vPos - vCam;
          float dist = length(toP);
          vec3 v = toP / dist;
          float diff = max(dot(n, sunDir), 0.0);
          float sky = 0.5 + 0.5 * n.z;
          vec3 light = SUN_COLOR * diff * 1.4 + vec3(0.2, 0.12, 0.2) * sky * 0.8 + vec3(0.3, 0.14, 0.06) * (1.0 - sky) * 0.5;
          vec3 c = albedo * light;
          // Leaves glow when the sun shines through them
          float through = pow(max(dot(v, sunDir), 0.0), 6.0) * vLeaf;
          c += albedo * vec3(3.0, 1.5, 0.2) * through * 1.6;
          // Rim light on edges facing the sun
          float rim = pow(1.0 - abs(dot(n, -v)), 3.0) * pow(max(dot(v, sunDir), 0.0), 2.0);
          c += SUN_COLOR * rim * 0.35;
          c = haze(c, dist, v);
          gl_FragColor = vec4(filmic(c), 1.0);
          #include <colorspace_fragment>
        }`
    });

    const all = mergeGeometries([...trunkGeos, ...leafGeos, ...nutGeos], false);
    const mesh = new THREE.Mesh(all ?? new THREE.BufferGeometry(), material);
    mesh.frustumCulled = false;
    return mesh;
  }
}

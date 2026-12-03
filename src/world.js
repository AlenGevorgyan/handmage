// Environment: heightfield terrain, sky, wind-blown grass, flowers, clouds, mountains,
// plus geometry factories for destructible trees, hills and rocks.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { noise2, fbm2, noise3, mulberry32, smoothstep, lerp, clamp } from './noise.js';

export const VILLAGE = { x: -4, z: -46 };
export const LOOK_AT = new THREE.Vector3(-3, 2.6, -46);
const PATH = [[-4, -40], [0, -34], [6, -28], [10, -20], [12, -10], [16, 0], [22, 12]];
const RIVER = [[-140, -84], [-70, -72], [-36, -67], [-10, -69], [14, -65], [34, -67], [58, -59], [140, -50]];
export const SUN_DIR = new THREE.Vector3(-0.55, 0.42, 0.5).normalize();

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  const x = ax + dx * t - px, z = az + dz * t - pz;
  return Math.sqrt(x * x + z * z);
}
export function polyDist(px, pz, poly) {
  let d = 1e9;
  for (let i = 0; i < poly.length - 1; i++) d = Math.min(d, segDist(px, pz, poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]));
  return d;
}

function rawHeight(x, z) {
  let h = fbm2(x * 0.010 + 3.1, z * 0.010 - 1.7, 4) * 6.0 + noise2(x * 0.045, z * 0.045) * 0.35;
  const dc = segDist(x, z, 0, 0, VILLAGE.x, VILLAGE.z);
  h *= 0.3 + 0.7 * smoothstep(8, 32, dc);            // keep line of sight to the village open
  const dp = Math.hypot(x, z - 4);
  h += 3.0 * Math.exp(-dp * dp / 520);                // the knoll the player stands on
  const dv = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
  h *= smoothstep(19, 36, dv);                        // flat village plateau at y = 0
  h = Math.max(h, -0.25);
  h -= 0.07 * (1 - smoothstep(0.8, 1.8, polyDist(x, z, PATH)));
  const rd = polyDist(x, z, RIVER);
  h = Math.min(h, lerp(-1.8, h, smoothstep(2.6, 7.5, rd)));
  const far = Math.hypot(x, (z + 50) * 0.85);
  h += Math.max(0, far - 125) * 0.32;
  return h;
}

// --- heightfield grid (1 m) -------------------------------------------------
const GX0 = -250, GZ0 = -330, GNX = 501, GNZ = 541;
let HF = null;
export function initTerrain() {
  HF = new Float32Array(GNX * GNZ);
  for (let iz = 0; iz < GNZ; iz++) for (let ix = 0; ix < GNX; ix++) HF[iz * GNX + ix] = rawHeight(GX0 + ix, GZ0 + iz);
}
export function heightAt(x, z) {
  let fx = x - GX0, fz = z - GZ0;
  if (fx < 0) fx = 0; else if (fx > GNX - 1.001) fx = GNX - 1.001;
  if (fz < 0) fz = 0; else if (fz > GNZ - 1.001) fz = GNZ - 1.001;
  const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * GNX + ix;
  const a = HF[i], b = HF[i + 1], c = HF[i + GNX], d = HF[i + GNX + 1];
  const ab = a + (b - a) * tx, cd = c + (d - c) * tx;
  return ab + (cd - ab) * tz;
}

// --- grass material with GPU wind, gusts and shockwaves ------------------------
export const grassUniforms = {
  uTime: { value: 0 },
  uGustO: { value: new THREE.Vector3() },
  uGustD: { value: new THREE.Vector3(1, 0, 0) },
  uGust: { value: new THREE.Vector2(0, 0) },
  uShock: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
};
function injectWind(mat) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, grassUniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime; uniform vec3 uGustO; uniform vec3 uGustD; uniform vec2 uGust; uniform vec4 uShock[4];`)
      .replace('#include <project_vertex>', `
vec4 mvPosition = vec4( transformed, 1.0 );
float hh = 1.0;
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  hh = length(instanceMatrix[1].xyz);
#endif
vec4 wp = modelMatrix * mvPosition;
float bend = position.y * position.y;
vec2 wind = vec2(sin(uTime*1.6 + wp.x*0.21 + wp.z*0.13) + 0.6*sin(uTime*2.7 + wp.x*0.57 - wp.z*0.31),
                 0.5*cos(uTime*1.3 + wp.z*0.27 + wp.x*0.1)) * 0.13 + vec2(0.12, 0.05);
vec3 rel = wp.xyz - uGustO; float along = dot(rel, uGustD); vec3 lat = rel - uGustD * along;
float gf = uGust.y * exp(-pow((along - uGust.x) / 9.0, 2.0)) * exp(-dot(lat, lat) / (60.0 + along * along * 0.25)) * step(0.0, along);
wind += uGustD.xz * gf * 1.6;
for (int k = 0; k < 4; k++) {
  vec4 s = uShock[k];
  if (s.w > 0.0) { vec2 d = wp.xz - s.xy; float dl = length(d) + 1e-3; float ring = exp(-pow((dl - s.z) / 2.2, 2.0)); wind += d / dl * ring * s.w; }
}
float wl = length(wind);
wp.xz += wind * bend * hh * 1.5;
wp.y -= min(wl * wl, 1.2) * bend * hh * 0.55;
mvPosition = viewMatrix * wp;
gl_Position = projectionMatrix * mvPosition;`);
  };
  return mat;
}
export const grassMaterial = injectWind(new THREE.MeshLambertMaterial({ vertexColors: true }));
const flowerMaterial = injectWind(new THREE.MeshLambertMaterial({ vertexColors: true, emissive: new THREE.Color('#2a2a2a') }));

let BLADE_GEO = null;
export function bladeGeometry() {
  if (BLADE_GEO) return BLADE_GEO;
  const P = [[-0.5, 0, 0], [0.5, 0, 0], [-0.27, 0.55, 0.07], [0.27, 0.55, 0.07], [0, 1, 0.2]];
  const tris = [[0, 1, 2], [1, 3, 2], [2, 3, 4]];
  const base = new THREE.Color('#1d4a40'), tip = new THREE.Color('#7fd1a8');
  const pos = [], nor = [], col = [];
  for (const t of tris) for (const order of [t, [t[0], t[2], t[1]]]) for (const k of order) {
    const p = P[k]; pos.push(...p); nor.push(0, 1, 0);
    const c = base.clone().lerp(tip, p[1]); col.push(c.r, c.g, c.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  BLADE_GEO = g;
  return g;
}

// matrices: array of {x,y,z,h,w,rot}
export function createBladeMesh(list, rng) {
  const mesh = new THREE.InstancedMesh(bladeGeometry(), grassMaterial, Math.max(1, list.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  list.forEach((b, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.rot);
    s.set(b.w, b.h, b.w); p.set(b.x, b.y, b.z);
    m.compose(p, q, s); mesh.setMatrixAt(i, m);
    c.setHSL(0.40 + (rng() - 0.5) * 0.06, 0.55 + rng() * 0.2, 0.42 + rng() * 0.14);
    c.multiplyScalar(2.1);
    mesh.setColorAt(i, c);
  });
  mesh.count = list.length;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

// --- geometry helpers ---------------------------------------------------------
function paint(geo, fn) {
  const pos = geo.attributes.position, n = pos.count, col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) { fn(c, pos.getX(i), pos.getY(i), pos.getZ(i)); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
function clean(geo) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  return g;
}
function blob(radius, detail, center, jitter, seed) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const pos = g.attributes.position, nor = g.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const l = Math.hypot(x, y, z);
    nor.setXYZ(i, x / l, y / l, z / l);
    const k = 1 + jitter * noise3(x * 0.9 + seed, y * 0.9, z * 0.9 - seed);
    pos.setXYZ(i, x * k, y * k * 0.92, z * k);
  }
  g.translate(center.x, center.y, center.z);
  return g;
}

export function makeTreeGeometry(rng, kind = 'broad', detail = 2) {
  const parts = [];
  const trunkH = kind === 'pine' ? 1.6 + rng() * 0.8 : 2.2 + rng() * 1.3;
  const trunk = clean(new THREE.CylinderGeometry(0.2, 0.34, trunkH, 7, 2));
  trunk.translate(0, trunkH / 2, 0);
  const bark = new THREE.Color('#6b4a30');
  paint(trunk, (c, x, y) => c.copy(bark).multiplyScalar(0.85 + 0.25 * (y / trunkH)));
  parts.push(trunk);
  if (kind === 'pine') {
    const g0 = new THREE.Color().setHSL(0.36 + rng() * 0.03, 0.45, 0.24 + rng() * 0.05);
    let y = trunkH * 0.7, r = 1.9 + rng() * 0.4;
    for (let k = 0; k < 4; k++) {
      const h = 2.1 - k * 0.25;
      const cone = clean(new THREE.ConeGeometry(r, h, 9, 1));
      cone.translate(0, y + h / 2, 0);
      const yy = y;
      paint(cone, (c, x, py) => c.copy(g0).multiplyScalar(0.8 + 0.5 * ((py - yy) / h)));
      parts.push(cone);
      y += h * 0.55; r *= 0.74;
    }
  } else {
    const hue = 0.22 + rng() * 0.07;
    const n = 3 + Math.floor(rng() * 3);
    for (let k = 0; k < n; k++) {
      const r = 1.25 + rng() * 0.85;
      const cy = trunkH + 0.5 + rng() * 1.5;
      const cen = new THREE.Vector3((rng() - 0.5) * 1.7, cy, (rng() - 0.5) * 1.7);
      const g = clean(blob(r, detail, cen, 0.16, rng() * 50));
      const base = new THREE.Color().setHSL(hue + (rng() - 0.5) * 0.03, 0.55 + rng() * 0.15, 0.33 + rng() * 0.08);
      paint(g, (c, x, y, z) => {
        const t = clamp((y - (cy - r)) / (2 * r), 0, 1);
        c.copy(base).multiplyScalar(0.7 + 0.65 * t + 0.12 * noise3(x * 1.7, y * 1.7, z * 1.7));
      });
      parts.push(g);
    }
  }
  const geo = mergeGeometries(parts, false);
  geo.computeBoundingSphere();
  return geo;
}

// Closed dome mesh for a slicable hill. Returns { geo, surfaceY(x,z) } in local space.
export function makeHillGeometry(rx, rz, H, seed) {
  const rings = 22, segs = 64, sink = -1.6, bottom = -4;
  const prof = (r) => H * Math.pow(0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, r)), 0.85);
  const yAt = (x, z) => {
    const r = Math.hypot(x / rx, z / rz);
    return prof(r) + (1 - Math.min(1, r)) * 0.45 * noise2(x * 0.18 + seed, z * 0.18) + sink * Math.pow(Math.min(1, r), 6);
  };
  const pos = [], idx = [];
  const ring = (i) => 1 + (i - 1) * segs;
  pos.push(0, yAt(0, 0), 0);
  for (let i = 1; i <= rings; i++) {
    const r = i / rings;
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const x = Math.cos(a) * r * rx, z = Math.sin(a) * r * rz;
      pos.push(x, yAt(x, z), z);
    }
  }
  for (let j = 0; j < segs; j++) { const j2 = (j + 1) % segs; idx.push(0, ring(1) + j2, ring(1) + j); }
  for (let i = 1; i < rings; i++) for (let j = 0; j < segs; j++) {
    const j2 = (j + 1) % segs, a = ring(i) + j, b = ring(i) + j2, c = ring(i + 1) + j, d = ring(i + 1) + j2;
    idx.push(a, b, d, a, d, c);
  }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  top.setIndex(idx);
  top.computeVertexNormals();
  // side + bottom (under ground) to close the mesh
  const rim = [];
  for (let j = 0; j < segs; j++) { const k = (ring(rings) + j) * 3; rim.push([pos[k], pos[k + 1], pos[k + 2]]); }
  const sp = [];
  for (let j = 0; j < segs; j++) {
    const a = rim[j], b = rim[(j + 1) % segs];
    const a2 = [a[0], bottom, a[2]], b2 = [b[0], bottom, b[2]];
    sp.push(...a, ...b2, ...a2, ...a, ...b, ...b2);
    sp.push(0, bottom, 0, ...a2, ...b2);
  }
  const side = new THREE.BufferGeometry();
  side.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  side.computeVertexNormals();
  const topN = top.toNonIndexed();
  const geo = mergeGeometries([topN, side], false);
  const g1 = new THREE.Color('#4f8f2a'), g2 = new THREE.Color('#8cc843'), dirt = new THREE.Color('#5d4a2c');
  paint(geo, (c, x, y, z) => {
    const n = 0.5 + 0.5 * fbm2(x * 0.08 + seed, z * 0.08, 3);
    c.copy(g1).lerp(g2, clamp(n * 0.8 + (y / H) * 0.35, 0, 1));
    if (y < sink + 0.2) c.copy(dirt);
  });
  geo.computeBoundingSphere();
  return { geo, surfaceY: yAt, rx, rz };
}

export function makeRockGeometry(rng, r) {
  const g = new THREE.DodecahedronGeometry(r, 1);
  const pos = g.attributes.position, seed = rng() * 40;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 1 + 0.22 * noise3(x * 1.3 + seed, y * 1.3, z * 1.3);
    pos.setXYZ(i, x * k * 1.15, y * k * 0.75, z * k);
  }
  const geo = clean(g);
  geo.computeVertexNormals();
  const base = new THREE.Color('#8f9095');
  paint(geo, (c, x, y, z) => c.copy(base).multiplyScalar(0.75 + 0.35 * (0.5 + 0.5 * noise3(x * 2, y * 2, z * 2)) + y * 0.05));
  geo.translate(0, r * 0.35, 0);
  geo.computeBoundingSphere();
  return geo;
}

// --- environment -----------------------------------------------------------------
export function createEnvironment(scene, camera) {
  const rng = mulberry32(42);
  const horizon = new THREE.Color('#8d86b8');
  scene.fog = new THREE.FogExp2(horizon.clone(), 0.0042);
  scene.background = horizon.clone();

  // lights
  const hemi = new THREE.HemisphereLight('#aab4ff', '#2f4a45', 1.3);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffc7a0', 2.4);
  const sunTarget = new THREE.Object3D(); sunTarget.position.set(-2, 0, -40); scene.add(sunTarget);
  sun.target = sunTarget;
  sun.position.copy(sunTarget.position).addScaledVector(SUN_DIR, 140);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = -52; sc.right = 52; sc.top = 52; sc.bottom = -52; sc.near = 20; sc.far = 300;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun);

  // sky dome
  const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uH: { value: new THREE.Color('#d99bb0') }, uM: { value: new THREE.Color('#4d4a8f') }, uZ: { value: new THREE.Color('#141a44') },
      uSun: { value: SUN_DIR.clone() },
    },
    vertexShader: `varying vec3 vDir; void main(){ vec4 wp = modelMatrix*vec4(position,1.); vDir = normalize(wp.xyz - cameraPosition); gl_Position = projectionMatrix*viewMatrix*wp; gl_Position.z = gl_Position.w * 0.99999; }`,
    fragmentShader: `uniform vec3 uH; uniform vec3 uM; uniform vec3 uZ; uniform vec3 uSun; varying vec3 vDir;
      void main(){ float h = vDir.y; vec3 c = mix(uH, uM, smoothstep(0.0, 0.22, h)); c = mix(c, uZ, smoothstep(0.18, 0.85, h));
        c = mix(c, uH*0.92, smoothstep(0.0, -0.2, h));
        float s = max(dot(vDir, uSun), 0.0); c += vec3(1.0,0.93,0.78) * (pow(s, 900.0)*6.0 + pow(s, 14.0)*0.22);
        gl_FragColor = vec4(c, 1.0); }`,
  }));
  sky.frustumCulled = false; sky.renderOrder = -10;
  scene.add(sky);

  // terrain
  const tg = new THREE.PlaneGeometry(500, 540, 250, 270);
  tg.rotateX(-Math.PI / 2);
  tg.translate(0, 0, -60);
  const tp = tg.attributes.position;
  const tcol = new Float32Array(tp.count * 3);
  const cA = new THREE.Color('#1f5a46'), cB = new THREE.Color('#3f8f68'), cDry = new THREE.Color('#6f8f6a'),
    cDirt = new THREE.Color('#a98656'), cBank = new THREE.Color('#5e6e3c'), c = new THREE.Color();
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), z = tp.getZ(i), y = heightAt(x, z);
    tp.setY(i, y);
    const n = 0.5 + 0.5 * fbm2(x * 0.03, z * 0.03, 3);
    c.copy(cA).lerp(cB, n);
    c.lerp(cDry, 0.45 * smoothstep(0.25, 0.75, 0.5 + 0.5 * noise2(x * 0.018 + 9, z * 0.018)));
    const pd = polyDist(x, z, PATH) + noise2(x * 0.3, z * 0.3) * 0.35;
    c.lerp(cDirt, 1 - smoothstep(1.0, 1.9, pd));
    if (y < -0.35) c.lerp(cBank, clamp((-0.35 - y) * 2, 0, 1));
    tcol[i * 3] = c.r; tcol[i * 3 + 1] = c.g; tcol[i * 3 + 2] = c.b;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(tcol, 3));
  tg.computeVertexNormals();
  const terrain = new THREE.Mesh(tg, new THREE.MeshLambertMaterial({ vertexColors: true }));
  terrain.receiveShadow = true;
  scene.add(terrain);

  // water
  const water = new THREE.Mesh(new THREE.PlaneGeometry(500, 540), new THREE.MeshStandardMaterial({
    color: '#35508a', roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.88,
  }));
  water.rotation.x = -Math.PI / 2; water.position.set(0, -0.62, -60);
  scene.add(water);

  // grass in the view wedge
  const fwd = new THREE.Vector2(VILLAGE.x, VILLAGE.z).normalize();
  const fwdA = Math.atan2(fwd.x, -fwd.y);
  const blades = [];
  const N = 70000;
  for (let k = 0; k < N * 1.5 && blades.length < N; k++) {
    const r = 0.4 + 84 * Math.pow(rng(), 1.75);
    const a = fwdA + (rng() * 2 - 1) * 1.12;
    const x = Math.sin(a) * r, z = 6 - Math.cos(a) * r;
    const y = heightAt(x, z);
    if (y < -0.3) continue;
    if (polyDist(x, z, PATH) < 1.2 && rng() < 0.9) continue;
    const far = 1 + r / 38;
    blades.push({ x, y: y - 0.03, z, h: (0.32 + rng() * 0.36) * (1 + r / 110), w: (0.07 + rng() * 0.05) * far, rot: rng() * Math.PI * 2 });
  }
  const grass = createBladeMesh(blades, rng);
  scene.add(grass);

  // flowers
  const fgeo = clean(new THREE.OctahedronGeometry(0.075, 0));
  fgeo.translate(0, 1, 0);
  paint(fgeo, (c) => c.setRGB(1, 1, 1));
  const FN = 3200;
  const flowers = new THREE.InstancedMesh(fgeo, flowerMaterial, FN);
  const fc = ['#8ff5ff', '#c9a8ff', '#e8fbff', '#7fb8ff'].map((h) => new THREE.Color(h));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3();
  let fi = 0;
  for (let k = 0; k < FN * 6 && fi < FN; k++) {
    const r = 3 + 56 * Math.pow(rng(), 1.4);
    const a = fwdA + (rng() * 2 - 1) * 1.1;
    const x = Math.sin(a) * r, z = 6 - Math.cos(a) * r;
    if (noise2(x * 0.07 + 4, z * 0.07) < 0.05 && rng() < 0.85) continue;
    const y = heightAt(x, z);
    if (y < -0.3 || polyDist(x, z, PATH) < 1.4) continue;
    const h = 0.38 + rng() * 0.3;
    const sz = 0.5 + rng() * 0.4 + r / 50;
    p3.set(x, y, z); q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28); s3.set(sz, h, sz);
    m4.compose(p3, q, s3); flowers.setMatrixAt(fi, m4);
    flowers.setColorAt(fi, fc[Math.floor(rng() * fc.length)].clone().multiplyScalar(1.0));
    fi++;
  }
  flowers.count = fi; flowers.frustumCulled = false;
  scene.add(flowers);

  // distant forest (non-destructible, instanced)
  const farTrees = [];
  const treeGeos = [makeTreeGeometry(mulberry32(7), 'broad', 1), makeTreeGeometry(mulberry32(8), 'broad', 1), makeTreeGeometry(mulberry32(9), 'pine', 1)];
  const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const lists = [[], [], []];
  for (let k = 0; k < 2600 && lists[0].length + lists[1].length + lists[2].length < 420; k++) {
    const r = 58 + 150 * rng();
    const a = fwdA + (rng() * 2 - 1) * 1.35;
    const x = Math.sin(a) * r, z = -Math.cos(a) * r;
    const dv = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
    if (dv < 30) continue;
    if (Math.abs(a - fwdA) < 0.16 && r < 90) continue;
    if (polyDist(x, z, RIVER) < 7) continue;
    if (noise2(x * 0.03, z * 0.03) < -0.15) continue; // clumps & clearings
    const y = heightAt(x, z);
    const t = rng() < 0.4 ? 2 : (rng() < 0.5 ? 0 : 1);
    lists[t].push({ x, y: y - 0.2, z, s: 0.9 + rng() * 0.9, rot: rng() * 6.28 });
  }
  lists.forEach((L, t) => {
    const im = new THREE.InstancedMesh(treeGeos[t], treeMat, L.length);
    L.forEach((o, i) => {
      p3.set(o.x, o.y, o.z); q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.rot); s3.setScalar(o.s);
      m4.compose(p3, q, s3); im.setMatrixAt(i, m4);
    });
    im.castShadow = true;
    scene.add(im); farTrees.push(im);
  });

  // mountains
  const mMat = new THREE.MeshLambertMaterial({ color: '#47476f', flatShading: true });
  for (let k = 0; k < 16; k++) {
    const a = fwdA + (k / 15 - 0.5) * 2.9 + (rng() - 0.5) * 0.12;
    const r = 330 + rng() * 90;
    const h = 45 + rng() * 70, rad = 60 + rng() * 60;
    const m = new THREE.Mesh(new THREE.ConeGeometry(rad, h, 7, 1), mMat);
    m.position.set(Math.sin(a) * r, h / 2 - 8, -Math.cos(a) * r);
    m.rotation.y = rng() * 6;
    scene.add(m);
  }

  // clouds
  const clouds = [];
  const cMat = new THREE.MeshLambertMaterial({ color: '#d9b8d0', emissive: new THREE.Color('#5a4a7a'), emissiveIntensity: 0.6, flatShading: true, fog: false });
  for (let k = 0; k < 18; k++) {
    const parts = [];
    const n = 5 + Math.floor(rng() * 6);
    for (let j = 0; j < n; j++) {
      const r = 6 + rng() * 8;
      const g = new THREE.IcosahedronGeometry(r, 1);
      g.scale(1, 0.5, 0.75);
      g.translate((j - n / 2) * 7 + rng() * 4, rng() * 3, (rng() - 0.5) * 8);
      parts.push(g);
    }
    const mesh = new THREE.Mesh(mergeGeometries(parts), cMat);
    const a = fwdA + (rng() * 2 - 1) * 1.6;
    const r = 170 + rng() * 220;
    mesh.position.set(Math.sin(a) * r, 70 + rng() * 45, -Math.cos(a) * r);
    mesh.rotation.y = rng() * 0.6 - 0.3;
    mesh.userData.speed = 1.2 + rng() * 1.6;
    scene.add(mesh); clouds.push(mesh);
  }

  // gust & shock animation state
  const gusts = [];
  const shocks = [];
  function gust(origin, dir, strength, speed = 45, maxDist = 95) {
    gusts.push({ origin: origin.clone(), dir: dir.clone().setY(0).normalize(), strength, speed, maxDist, t: 0 });
  }
  function shock(pos, strength = 1, speed = 16, dur = 1.2) {
    shocks.push({ x: pos.x, z: pos.z, strength, speed, dur, t: 0, hold: false });
    if (shocks.length > 4) shocks.shift();
  }

  function update(t, dt) {
    grassUniforms.uTime.value = t;
    for (const c of clouds) { c.position.x += c.userData.speed * dt; if (c.position.x > 420) c.position.x = -420; }
    // gusts (only the strongest live one drives the shader)
    let g = null;
    for (let i = gusts.length - 1; i >= 0; i--) {
      const q = gusts[i]; q.t += dt;
      if (q.t * q.speed > q.maxDist + 20) { gusts.splice(i, 1); continue; }
      if (!g || q.strength > g.strength) g = q;
    }
    if (g) {
      grassUniforms.uGustO.value.copy(g.origin); grassUniforms.uGustD.value.copy(g.dir);
      const fade = 1 - smoothstep(g.maxDist * 0.6, g.maxDist + 20, g.t * g.speed);
      grassUniforms.uGust.value.set(g.t * g.speed, g.strength * 1.6 * fade);
    } else grassUniforms.uGust.value.set(0, 0);
    const U = grassUniforms.uShock.value;
    for (let i = 0; i < 4; i++) {
      const s = shocks[i];
      if (!s) { U[i].set(0, 0, 0, 0); continue; }
      s.t += dt;
      const k = s.t / s.dur;
      if (k >= 1) { shocks.splice(i, 1); U[i].set(0, 0, 0, 0); i--; continue; }
      U[i].set(s.x, s.z, s.t * s.speed, s.strength * (1 - k) * (1 - k));
    }
  }

  return { terrain, grass, flowers, sun, hemi, update, gust, shock, shocks, water };
}

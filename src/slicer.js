// Real plane slicing of closed, non-indexed meshes (position + normal + color).
// Triangles are clipped against the plane, the cut edges are chained into loops
// and each loop is capped so both halves stay solid.
import * as THREE from 'three';

function lessP(a, b) {
  if (a[0] !== b[0]) return a[0] < b[0];
  if (a[1] !== b[1]) return a[1] < b[1];
  return a[2] < b[2];
}
function vert(pos, nor, col, i, n, k) {
  const p = [pos[i], pos[i + 1], pos[i + 2]];
  return { p, n: [nor[i], nor[i + 1], nor[i + 2]], c: [col[i], col[i + 1], col[i + 2]], d: n.x * p[0] + n.y * p[1] + n.z * p[2] + k };
}
// canonical edge ordering → identical intersection points for shared edges
function cross(a, b) {
  if (lessP(b.p, a.p)) { const t = a; a = b; b = t; }
  const t = a.d / (a.d - b.d);
  const L = (x, y) => x + (y - x) * t;
  const nx = L(a.n[0], b.n[0]), ny = L(a.n[1], b.n[1]), nz = L(a.n[2], b.n[2]);
  const nl = Math.hypot(nx, ny, nz) || 1;
  return { p: [L(a.p[0], b.p[0]), L(a.p[1], b.p[1]), L(a.p[2], b.p[2])], n: [nx / nl, ny / nl, nz / nl], c: [L(a.c[0], b.c[0]), L(a.c[1], b.c[1]), L(a.c[2], b.c[2])], d: 0 };
}
function tri(out, a, b, c) {
  out.p.push(a.p[0], a.p[1], a.p[2], b.p[0], b.p[1], b.p[2], c.p[0], c.p[1], c.p[2]);
  out.n.push(a.n[0], a.n[1], a.n[2], b.n[0], b.n[1], b.n[2], c.n[0], c.n[1], c.n[2]);
  out.c.push(a.c[0], a.c[1], a.c[2], b.c[0], b.c[1], b.c[2], c.c[0], c.c[1], c.c[2]);
}
const key = (p) => `${Math.round(p[0] * 1e4)}|${Math.round(p[1] * 1e4)}|${Math.round(p[2] * 1e4)}`;

function buildLoops(segs) {
  const map = new Map();
  segs.forEach((s, i) => {
    for (const e of s) { const k = key(e.p); let a = map.get(k); if (!a) map.set(k, (a = [])); a.push(i); }
  });
  const used = new Uint8Array(segs.length), loops = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const loop = [segs[i][0], segs[i][1]];
    const startK = key(loop[0].p);
    let curK = key(loop[1].p), guard = 0;
    while (curK !== startK && guard++ < 200000) {
      const cands = map.get(curK) || [];
      let next = -1;
      for (const j of cands) if (!used[j]) { next = j; break; }
      if (next < 0) break;
      used[next] = 1;
      const s = segs[next];
      const other = key(s[0].p) === curK ? s[1] : s[0];
      loop.push(other);
      curK = key(other.p);
    }
    if (curK === startK) loop.pop();
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

function capTri(out, c, a, b, N, col) {
  const ux = a[0] - c[0], uy = a[1] - c[1], uz = a[2] - c[2];
  const vx = b[0] - c[0], vy = b[1] - c[1], vz = b[2] - c[2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  if (cx * N[0] + cy * N[1] + cz * N[2] < 0) { const t = a; a = b; b = t; }
  out.p.push(c[0], c[1], c[2], a[0], a[1], a[2], b[0], b[1], b[2]);
  for (let i = 0; i < 3; i++) { out.n.push(N[0], N[1], N[2]); out.c.push(col[0], col[1], col[2]); }
}

function toGeo(o) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(o.n, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(o.c, 3));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

/**
 * @param geo   non-indexed BufferGeometry with position/normal/color
 * @param plane THREE.Plane in the geometry's local space; "front" = positive side
 * @returns {front, back, loops} or null when the plane misses the mesh
 */
export function sliceGeometry(geo, plane, capColor, capMix = 0.6) {
  const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, col = geo.attributes.color.array;
  const n = plane.normal, k = plane.constant;
  const F = { p: [], n: [], c: [] }, B = { p: [], n: [], c: [] }, segs = [];
  for (let i = 0; i < pos.length; i += 9) {
    const v0 = vert(pos, nor, col, i, n, k), v1 = vert(pos, nor, col, i + 3, n, k), v2 = vert(pos, nor, col, i + 6, n, k);
    const f0 = v0.d >= 0, f1 = v1.d >= 0, f2 = v2.d >= 0;
    if (f0 && f1 && f2) { tri(F, v0, v1, v2); continue; }
    if (!f0 && !f1 && !f2) { tri(B, v0, v1, v2); continue; }
    const v = [v0, v1, v2], pf = [], pb = [], cut = [];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3], af = a.d >= 0;
      (af ? pf : pb).push(a);
      if (af !== (b.d >= 0)) { const m = cross(a, b); pf.push(m); pb.push(m); cut.push(m); }
    }
    for (let j = 1; j < pf.length - 1; j++) tri(F, pf[0], pf[j], pf[j + 1]);
    for (let j = 1; j < pb.length - 1; j++) tri(B, pb[0], pb[j], pb[j + 1]);
    if (cut.length === 2 && key(cut[0].p) !== key(cut[1].p)) segs.push(cut);
  }
  if (!F.p.length || !B.p.length || !segs.length) return null;
  const loops = buildLoops(segs);
  const Nf = [-n.x, -n.y, -n.z], Nb = [n.x, n.y, n.z];
  const loopInfo = [];
  for (const loop of loops) {
    const cen = [0, 0, 0], avg = [0, 0, 0];
    for (const v of loop) for (let a = 0; a < 3; a++) { cen[a] += v.p[a]; avg[a] += v.c[a]; }
    for (let a = 0; a < 3; a++) { cen[a] /= loop.length; avg[a] /= loop.length; }
    const cc = [0, 1, 2].map((a) => avg[a] * 0.7 * (1 - capMix) + [capColor.r, capColor.g, capColor.b][a] * capMix);
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i].p, b = loop[(i + 1) % loop.length].p;
      capTri(F, cen, a, b, Nf, cc);
      capTri(B, cen, a, b, Nb, cc);
    }
    loopInfo.push({ center: new THREE.Vector3(...cen), points: loop.filter((_, i) => i % Math.max(1, Math.floor(loop.length / 10)) === 0).map((v) => new THREE.Vector3(...v.p)) });
  }
  return { front: toGeo(F), back: toGeo(B), loops: loopInfo };
}

// Destructible world: a voxel village (instanced blocks with structural support),
// slicable meshes (trees, hills, rocks) and the operations spells use on them.
import * as THREE from 'three';
import { Body, supportSamples } from './physics.js';
import { heightAt, makeTreeGeometry, makeHillGeometry, makeRockGeometry, createBladeMesh } from './world.js';
import { sliceGeometry } from './slicer.js';
import { mulberry32 } from './noise.js';

const STATIC = 0, DYN = 1, DEAD = 2;
const MAXB = 9000;
const UP = new THREE.Vector3(0, 1, 0), ONE = new THREE.Vector3(1, 1, 1);
const _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _r = new THREE.Vector3(), _p = new THREE.Vector3(),
  _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0).setPosition(0, -999, 0);
const CHAR = new THREE.Color('#2b2522'), ICE = new THREE.Color('#bfeaff');
const key = (x, y, z) => x + ',' + y + ',' + z;
const NB = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const rs = () => Math.random() * 2 - 1;

class Structure {
  constructor(id, x, z, rotY, s = 0.5) {
    this.id = id; this.s = s;
    this.origin = new THREE.Vector3(x, heightAt(x, z) - 0.02, z);
    this.q = new THREE.Quaternion().setFromAxisAngle(UP, rotY);
    this.cells = new Map();
    this.center = new THREE.Vector3(); this.radius = 1;
  }
  cellWorld(ix, iy, iz, out = new THREE.Vector3()) {
    return out.set((ix + 0.5) * this.s, (iy + 0.5) * this.s, (iz + 0.5) * this.s).applyQuaternion(this.q).add(this.origin);
  }
}

export class Destruction {
  constructor(game) {
    this.g = game; this.scene = game.scene; this.physics = game.physics;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), MAXB);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mesh.count = 0;
    this.scene.add(this.mesh);
    this.bpos = []; this.bquat = []; this.bsize = new Float32Array(MAXB); this.state = new Uint8Array(MAXB);
    this.bst = []; this.cell = []; this.baseCol = []; this.col = []; this.bbody = [];
    for (let i = 0; i < MAXB; i++) { this.bpos.push(new THREE.Vector3()); this.bquat.push(new THREE.Quaternion()); this.col.push(new THREE.Color()); }
    this.n = 0;
    this.structures = []; this.props = []; this.slicables = []; this.timers = []; this.anims = []; this.toShatter = [];
    this.burning = [];
    this.time = 0; this.impactBudget = 0;
    this.rockMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.hillMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.downRay = new THREE.Raycaster();
    this._syncBody = this._syncBody.bind(this);
    this._onImpact = this._onImpact.bind(this);
    this._onDead = this._onDead.bind(this);
  }

  // ---------------------------------------------------------------- blocks
  writeMatrix(i) {
    _s.setScalar(this.bsize[i]);
    _m.compose(this.bpos[i], this.bquat[i], _s);
    this.mesh.setMatrixAt(i, _m);
    this.matDirty = true;
  }
  addBlock(st, ix, iy, iz, hex, jitter = 0.06, rng = Math.random) {
    const k = key(ix, iy, iz);
    if (st.cells.has(k) || this.n >= MAXB) return -1;
    const i = this.n++;
    const c = new THREE.Color(hex);
    c.offsetHSL(0, 0, (rng() - 0.5) * jitter);
    this.baseCol[i] = c.clone(); this.col[i].copy(c);
    this.mesh.setColorAt(i, c);
    this.bsize[i] = st.s; this.state[i] = STATIC; this.bst[i] = st; this.cell[i] = [ix, iy, iz]; this.bbody[i] = null;
    st.cells.set(k, i);
    st.cellWorld(ix, iy, iz, this.bpos[i]);
    this.bquat[i].copy(st.q);
    this.writeMatrix(i);
    return i;
  }
  tint(i, color, amt) {
    this.col[i].lerp(color, Math.min(1, amt));
    this.mesh.setColorAt(i, this.col[i]);
    this.colDirty = true;
  }
  hideBlock(i) { this.state[i] = DEAD; this.mesh.setMatrixAt(i, ZERO_M); this.matDirty = true; }
  newStructure(x, z, rot, s = 0.5) { const st = new Structure(this.structures.length, x, z, rot, s); this.structures.push(st); return st; }
  finishStructure(st) {
    st.center.set(0, 0, 0);
    for (const i of st.cells.values()) st.center.add(this.bpos[i]);
    st.center.divideScalar(Math.max(1, st.cells.size));
    let r = 0;
    for (const i of st.cells.values()) r = Math.max(r, this.bpos[i].distanceTo(st.center));
    st.radius = r + st.s;
  }

  // ---------------------------------------------------------------- builders
  buildHouse(x, z, rot, W, D, H, roofHex, rng) {
    const st = this.newStructure(x, z, rot);
    const x0 = -(W >> 1), z0 = -(D >> 1);
    const plaster = '#efe6d3', beam = '#5b3b26', stone = '#8d8780', glass = '#9fc4de', door = '#4b2f1d';
    const roofA = new THREE.Color(roofHex), roofB = roofA.clone().multiplyScalar(0.82);
    const doorX = (W >> 1) - 1;
    for (let y = 0; y < H; y++) for (let ix = 0; ix < W; ix++) for (let iz = 0; iz < D; iz++) {
      const ex = ix === 0 || ix === W - 1, ez = iz === 0 || iz === D - 1;
      if (!ex && !ez) continue;
      let col = plaster;
      const winRow = (y >= 2 && y <= 3) || (H > 6 && y === H - 2);
      if (y === 0) col = stone;
      else if (ex && ez) col = beam;
      else if (y === H - 1 || y === 1) col = beam;
      else if ((ez && ix % 4 === 0) || (ex && iz % 4 === 0)) col = beam;
      else if (winRow && ((ez && ix % 4 === 2) || (ex && iz % 4 === 2))) col = glass;
      if (iz === 0 && (ix === doorX || ix === doorX + 1) && y >= 1 && y <= 3) col = door;
      this.addBlock(st, x0 + ix, y, z0 + iz, col, 0.05, rng);
    }
    for (let k = 0; ; k++) {
      const y = H + k, ridge = k >= D - k - 1, zs = [];
      if (ridge) for (let zz = k - 1; zz <= D - k; zz++) zs.push(zz);
      else zs.push(k - 1, k, D - k - 1, D - k);
      for (let ix = -1; ix <= W; ix++) for (const zz of zs) this.addBlock(st, x0 + ix, y, z0 + zz, ((zz + k) & 1) ? roofA : roofB, 0.07, rng);
      for (let zz = k + 1; zz <= D - k - 2; zz++) for (const ix of [0, W - 1]) this.addBlock(st, x0 + ix, y, z0 + zz, zz % 4 === 0 ? beam : plaster, 0.05, rng);
      if (ridge) break;
    }
    const cx = x0 + W - 3, cz = z0 + D - 3;
    for (let y = H; y < H + (D >> 1) + 2; y++) this.addBlock(st, cx, y, cz, '#7c7670', 0.1, rng);
    this.finishStructure(st);
    return st;
  }

  buildTower(x, z, rot, N, H, rng) {
    const st = this.newStructure(x, z, rot);
    const o = -(N >> 1);
    const stones = ['#9c9ca1', '#8a8b90', '#a9a6a0', '#7f8086', '#95938d'];
    const pick = () => stones[Math.floor(rng() * stones.length)];
    for (let y = 0; y < H; y++) for (let ix = 0; ix < N; ix++) for (let iz = 0; iz < N; iz++) {
      const edge = ix === 0 || ix === N - 1 || iz === 0 || iz === N - 1;
      if (!edge && y !== H - 1) continue;
      let col = pick();
      if (y % 8 === 0) col = '#77787d';
      const mid = (ix === (N >> 1) || ix === (N >> 1) - 1) && (iz === 0 || iz === N - 1);
      if (mid && (y % 7 === 4 || y % 7 === 5) && y > 3) col = '#26262c';
      this.addBlock(st, o + ix, y, o + iz, col, 0.08, rng);
    }
    for (let ix = -1; ix <= N; ix++) for (let iz = -1; iz <= N; iz++) {
      const ring = ix <= 0 || ix >= N - 1 || iz <= 0 || iz >= N - 1;
      if (!ring) continue;
      this.addBlock(st, o + ix, H, o + iz, '#86878c', 0.08, rng);
      const outer = ix === -1 || ix === N || iz === -1 || iz === N;
      if (outer && ((ix + iz) & 1) === 0) this.addBlock(st, o + ix, H + 1, o + iz, pick(), 0.08, rng);
    }
    this.finishStructure(st);
    // floating crystal above the spire
    const top = st.cellWorld(o + (N >> 1), H - 1, o + (N >> 1)); top.y += st.s * 0.5;
    const gem = new THREE.Group();
    const cry = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), new THREE.MeshStandardMaterial({ color: '#9ffcec', emissive: '#2fd6c0', emissiveIntensity: 1.4, flatShading: true }));
    cry.scale.y = 1.7; cry.position.y = 2.4; gem.add(cry);
    gem.position.copy(top);
    this.addProp(gem, st, key(o + (N >> 1), H - 1, o + (N >> 1)), { wave: (t) => { cry.rotation.y = t * 0.8; cry.position.y = 2.4 + Math.sin(t * 1.6) * 0.18; } });
    return st;
  }

  buildStoneRing(x, z, radius, rng) {
    const stones = ['#8f93b5', '#7e82a6', '#a3a6c4'];
    const pick = () => stones[Math.floor(rng() * stones.length)];
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      const st = this.newStructure(x + Math.cos(a) * radius, z + Math.sin(a) * radius, -a + Math.PI / 2);
      const h = 8 + Math.floor(rng() * 5);
      for (let y = 0; y < h; y++) for (let ix = -1; ix <= 1; ix++) for (let iz = 0; iz < 2; iz++)
        this.addBlock(st, ix, y, iz, y === h - 1 ? '#7ff0e0' : pick(), 0.1, rng);
      this.finishStructure(st);
    }
  }

  buildWall(x0, z0, x1, z1, rng) {
    const L = Math.hypot(x1 - x0, z1 - z0), rot = Math.atan2(-(z1 - z0), x1 - x0);
    const st = this.newStructure(x0, z0, rot);
    const n = Math.round(L / st.s);
    for (let i = 0; i < n; i++) {
      const h = 2 + (rng() < 0.3 ? 1 : 0);
      for (let y = 0; y < h; y++) this.addBlock(st, i, y, 0, rng() < 0.5 ? '#8e8c88' : '#a3a09a', 0.12, rng);
    }
    this.finishStructure(st);
  }

  buildBale(x, z, rot, rng) {
    const st = this.newStructure(x, z, rot);
    for (let ix = 0; ix < 3; ix++) for (let y = 0; y < 2; y++) for (let iz = 0; iz < 2; iz++)
      this.addBlock(st, ix, y, iz, ix === 1 ? '#c99f3c' : '#dcb84f', 0.08, rng);
    this.finishStructure(st);
  }

  // ---------------------------------------------------------------- props
  addProp(obj, st, cellKey, opts = {}) {
    this.scene.add(obj);
    this.props.push({ obj, st, i: st.cells.get(cellKey), body: null, local: new THREE.Matrix4(), wave: opts.wave || null, spin: opts.spin || null });
  }
  attachProps(set, body) {
    for (const p of this.props) {
      if (p.body || !set.has(p.i)) continue;
      p.body = body; body.props.push(p); p.spin = null;
      p.obj.updateMatrixWorld(true);
      _m.compose(body.pos, body.quat, ONE).invert();
      p.local.multiplyMatrices(_m, p.obj.matrixWorld);
    }
  }

  // ---------------------------------------------------------------- slicables
  addSlicable(mesh, kind, opts = {}) {
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.scene.add(mesh);
    const sl = { mesh, kind, cap: opts.cap || new THREE.Color('#d9b98a'), capMix: opts.capMix ?? 0.55, fixed: !!opts.fixed, attach: opts.attach || [], body: null, centered: false, burn: 0, frozen: 0 };
    this.slicables.push(sl);
    return sl;
  }
  addTree(x, z, kind, rng, scale = 1) {
    const geo = makeTreeGeometry(rng, kind, 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.position.set(x, heightAt(x, z) - 0.05, z);
    mesh.rotation.y = rng() * Math.PI * 2;
    mesh.scale.setScalar(scale);
    return this.addSlicable(mesh, 'tree', { cap: new THREE.Color('#e3c08c'), capMix: 0.5 });
  }
  addHill(x, z, rx, rz, H, rot, seed, rng) {
    const { geo, surfaceY } = makeHillGeometry(rx, rz, H, seed);
    const mesh = new THREE.Mesh(geo, this.hillMat);
    mesh.position.set(x, heightAt(x, z) - 0.25, z);
    mesh.rotation.y = rot;
    const blades = [];
    const N = Math.floor(rx * rz * 62);
    for (let k = 0; k < N; k++) {
      const rr = Math.sqrt(rng()) * 0.96, a = rng() * Math.PI * 2;
      const lx = Math.cos(a) * rr * rx, lz = Math.sin(a) * rr * rz, ly = surfaceY(lx, lz);
      if (ly < 0.15) continue;
      blades.push({ x: lx, y: ly - 0.03, z: lz, h: 0.34 + rng() * 0.34, w: 0.08 + rng() * 0.05, rot: rng() * 6.28 });
    }
    const bm = createBladeMesh(blades, rng);
    mesh.add(bm);
    return this.addSlicable(mesh, 'hill', { cap: new THREE.Color('#77502f'), capMix: 0.9, fixed: true, attach: [bm] });
  }
  addRock(x, z, r, rng) {
    const mesh = new THREE.Mesh(makeRockGeometry(rng, r), this.rockMat);
    mesh.position.set(x, heightAt(x, z) - r * 0.15, z);
    mesh.rotation.set(rng() * 0.3, rng() * 6.28, rng() * 0.3);
    return this.addSlicable(mesh, 'rock', { cap: new THREE.Color('#b9b3a9'), capMix: 0.55 });
  }
  removeSl(sl) {
    const i = this.slicables.indexOf(sl);
    if (i >= 0) this.slicables.splice(i, 1);
    this.scene.remove(sl.mesh);
    sl.mesh.geometry.dispose();
    for (const a of sl.attach) a.dispose?.();
    if (sl.body) { sl.body.dead = true; sl.body.onDead = null; sl.body = null; }
    sl.removed = true;
  }
  recenter(sl) {
    if (sl.centered) return;
    sl.centered = true;
    const geo = sl.mesh.geometry;
    geo.computeBoundingBox();
    const c = geo.boundingBox.getCenter(new THREE.Vector3());
    geo.translate(-c.x, -c.y, -c.z);
    geo.computeBoundingSphere();
    for (const a of sl.attach) {
      for (let j = 0; j < a.count; j++) {
        a.getMatrixAt(j, _m);
        _m.elements[12] -= c.x; _m.elements[13] -= c.y; _m.elements[14] -= c.z;
        a.setMatrixAt(j, _m);
      }
      a.instanceMatrix.needsUpdate = true;
    }
    sl.mesh.position.add(c.multiply(sl.mesh.scale).applyQuaternion(sl.mesh.quaternion));
  }
  makeMeshBody(sl) {
    const mesh = sl.mesh;
    this.recenter(sl);
    const pos = mesh.geometry.attributes.position, sc = mesh.scale.x;
    const pts = [], step = Math.max(1, Math.floor(pos.count / 1500));
    for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3(pos.getX(i) * sc, pos.getY(i) * sc, pos.getZ(i) * sc));
    const body = new Body({ position: mesh.position, quaternion: mesh.quaternion, samples: supportSamples(pts), radius: mesh.geometry.boundingSphere.radius * sc });
    body.kind = 'mesh'; body.sl = sl; body.friction = 0.85; body.restitution = 0.12;
    body.onSync = (b) => { mesh.position.copy(b.pos); mesh.quaternion.copy(b.quat); };
    body.onImpact = this._onImpact; body.onDead = this._onDead;
    sl.body = body;
    this.physics.add(body);
    return body;
  }
  uproot(sl, vel, ang) {
    if (sl.body || sl.fixed || sl.removed) return sl.body;
    const b = this.makeMeshBody(sl);
    if (vel) b.vel.copy(vel);
    if (ang) b.ang.copy(ang);
    return b;
  }
  slCenter(sl, out) {
    const bs = sl.mesh.geometry.boundingSphere;
    return out.copy(bs.center).multiply(sl.mesh.scale).applyQuaternion(sl.mesh.quaternion).add(sl.mesh.position);
  }

  // ---------------------------------------------------------------- bodies
  makeBlockBody(i) {
    const h = this.bsize[i] * 0.5;
    const samples = [];
    for (const sx of [-h, h]) for (const sy of [-h, h]) for (const sz of [-h, h]) samples.push(new THREE.Vector3(sx, sy, sz));
    const b = new Body({ position: this.bpos[i], quaternion: this.bquat[i], samples, radius: h * 1.732 });
    b.kind = 'block';
    b.blocks = [{ i, lp: new THREE.Vector3(), lq: new THREE.Quaternion() }];
    b.onSync = this._syncBody; b.onImpact = this._onImpact; b.onDead = this._onDead;
    this.detachCell(i, b);
    this.attachProps(new Set([i]), b);
    this.physics.add(b);
    return b;
  }
  makeChunkBody(list) {
    const com = new THREE.Vector3();
    for (const i of list) com.add(this.bpos[i]);
    com.divideScalar(list.length);
    const q = this.bquat[list[0]].clone(), qi = q.clone().invert();
    const blocks = [], corners = [];
    let rad = 0;
    for (const i of list) {
      const lp = this.bpos[i].clone().sub(com).applyQuaternion(qi);
      const lq = qi.clone().multiply(this.bquat[i]);
      blocks.push({ i, lp, lq });
      const h = this.bsize[i] * 0.5;
      for (const sx of [-h, h]) for (const sy of [-h, h]) for (const sz of [-h, h]) corners.push(new THREE.Vector3(lp.x + sx, lp.y + sy, lp.z + sz));
      rad = Math.max(rad, lp.length() + h * 1.732);
    }
    const b = new Body({ position: com, quaternion: q, samples: supportSamples(corners), radius: rad });
    b.kind = 'chunk'; b.blocks = blocks;
    b.restitution = 0.1; b.friction = 0.8;
    b.onSync = this._syncBody; b.onImpact = this._onImpact; b.onDead = this._onDead;
    for (const i of list) this.detachCell(i, b);
    this.attachProps(new Set(list), b);
    this.physics.add(b);
    return b;
  }
  detachCell(i, body) {
    if (this.state[i] === STATIC) {
      const st = this.bst[i], c = this.cell[i];
      st.cells.delete(key(c[0], c[1], c[2]));
    }
    this.state[i] = DYN;
    this.bbody[i] = body;
  }
  _syncBody(b) {
    for (const e of b.blocks) {
      const i = e.i;
      this.bpos[i].copy(e.lp).applyQuaternion(b.quat).add(b.pos);
      this.bquat[i].copy(b.quat).multiply(e.lq);
      this.writeMatrix(i);
    }
    for (const p of b.props) {
      _m.compose(b.pos, b.quat, ONE).multiply(p.local);
      _m.decompose(p.obj.position, p.obj.quaternion, p.obj.scale);
    }
  }
  _onDead(b) {
    if (b.blocks) for (const e of b.blocks) this.hideBlock(e.i);
    for (const p of b.props) p.obj.visible = false;
    if (b.sl) { b.sl.body = null; this.removeSl(b.sl); }
  }
  _onImpact(b, speed, p) {
    if (b.kind === 'chunk' && speed > 2.0 && !b.user.shatter && b.age > 0.05) { b.user.shatter = true; this.toShatter.push(b); }
    if (speed > 3.2 && this.impactBudget > 0) {
      this.impactBudget--;
      const big = b.kind !== 'block';
      this.g.fx.dust(p, big ? Math.min(2.6, 0.8 + b.radius * 0.35) : 0.55, big ? 10 : 3);
      this.g.sfx.crumble(Math.min(1, speed / 12) * (big ? 1 : 0.45));
    }
  }
  shatter(b) {
    if (b.dead) return;
    b.dead = true; b.onDead = null;
    const props = b.props; b.props = [];
    for (const p of props) p.body = null;
    for (const e of b.blocks) {
      const i = e.i;
      const nb = this.makeBlockBody(i);
      _r.subVectors(this.bpos[i], b.pos);
      nb.vel.crossVectors(b.ang, _r).add(b.vel).multiplyScalar(0.7);
      nb.vel.x += rs() * 1.6; nb.vel.y += Math.random() * 2.2; nb.vel.z += rs() * 1.6;
      nb.ang.set(rs() * 5, rs() * 5, rs() * 5);
    }
    this.g.fx.dust(b.pos, Math.min(3.2, 1 + b.radius * 0.4), 16);
    this.g.sfx.crumble(1);
  }

  // ---------------------------------------------------------------- support
  components(st, list) {
    const set = new Set(), out = [], seen = new Set();
    for (const i of list) set.add(key(...this.cell[i]));
    for (const i of list) {
      const k0 = key(...this.cell[i]);
      if (seen.has(k0)) continue;
      seen.add(k0);
      const comp = [], stack = [i];
      while (stack.length) {
        const j = stack.pop(); comp.push(j);
        const [x, y, z] = this.cell[j];
        for (const d of NB) {
          const kk = key(x + d[0], y + d[1], z + d[2]);
          if (set.has(kk) && !seen.has(kk)) { seen.add(kk); stack.push(st.cells.get(kk)); }
        }
      }
      out.push(comp);
    }
    return out;
  }
  supportCheck(st) {
    if (!st.cells.size) return [];
    const reached = new Set(), queue = [];
    for (const [k, i] of st.cells) if (this.cell[i][1] === 0) { reached.add(k); queue.push(i); }
    while (queue.length) {
      const i = queue.pop(), [x, y, z] = this.cell[i];
      for (const d of NB) {
        const kk = key(x + d[0], y + d[1], z + d[2]);
        if (reached.has(kk)) continue;
        const j = st.cells.get(kk);
        if (j !== undefined) { reached.add(kk); queue.push(j); }
      }
    }
    const loose = [];
    for (const [k, i] of st.cells) if (!reached.has(k)) loose.push(i);
    if (!loose.length) return [];
    const bodies = [];
    for (const comp of this.components(st, loose)) {
      const b = comp.length > 1 ? this.makeChunkBody(comp) : this.makeBlockBody(comp[0]);
      b.vel.set(rs() * 0.3, 0, rs() * 0.3);
      b.ang.set(rs() * 0.25, rs() * 0.25, rs() * 0.25);
      bodies.push(b);
    }
    return bodies;
  }

  // ---------------------------------------------------------------- spell API
  staticBlocksNear(c, r) {
    const out = [], r2 = r * r;
    for (let i = 0; i < this.n; i++) if (this.state[i] === STATIC && this.bpos[i].distanceToSquared(c) < r2) out.push(i);
    return out;
  }
  hitStatic(p, r) {
    for (let i = 0; i < this.n; i++) {
      if (this.state[i] !== STATIC) continue;
      const rr = r + this.bsize[i] * 0.6;
      if (this.bpos[i].distanceToSquared(p) < rr * rr) return true;
    }
    for (const sl of this.slicables) {
      if (sl.kind === 'hill') continue;
      const rad = sl.mesh.geometry.boundingSphere.radius * sl.mesh.scale.x * 0.7;
      if (this.slCenter(sl, _v).distanceToSquared(p) < (rad + r) * (rad + r)) return true;
    }
    return false;
  }
  // detach static blocks near c into single bodies, nearest first
  detachNear(c, r, max = 200) {
    const list = this.staticBlocksNear(c, r).map((i) => [i, this.bpos[i].distanceToSquared(c)]);
    list.sort((a, b) => a[1] - b[1]);
    if (list.length > max) list.length = max;
    const touched = new Set(), bodies = [];
    for (const [i] of list) {
      if (this.state[i] !== STATIC) continue;
      touched.add(this.bst[i]);
      bodies.push(this.makeBlockBody(i));
    }
    for (const st of touched) bodies.push(...this.supportCheck(st));
    return bodies;
  }
  slicablesNear(c, r, includeBodies = false) {
    const out = [];
    for (const sl of this.slicables) {
      if (sl.fixed || (!includeBodies && sl.body)) continue;
      const rad = sl.mesh.geometry.boundingSphere.radius * sl.mesh.scale.x;
      if (this.slCenter(sl, _v).distanceTo(c) < r + rad * 0.5) out.push(sl);
    }
    return out;
  }
  explode(c, r, force, opts = {}) {
    const { up = 0.7, char = 0, freeze = 0, burn = false, noBreak = false, maxBlocks = 500 } = opts;
    const touched = new Set();
    if (!noBreak) {
      const r2 = r * r, hits = [];
      for (let i = 0; i < this.n; i++) if (this.state[i] === STATIC) { const d2 = this.bpos[i].distanceToSquared(c); if (d2 < r2) hits.push([i, d2]); }
      hits.sort((a, b) => a[1] - b[1]);
      if (hits.length > maxBlocks) hits.length = maxBlocks;
      for (const [i, d2] of hits) {
        if (this.state[i] !== STATIC) continue;
        touched.add(this.bst[i]);
        const b = this.makeBlockBody(i);
        const fall = 1 - Math.sqrt(d2) / r;
        _v.subVectors(this.bpos[i], c);
        if (_v.lengthSq() < 1e-4) _v.set(rs(), 1, rs());
        _v.normalize(); _v.y += up; _v.normalize();
        b.vel.copy(_v).multiplyScalar(force * (0.3 + 0.7 * fall) * (0.7 + 0.6 * Math.random()));
        b.ang.set(rs() * force * 0.45, rs() * force * 0.45, rs() * force * 0.45);
        if (char) { this.tint(i, CHAR, char * (0.4 + 0.6 * fall)); if (burn && Math.random() < 0.08 && this.burning.length < 70) this.burning.push({ i, t: 1.5 + Math.random() * 2 }); }
        if (freeze) this.tint(i, ICE, freeze * (0.5 + 0.5 * fall));
      }
    }
    const loose = [];
    for (const st of touched) loose.push(...this.supportCheck(st));
    for (const b of loose) if (char) for (const e of b.blocks) this.tint(e.i, CHAR, char * 0.3);
    for (const b of this.physics.bodies) {
      if (b.dead) continue;
      if (b.sl && b.sl.fixed) continue;
      const rr = r * 1.25 + b.radius * 0.5, d = b.pos.distanceTo(c);
      if (d > rr) continue;
      b.wake();
      _v.subVectors(b.pos, c); if (_v.lengthSq() < 1e-4) _v.set(0, 1, 0);
      _v.normalize(); _v.y += up; _v.normalize();
      const k = force * (1 - d / rr) / Math.max(1, b.radius * 0.55);
      b.vel.addScaledVector(_v, k);
      b.ang.x += rs() * k * 0.35; b.ang.y += rs() * k * 0.35; b.ang.z += rs() * k * 0.35;
    }
    for (const sl of this.slicables.slice()) {
      if (sl.fixed) continue;
      const rad = sl.mesh.geometry.boundingSphere.radius * sl.mesh.scale.x;
      const d = this.slCenter(sl, _v2).distanceTo(c);
      if (d > r + rad * 0.6) continue;
      if (burn) sl.burn = 4;
      if (freeze) sl.frozen = Math.min(1, sl.frozen + freeze);
      if (!sl.body && !noBreak && d < r * 0.75 + rad * 0.5) {
        _v.subVectors(_v2, c).setY(0).normalize();
        const k = force * (1 - Math.min(0.9, d / (r + rad))) * 0.55;
        _r.crossVectors(UP, _v).multiplyScalar(k * 0.25);
        this.uproot(sl, _v.multiplyScalar(k).add(_p.set(0, k * 0.55, 0)), _r);
      }
    }
  }
  tintNear(c, r, color, amt) {
    for (const i of this.staticBlocksNear(c, r)) this.tint(i, color, amt);
  }
  surfaceY(x, z) {
    let y = heightAt(x, z);
    this.downRay.set(_p.set(x, 200, z), _v.set(0, -1, 0));
    for (const sl of this.slicables) {
      if (sl.kind !== 'hill') continue;
      const h = this.downRay.intersectObject(sl.mesh, false)[0];
      if (h && h.point.y > y) y = h.point.y;
    }
    return y;
  }
  growTree(p, rng) {
    const kind = rng() < 0.3 ? 'pine' : 'broad';
    const target = 0.75 + rng() * 0.55;
    const sl = this.addTree(p.x, p.z, kind, rng, 0.001);
    sl.mesh.position.y = p.y - 0.05;
    let t = 0;
    this.anims.push((dt) => {
      if (sl.removed || sl.body) return false;
      t += dt;
      const k = Math.min(1, t / 0.85), s = 1 + 2.4 * Math.pow(k - 1, 3) + 1.4 * Math.pow(k - 1, 2);
      sl.mesh.scale.setScalar(Math.max(0.001, target * s));
      return k < 1;
    });
    return sl;
  }

  // ---------------------------------------------------------------- cleave
  cutStructure(st, plane, info) {
    const up = [];
    for (const i of st.cells.values()) if (plane.distanceToPoint(this.bpos[i]) > 0) up.push(i);
    if (!up.length || up.length === st.cells.size) return null;
    const pts = [];
    for (const i of up) if (plane.distanceToPoint(this.bpos[i]) < st.s * 1.2 && Math.random() < 0.35) pts.push(this.bpos[i].clone());
    const n = plane.normal, steep = Math.abs(n.y) < 0.45;
    const nh = _v2.set(n.x, 0, n.z).normalize();
    for (const comp of this.components(st, up)) {
      const b = comp.length > 1 ? this.makeChunkBody(comp) : this.makeBlockBody(comp[0]);
      if (steep) {
        b.vel.copy(n).multiplyScalar(1.2);
        b.ang.crossVectors(UP, nh).multiplyScalar(0.7 + Math.random() * 0.3);
      } else {
        b.vel.copy(info.e2).multiplyScalar(3.2 + 2.8 * info.charge).addScaledVector(n, 0.5);
        b.slide = { n: n.clone(), gScale: 1, friction: 0.12, ground: true, forever: false, time: 1.6, maxDist: b.radius * 0.95 + 0.5, dist: 0 };
        b.ang.set(rs() * 0.15, rs() * 0.15, rs() * 0.15);
      }
    }
    this.supportCheck(st);
    return pts;
  }
  cutSlicable(sl, plane, info) {
    if (sl.removed) return null;
    const mesh = sl.mesh;
    mesh.updateMatrixWorld(true);
    const lp = plane.clone().applyMatrix4(_m.copy(mesh.matrixWorld).invert());
    const res = sliceGeometry(mesh.geometry, lp, sl.cap, sl.capMix);
    if (!res) return null;
    const wasBody = sl.body;
    const oldVel = wasBody ? wasBody.vel.clone() : null, oldAng = wasBody ? wasBody.ang.clone() : null;
    const points = [];
    for (const L of res.loops) for (const p of L.points) points.push(p.applyMatrix4(mesh.matrixWorld));
    const pieces = [];
    for (const [geo, side] of [[res.front, 1], [res.back, -1]]) {
      const m = new THREE.Mesh(geo, mesh.material);
      m.position.copy(mesh.position); m.quaternion.copy(mesh.quaternion); m.scale.copy(mesh.scale);
      const attach = [];
      for (const a of sl.attach) {
        const keep = [];
        for (let j = 0; j < a.count; j++) {
          a.getMatrixAt(j, _m); _p.setFromMatrixPosition(_m);
          if ((lp.distanceToPoint(_p) >= 0) === (side > 0)) keep.push(j);
        }
        if (!keep.length) continue;
        const im = new THREE.InstancedMesh(a.geometry, a.material, keep.length);
        keep.forEach((j, k) => {
          a.getMatrixAt(j, _m); im.setMatrixAt(k, _m);
          if (a.instanceColor) { a.getColorAt(j, _c); im.setColorAt(k, _c); }
        });
        im.receiveShadow = true; im.frustumCulled = false;
        m.add(im); attach.push(im);
      }
      const nsl = this.addSlicable(m, sl.kind, { cap: sl.cap, capMix: sl.capMix, fixed: sl.fixed && side < 0, attach });
      nsl.burn = sl.burn; nsl.frozen = sl.frozen;
      this.recenter(nsl);
      pieces.push(nsl);
    }
    this.removeSl(sl);
    const [front, back] = pieces, n = plane.normal, steep = Math.abs(n.y) < 0.45;
    if (wasBody) {
      for (const [p, s] of [[front, 1], [back, -1]]) {
        const b = this.makeMeshBody(p);
        b.vel.copy(oldVel).addScaledVector(n, 2.2 * s);
        b.ang.copy(oldAng);
      }
    } else if (sl.kind === 'hill') {
      const r = front.mesh.geometry.boundingSphere.radius;
      if (r < 3.2) {
        front.fixed = false;
        const b = this.makeMeshBody(front);
        b.vel.copy(info.e2).multiplyScalar(2).addScaledVector(n, 2);
      } else {
        const b = this.makeMeshBody(front);
        front.fixed = true;
        b.noGround = true;
        b.slide = { n: n.clone(), gScale: steep ? 0 : 1, friction: steep ? 1.4 : 0.5, ground: false, forever: true, time: 0, maxDist: 0, dist: 0 };
        if (steep) b.vel.copy(n).multiplyScalar(2.4).addScaledVector(info.e2, 0.6);
        else b.vel.copy(info.e2).multiplyScalar(3.2 + 2.2 * info.charge);
      }
    } else {
      const fb = this.makeMeshBody(front);
      if (steep) {
        const nh = _v2.set(n.x, 0, n.z).normalize();
        fb.vel.copy(n).multiplyScalar(1.6);
        fb.ang.crossVectors(UP, nh).multiplyScalar(1.3);
        const bb = this.makeMeshBody(back);
        bb.vel.copy(n).multiplyScalar(-1.6);
        bb.ang.crossVectors(UP, nh).multiplyScalar(-1.3);
      } else {
        fb.vel.copy(info.e2).multiplyScalar(2.6 + 2.4 * info.charge).addScaledVector(n, 1.0);
        fb.slide = { n: n.clone(), gScale: 1, friction: 0.2, ground: true, forever: false, time: 1.2, maxDist: 1.4, dist: 0 };
        _v.crossVectors(n, info.e2).multiplyScalar(-0.8);
        fb.ang.copy(_v);
      }
    }
    return points;
  }
  cleave(plane, info) {
    const C = info.origin, fwd = info.forward;
    const targets = [];
    for (const st of this.structures) {
      if (!st.cells.size) continue;
      if (Math.abs(plane.distanceToPoint(st.center)) > st.radius) continue;
      _v.subVectors(st.center, C);
      if (_v.dot(fwd) < -st.radius) continue;
      const d = _v.length();
      if (d > 220) continue;
      targets.push({ d, fn: () => { const pts = this.cutStructure(st, plane, info); if (pts) info.onCut(pts, 'struct'); } });
    }
    for (const sl of this.slicables) {
      const rad = sl.mesh.geometry.boundingSphere.radius * sl.mesh.scale.x;
      const c = this.slCenter(sl, new THREE.Vector3());
      if (Math.abs(plane.distanceToPoint(c)) > rad) continue;
      _v.subVectors(c, C);
      if (_v.dot(fwd) < -rad) continue;
      const d = _v.length();
      if (d > 220) continue;
      targets.push({ d, fn: () => { const pts = this.cutSlicable(sl, plane, info); if (pts) info.onCut(pts, sl.kind); } });
    }
    for (const t of targets) this.timers.push({ at: this.time + info.delay + t.d / info.speed, fn: t.fn });
    return targets.length;
  }
  after(sec, fn) { this.timers.push({ at: this.time + sec, fn }); }

  // ---------------------------------------------------------------- frame
  update(dt) {
    this.time += dt;
    this.impactBudget = 5;
    if (this.timers.length) {
      const due = this.timers.filter((t) => t.at <= this.time);
      if (due.length) { this.timers = this.timers.filter((t) => t.at > this.time); for (const t of due) t.fn(); }
    }
    if (this.anims.length) this.anims = this.anims.filter((f) => f(dt));
    for (const b of this.toShatter) this.shatter(b);
    this.toShatter.length = 0;
    const t = this.g.time;
    for (const p of this.props) { if (p.wave) p.wave(t); if (p.spin && !p.body) p.spin(dt); }
    // burning trees & blocks
    const fx = this.g.fx;
    for (const sl of this.slicables) {
      if (sl.kind !== 'tree') { sl.burn = 0; sl.frozen = 0; continue; }
      if (sl.burn > 0) {
        sl.burn -= dt;
        const rad = sl.mesh.geometry.boundingSphere.radius * sl.mesh.scale.x;
        this.slCenter(sl, _v);
        if (Math.random() < 0.8) fx.flame(_p.set(_v.x + rs() * rad * 0.5, _v.y + Math.random() * rad * 0.5, _v.z + rs() * rad * 0.5), 0.9);
        if (Math.random() < 0.15) fx.smoke(_p, 1.4, 0.18);
        sl.mesh.material.color.lerp(CHAR, dt * 0.25);
      }
      if (sl.frozen > 0 && sl.mesh.material.emissive) {
        sl.mesh.material.emissive.setRGB(0.12 * sl.frozen, 0.3 * sl.frozen, 0.45 * sl.frozen);
        sl.mesh.material.color.lerp(ICE, dt * sl.frozen * 0.8);
        sl.frozen = Math.max(0, sl.frozen - dt * 0.06);
      }
    }
    for (let k = this.burning.length - 1; k >= 0; k--) {
      const b = this.burning[k]; b.t -= dt;
      if (b.t <= 0 || this.state[b.i] === DEAD) { this.burning.splice(k, 1); continue; }
      if (Math.random() < 0.5) fx.flame(this.bpos[b.i], 0.5);
    }
    if (this.matDirty) { this.mesh.instanceMatrix.needsUpdate = true; this.matDirty = false; }
    if (this.colDirty) { this.mesh.instanceColor.needsUpdate = true; this.colDirty = false; }
  }

  // ---------------------------------------------------------------- lifecycle
  build(camPos) {
    const rng = mulberry32(20261201);
    this.buildStoneRing(-3, -46, 6.5, rng);
    this.buildTower(-16, -55, 0.4, 6, 22, rng);
    this.buildTower(11, -57, -0.3, 6, 18, rng);
    this.buildHouse(-17, -40, 0.7, 10, 8, 6, '#2f6f73', rng);
    this.buildHouse(11, -40, -0.6, 10, 8, 6, '#5b4a86', rng);
    this.buildWall(-15, -31, -8.5, -32.2, rng);
    this.buildWall(0.5, -31.6, 6.5, -33.5, rng);
    this.buildBale(2, -37, 0.3, rng);
    this.buildBale(-11.5, -41, -0.5, rng);
    this.buildBale(5.5, -51, 0.9, rng);
    this.mesh.count = this.n;
    this.mesh.instanceColor.needsUpdate = true;
    this.matDirty = true;

    const trees = [[-19, -37, 'broad'], [-21, -52, 'pine'], [-7, -61, 'broad'], [4, -62, 'broad'], [17, -48, 'broad'], [18, -36, 'pine'],
      [-13, -29, 'broad'], [10, -33, 'broad'], [-29, -45, 'broad'], [22, -58, 'pine'], [27, -47, 'broad'], [-31, -57, 'pine'],
      [-16, -60, 'broad'], [-26, -36, 'pine'], [-17, -10, 'broad'], [14, -14, 'broad'], [-8, -26, 'pine'], [21, -42, 'broad']];
    for (const [x, z, k] of trees) this.addTree(x, z, k, rng, 0.9 + rng() * 0.45);
    this.addHill(27, -25, 15, 9, 6.5, 0.35, 3.3, rng);
    this.addHill(-34, -27, 12, 8, 5, -0.4, 7.7, rng);
    for (const [x, z, r] of [[7, -17, 1.1], [-9.5, -20, 0.8], [15, -31, 1.4], [-21, -32, 1.3], [-5, -13, 0.6], [3, -26, 0.7]]) this.addRock(x, z, r, rng);
  }
  reset(camPos) {
    this.physics.clear();
    for (const sl of this.slicables.slice()) this.removeSl(sl);
    for (const p of this.props) this.scene.remove(p.obj);
    this.props = []; this.structures = []; this.timers = []; this.anims = []; this.toShatter = []; this.burning = [];
    for (let i = 0; i < this.n; i++) this.mesh.setMatrixAt(i, ZERO_M);
    this.n = 0;
    this.build(camPos);
  }
}
const _c = new THREE.Color();

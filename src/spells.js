// The nine spells. Every spell is the same gesture: PINCH to start, DRAG to shape,
// LET GO to cast. The stroke is drawn as a glowing ribbon in front of the camera.
import * as THREE from 'three';
import { Ribbon } from './fx.js';
import { heightAt } from './world.js';

const rs = () => Math.random() * 2 - 1;
const UP = new THREE.Vector3(0, 1, 0);
const ICE = new THREE.Color('#c8f0ff');
const HAND_DEPTH = 0.62;

export const SPELLS = [
  { id: 'fire', name: 'FIREBALL', color: '#ff8a3a', hum: 140, hint: 'Aim, and let go to hurl' },
  { id: 'frost', name: 'FROST', color: '#8fdcff', hum: 300, hint: 'Let go where winter falls' },
  { id: 'gust', name: 'GUST', color: '#d8ecff', hum: 200, hint: "Drag the wind's path, let go" },
  { id: 'bloom', name: 'BLOOM', color: '#8dff6a', hum: 260, hint: 'Draw where the forest grows' },
  { id: 'sun', name: 'SUNFALL', color: '#ffd04a', hum: 120, hint: 'Let go to call down the sun' },
  { id: 'void', name: 'VOID', color: '#b06bff', hum: 70, hint: 'Let go to tear open the void' },
  { id: 'tornado', name: 'TEMPEST', color: '#7fe6d6', hum: 110, hint: 'Drag its path, then let go' },
  { id: 'levitate', name: 'LEVITATE', color: '#ffc48a', hum: 180, hint: 'Let go to lift the earth' },
  { id: 'rift', name: 'RIFT', color: '#7ff5e6', hum: 160, hint: 'Trace a line to split the world' },
];

export class Spells {
  constructor(g) {
    this.g = g; this.idx = 8; this.active = null;
    this.effects = []; this.owned = new Set(); this.ribbons = new Set(); this.lights = new Set();
    this.sphereGeo = new THREE.SphereGeometry(1, 20, 14);
    this._v = new THREE.Vector3();
  }
  get spell() { return SPELLS[this.idx]; }
  select(i) { if (this.active) return false; this.idx = (i + SPELLS.length) % SPELLS.length; return true; }

  own(o) { this.g.scene.add(o); this.owned.add(o); return o; }
  drop(o) { this.g.scene.remove(o); this.owned.delete(o); o.traverse?.((c) => { c.geometry && c.geometry !== this.sphereGeo && c.geometry.dispose(); c.material && c.material.dispose(); }); }
  hold(color, i) { const L = this.g.fx.holdLight(color, i); if (L) this.lights.add(L); return L; }
  release(L) { if (L) { this.g.fx.releaseLight(L); this.lights.delete(L); } }
  every(fn) { this.effects.push(fn); }
  clear() {
    if (this.active) { this.g.sfx.humStop('cast'); this.active = null; }
    this.effects.length = 0;
    for (const o of [...this.owned]) this.drop(o);
    for (const r of this.ribbons) r.dispose();
    this.ribbons.clear();
    for (const L of [...this.lights]) this.release(L);
    this.g.fx.glow.attractors.length = 0;
  }

  // ---------------------------------------------------------------- gesture
  begin(ndc) {
    const s = this.spell, g = this.g;
    const col = new THREE.Color(s.color).multiplyScalar(2.4);
    const rib = new Ribbon(g.camera, col, s.id === 'rift' ? 0.0075 : 0.0058);
    this.ribbons.add(rib);
    this.active = { s, pts: [ndc.clone()], rib, t: 0, len: 0, charge: 0, col, light: this.hold(s.color, 3) };
    g.sfx.pinch(); g.sfx.humStart('cast', s.hum);
    g.fx.glint(g.camera, g.ndcToCam(ndc, HAND_DEPTH - 0.02), 0.06);
  }
  move(ndc) {
    const a = this.active; if (!a) return;
    const last = a.pts[a.pts.length - 1], d = last.distanceTo(ndc);
    if (d > 0.005) { a.pts.push(ndc.clone()); a.len += d; if (a.pts.length > 170) a.pts.shift(); }
  }
  end(ndc) {
    const a = this.active; if (!a) return;
    this.move(ndc);
    this.active = null;
    this.g.sfx.humStop('cast');
    this.release(a.light);
    this.fadeRibbon(a.rib, a.s.id === 'rift' ? 0.45 : 0.3);
    this[a.s.id](a, ndc.clone());
  }
  fadeRibbon(rib, dur) {
    let t = 0;
    this.every((dt) => {
      t += dt; rib.uniforms.uOpacity.value = Math.max(0, 1 - t / dur);
      if (t >= dur) { rib.dispose(); this.ribbons.delete(rib); return false; }
      return true;
    });
  }
  update(dt) {
    const a = this.active, g = this.g;
    if (a) {
      a.t += dt;
      a.charge = Math.min(1, a.t / 1.6 + a.len * 0.45);
      a.rib.set(a.pts.map((p) => g.ndcToCam(p, HAND_DEPTH)));
      g.sfx.humSet('cast', a.charge);
      const tip = g.camera.localToWorld(g.ndcToCam(a.pts[a.pts.length - 1], HAND_DEPTH));
      if (a.light) { a.light.l.position.copy(tip); a.light.l.intensity = 2 + a.charge * 4; }
      const c = a.col;
      for (let k = 0; k < 2; k++) {
        g.fx.glow.emit(tip.x, tip.y, tip.z, rs() * 0.05, rs() * 0.05 + 0.03, rs() * 0.05, 0.35 + Math.random() * 0.3, 0.012 + a.charge * 0.008, 0,
          c.r, c.g, c.b, c.r * 0.5, c.g * 0.5, c.b * 0.5, 1, 0, 1, 0);
      }
    }
    if (this.effects.length) this.effects = this.effects.filter((f) => f(dt));
  }
  handWorld(ndc) { return this.g.camera.localToWorld(this.g.ndcToCam(ndc, HAND_DEPTH)); }
  groundDir(a, fallbackTo) {
    const g = this.g;
    if (a.len > 0.06) {
      const pa = g.pick(a.pts[0]), pb = g.pick(a.pts[a.pts.length - 1]);
      const d = pb.sub(pa).setY(0);
      if (d.lengthSq() > 1) return d.normalize();
    }
    return (fallbackTo || g.camera.getWorldDirection(new THREE.Vector3())).clone().setY(0).normalize();
  }

  // ---------------------------------------------------------------- helpers
  projectile(from, to, speed, color, size, trail, onHit) {
    const g = this.g, pos = from.clone(), dist = from.distanceTo(to);
    const T = Math.max(0.3, dist / speed), grav = 7;
    const vel = to.clone().sub(from).divideScalar(T); vel.y += 0.5 * grav * T;
    const core = this.own(new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(4), fog: false })));
    core.scale.setScalar(size);
    const L = this.hold(color, 40);
    let t = 0;
    this.every((dt) => {
      t += dt;
      vel.y -= grav * dt;
      pos.addScaledVector(vel, dt);
      core.position.copy(pos); core.scale.setScalar(size * (1 + 0.15 * Math.sin(t * 40)));
      if (L) L.l.position.copy(pos);
      trail(pos, vel, dt);
      if (t >= T || pos.y <= heightAt(pos.x, pos.z) + 0.1 || (t > 0.2 && g.d.hitStatic(pos, size))) {
        this.drop(core); this.release(L);
        onHit(t >= T ? to.clone() : pos.clone());
        return false;
      }
      return true;
    });
  }

  // ---------------------------------------------------------------- 1 fire
  fire(a, ndc) {
    const g = this.g, target = g.pick(ndc, true), ch = a.charge;
    g.sfx.whoosh(0.6, 0.3);
    this.projectile(this.handWorld(ndc), target, 55, '#ff8a3a', 0.45 + ch * 0.3, (p) => {
      for (let k = 0; k < 4; k++) g.fx.flame(p, 1.4 + ch);
      if (Math.random() < 0.4) g.fx.smoke(p, 0.8, 0.35);
    }, (p) => {
      const R = 4.2 + ch * 2.8;
      g.d.explode(p, R, 13 + ch * 8, { char: 0.9, burn: true, up: 0.8 });
      g.fx.fireball(p, R);
      g.fx.light(p.clone().setY(p.y + 2), '#ff8a3a', 120, 1.4);
      g.fx.shake(0.45 + ch * 0.35); g.fx.aberr = 0.8;
      g.fx.flash('#ffb070', 0.22, 0.35);
      g.sfx.boom(1 + ch * 0.6);
      g.env.shock(p, 1.6, 18, 1.3);
      g.fx.groundRing(p, new THREE.Color(4, 1.6, 0.4), R * 2.4, 0.7);
    });
  }

  // ---------------------------------------------------------------- 2 frost
  frost(a, ndc) {
    const g = this.g, target = g.pick(ndc, true), ch = a.charge;
    g.sfx.whoosh(0.5, 0.2);
    this.projectile(this.handWorld(ndc), target, 60, '#8fdcff', 0.35, (p) => {
      g.fx.glow.emit(p.x, p.y, p.z, rs(), rs(), rs(), 0.5, 0.5, 0.05, 1.2, 2.6, 3.6, 0.4, 0.8, 1.4, 1, 0, 1, 0);
      if (Math.random() < 0.6) g.fx.mist(p, 0.5, 1, [0.85, 0.95, 1]);
    }, (p) => {
      const R = 5 + ch * 3;
      g.d.explode(p, R * 0.5, 3.5, { freeze: 1, up: 0.4, maxBlocks: 60 });
      g.d.tintNear(p, R * 1.2, ICE, 0.75);
      for (const sl of g.d.slicables) if (g.d.slCenter(sl, this._v).distanceTo(p) < R + 2) { sl.burn = 0; if (sl.kind === 'tree') sl.frozen = 1; }
      for (const b of g.physics.bodies) if (b.pos.distanceTo(p) < R) { b.vel.multiplyScalar(0.1); b.ang.multiplyScalar(0.1); }
      this.crystals(p, R);
      g.fx.mist(p, 2.4, 18, [0.85, 0.95, 1]);
      g.fx.sparks(p, 70, [1.2, 2.4, 3.6], 9, 1.1, 7, 0.12);
      g.fx.light(p.clone().setY(p.y + 2), '#8fdcff', 80, 1.3);
      g.fx.flash('#d8f4ff', 0.25, 0.4);
      g.sfx.freeze(); g.sfx.shatter(); g.sfx.boom(0.5);
      g.fx.shake(0.25); g.env.shock(p, 0.9, 14, 1);
      g.fx.groundRing(p, new THREE.Color(1.2, 2.4, 3.6), R * 2.2, 0.8);
    });
  }
  crystals(p, R) {
    const g = this.g, grp = this.own(new THREE.Group());
    const mat = new THREE.MeshStandardMaterial({ color: '#c4f1ff', emissive: '#2f7896', emissiveIntensity: 0.8, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.88, flatShading: true });
    const items = [];
    for (let i = 0; i < 18; i++) {
      const r = i === 0 ? 0 : Math.sqrt(Math.random()) * R * 0.75, an = Math.random() * Math.PI * 2;
      const x = p.x + Math.cos(an) * r, z = p.z + Math.sin(an) * r;
      const h = (i === 0 ? 3.6 : 0.8 + Math.random() * 2.4) * (1 - r / (R * 1.4));
      const m = new THREE.Mesh(new THREE.ConeGeometry(0.22 + h * 0.14, h, 5), mat);
      m.geometry.translate(0, h / 2, 0);
      m.position.set(x, heightAt(x, z) - 0.15, z);
      const out = new THREE.Vector3(Math.cos(an), 2.5, Math.sin(an)).normalize();
      m.quaternion.setFromUnitVectors(UP, out); m.rotateY(Math.random() * 6);
      m.castShadow = true; m.scale.setScalar(0.001);
      grp.add(m); items.push({ m, d: r / R * 0.25 });
    }
    let t = 0;
    this.every((dt) => {
      t += dt;
      for (const it of items) {
        const k = Math.min(1, Math.max(0, (t - it.d) / 0.2)), e = 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
        const out = t > 7 ? Math.max(0.001, 1 - (t - 7) / 0.6) : 1;
        it.m.scale.setScalar(Math.max(0.001, e * out));
      }
      if (t > 7 && t < 7.05) g.sfx.shatter();
      if (t > 7.6) { this.drop(grp); return false; }
      return true;
    });
  }

  // ---------------------------------------------------------------- 3 gust
  gust(a) {
    const g = this.g, d = g.d, ch = a.charge;
    const dir = this.groundDir(a);
    let origin = g.camPos.clone();
    if (a.len > 0.06) { const pa = g.pick(a.pts[0]); if (pa.distanceTo(g.camPos) < 90) origin = pa.addScaledVector(dir, -5); }
    origin.y = heightAt(origin.x, origin.z);
    const strength = 1 + ch, speed = 36, hit = new Set(), lat = new THREE.Vector3().crossVectors(UP, dir);
    g.env.gust(origin, dir, 1.3 * strength, speed, 120);
    g.sfx.whoosh(2.2, 0.55);
    let s = 0;
    const rel = new THREE.Vector3();
    this.every((dt) => {
      s += speed * dt;
      if (s > 125) return false;
      const front = origin.clone().addScaledVector(dir, s), width = 6 + s * 0.3;
      for (let k = 0; k < 7; k++) {
        const p = front.clone().addScaledVector(lat, rs() * width);
        p.y = heightAt(p.x, p.z) + Math.random() * 3.5;
        g.fx.smokeP.emit(p.x, p.y, p.z, dir.x * 22, 0.5, dir.z * 22, 0.6 + Math.random() * 0.5, 0.6, 2.2, 0.95, 0.97, 1, 0.9, 0.93, 0.97, 0.22, 0, 1.2, 0);
      }
      const inBand = (p, extra = 0) => { rel.subVectors(p, origin); const al = rel.dot(dir); if (Math.abs(al - s) > 3 + extra) return false; return Math.abs(rel.dot(lat)) < width + extra; };
      for (const b of g.physics.bodies) {
        if (b.dead || hit.has(b) || (b.sl && b.sl.fixed) || !inBand(b.pos, b.radius * 0.5)) continue;
        hit.add(b); b.wake();
        const k = 11 * strength / Math.max(1, b.radius * 0.4);
        b.vel.addScaledVector(dir, k); b.vel.y += 3 * strength;
        b.ang.addScaledVector(new THREE.Vector3().crossVectors(UP, dir), k * 0.3);
      }
      for (const sl of d.slicables.slice()) {
        if (sl.fixed || sl.body || !inBand(d.slCenter(sl, this._v), 2)) continue;
        const b = d.uproot(sl, dir.clone().multiplyScalar(8 * strength).add(new THREE.Vector3(0, 4.5 * strength, 0)), new THREE.Vector3().crossVectors(UP, dir).multiplyScalar(1.6));
        if (b) hit.add(b);
      }
      const touched = new Set();
      let n = 0;
      for (const i of d.staticBlocksNear(front, width + 3)) {
        if (n > 40) break;
        if (!inBand(d.bpos[i]) || Math.random() > 0.3 * strength) continue;
        const st = d.bst[i], c = d.cell[i];
        if (st.cells.has(c[0] + ',' + (c[1] + 1) + ',' + c[2])) continue;
        const b = d.makeBlockBody(i); n++; touched.add(st); hit.add(b);
        b.vel.copy(dir).multiplyScalar((7 + Math.random() * 6) * strength); b.vel.y += 2 + Math.random() * 3;
        b.ang.set(rs() * 6, rs() * 6, rs() * 6);
      }
      for (const st of touched) for (const b of d.supportCheck(st)) hit.add(b);
      return true;
    });
  }

  // ---------------------------------------------------------------- 4 bloom
  bloom(a, ndc) {
    const g = this.g, d = g.d;
    let samples = [];
    if (a.len < 0.03) samples = [ndc];
    else {
      let acc = 0.035;
      for (let i = 0; i < a.pts.length; i++) {
        if (i) acc += a.pts[i].distanceTo(a.pts[i - 1]);
        if (acc >= 0.035) { samples.push(a.pts[i]); acc = 0; }
      }
    }
    if (samples.length > 16) samples = samples.filter((_, i) => i % Math.ceil(samples.length / 16) === 0);
    const trees = d.slicables.filter((s) => s.kind === 'tree').length;
    if (trees > 160) { g.sfx.fizzle(); g.toast('The land can hold no more trees'); return; }
    g.sfx.rise(0.5);
    samples.forEach((sp, i) => {
      const p = g.pick(sp, false, true);
      if (p.y < -0.3 || p.distanceTo(g.camPos) > 130 || p.distanceTo(g.camPos) < 4) return;
      d.after(i * 0.09, () => {
        d.growTree(p, Math.random);
        g.fx.sparks(p, 24, [0.8, 2.6, 0.6], 5, 0.9, 3, 0.12);
        for (let k = 0; k < 14; k++) g.fx.glow.emit(p.x + rs(), p.y + 0.3, p.z + rs(), rs() * 1.5, 2 + Math.random() * 2, rs() * 1.5, 1.2, 0.18, 0.04, 3, 1.2, 2, 1.5, 0.6, 1, 1, 0, 1, 2);
        g.fx.groundRing(p, new THREE.Color(0.8, 2.6, 0.6), 5, 0.7);
        g.sfx.bloom(i);
        g.env.shock(p, 0.7, 10, 0.8);
      });
    });
  }

  // ---------------------------------------------------------------- 5 sunfall
  sun(a, ndc) {
    const g = this.g, p = g.pick(ndc, true), ch = a.charge, R = 7 + ch * 3;
    g.fx.runeCircle(p.clone().setY(p.y + 0.4), UP, R * 1.3, new THREE.Color(3, 2.3, 1), 2.2, { spin: 1.2 });
    g.sfx.rise(0.9); g.sfx.drone(1);
    const beamMat = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
    const grp = this.own(new THREE.Group());
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 32, 1, true), beamMat(new THREE.Color(3, 2, 0.7), 0.35));
    const core = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 24, 1, true), beamMat(new THREE.Color(4, 3.8, 3), 0.9));
    grp.add(outer, core);
    const H = 220;
    grp.position.set(p.x, p.y + H / 2, p.z);
    const L = this.hold('#ffd27a', 20); if (L) L.l.position.set(p.x, p.y + 4, p.z);
    let t = 0, hit = false;
    this.every((dt) => {
      t += dt;
      const k = Math.min(1, t / 0.9);
      if (!hit) {
        outer.scale.set(0.2 + k * 0.6, H, 0.2 + k * 0.6); core.scale.set(0.05 + k * 0.2, H, 0.05 + k * 0.2);
        for (let i = 0; i < 6; i++) {
          const an = Math.random() * 6.28, r = Math.random() * R;
          g.fx.glow.emit(p.x + Math.cos(an) * r, p.y + 0.3, p.z + Math.sin(an) * r, 0, 3 + Math.random() * 5, 0, 0.8, 0.2, 0.05, 4, 3, 1, 2, 1, 0.2, 1, 0, 0.5, -2);
        }
        if (L) L.l.intensity = 20 + k * 80;
        if (t >= 0.9) {
          hit = true; this.release(L);
          g.d.explode(p, R, 20 + ch * 8, { char: 1, burn: true, up: 1.1, maxBlocks: 700 });
          g.fx.fireball(p, R * 1.3);
          g.fx.flash('#fff4d0', 0.85, 0.7);
          g.fx.shake(1.0); g.fx.aberr = 1.3;
          g.fx.light(p.clone().setY(p.y + 6), '#ffd27a', 400, 1.8);
          g.sfx.boom(2.2);
          g.env.shock(p, 2.6, 24, 1.6);
          g.fx.groundRing(p, new THREE.Color(4, 3, 1), R * 3.2, 0.9, 0.04);
        }
        return true;
      }
      const f = Math.max(0, 1 - (t - 0.9) / 0.7);
      outer.scale.set((R * 0.45) * (0.6 + f * 0.4), H, (R * 0.45) * (0.6 + f * 0.4)); core.scale.set(R * 0.18 * f, H, R * 0.18 * f);
      outer.material.opacity = 0.35 * f; core.material.opacity = 0.9 * f;
      if (f <= 0) { this.drop(grp); return false; }
      return true;
    });
  }

  // ---------------------------------------------------------------- 6 void
  void(a, ndc) {
    const g = this.g, d = g.d, ch = a.charge;
    const p = g.pick(ndc, true); p.y += 4;
    const dur = 4.2 + ch * 1.6, maxR = 8 + ch * 4;
    const toCam = g.camPos.clone().sub(p).normalize();
    const core = this.own(new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({ color: 0x000000, fog: false })));
    core.position.copy(p); core.renderOrder = 7;
    const halo = this.own(new THREE.Mesh(new THREE.TorusGeometry(1, 0.08, 10, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.2, 4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })));
    halo.position.copy(p); halo.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), toCam);
    const rune = g.fx.runeCircle(p, toCam, 6, new THREE.Color(1.6, 0.7, 2.6), dur + 0.3, { spin: 2.4 });
    const L = this.hold('#b06bff', 30); if (L) L.l.position.copy(p);
    const att = { x: p.x, y: p.y, z: p.z, s: 70 };
    const ai = g.fx.glow.attractors.push(att) - 1;
    g.sfx.drone(dur); g.sfx.rumble(dur);
    const affected = new Set();
    let t = 0;
    const dv = new THREE.Vector3(), sw = new THREE.Vector3();
    this.every((dt) => {
      t += dt;
      const k = Math.min(1, t / 1.2), r = 2.5 + (maxR - 2.5) * Math.min(1, t / 2.2);
      const cs = (0.3 + 1.5 * k) * (1 + 0.06 * Math.sin(t * 30));
      core.scale.setScalar(cs); halo.scale.setScalar(cs * 1.25); halo.rotateZ(dt * 4);
      for (let i = 0; i < 12; i++) {
        const v = new THREE.Vector3(rs(), rs(), rs()).normalize(), rr = 9 + Math.random() * 7;
        const tan = new THREE.Vector3().crossVectors(v, UP).multiplyScalar(4);
        const c = Math.random() < 0.3 ? [3, 3, 3] : [1.8, 0.7, 3];
        g.fx.glow.emit(p.x + v.x * rr, p.y + v.y * rr, p.z + v.z * rr, tan.x, tan.y, tan.z, 2.2, 0.16, 0.05, c[0], c[1], c[2], c[0], c[1], c[2], 1, 0.4, 0.2, 0, ai);
      }
      const touched = new Set();
      let n = 0;
      for (const i of d.staticBlocksNear(p, r)) {
        if (n++ > 14) break;
        touched.add(d.bst[i]); affected.add(d.makeBlockBody(i));
      }
      for (const st of touched) for (const b of d.supportCheck(st)) affected.add(b);
      for (const sl of d.slicablesNear(p, r)) { const b = d.uproot(sl); if (b) affected.add(b); }
      for (const b of g.physics.bodies) {
        if (b.dead || (b.sl && b.sl.fixed)) continue;
        dv.subVectors(p, b.pos); const dist = dv.length();
        if (dist > maxR + 10) continue;
        affected.add(b); b.wake(); b.gScale = 0.12;
        dv.divideScalar(dist || 1);
        const acc = 26 / Math.max(1, dist * 0.25);
        sw.crossVectors(dv, UP);
        b.vel.addScaledVector(dv, acc * dt).addScaledVector(sw, acc * 0.45 * dt);
        b.vel.multiplyScalar(1 - Math.min(0.5, 0.9 * dt));
        b.ang.multiplyScalar(1 - Math.min(0.5, 0.3 * dt)).add(new THREE.Vector3(rs(), rs(), rs()).multiplyScalar(dt * 3));
        if (dist < cs + 0.6 + (b.kind === 'mesh' ? 0 : 0.4) && b.radius < 3) {
          b.dead = true;
          g.fx.sparks(b.pos, 6, [2, 0.8, 3.2], 3, 0.4, 0, 0.1);
        }
      }
      if (L) L.l.intensity = 30 + 20 * Math.sin(t * 9);
      if (t < dur) return true;
      // collapse
      this.drop(core); this.drop(halo); rune.kill(); this.release(L);
      att.s = 0;
      for (const b of affected) {
        if (b.dead) continue;
        b.gScale = 1; b.wake();
        dv.subVectors(b.pos, p).normalize();
        b.vel.copy(dv).multiplyScalar(12 + Math.random() * 10); b.vel.y += 4;
      }
      g.d.explode(p, maxR * 0.6, 16, { noBreak: true });
      g.fx.flash('#c79bff', 0.6, 0.5); g.fx.shake(0.8); g.fx.aberr = 1.4;
      g.fx.sparks(p, 160, [2.2, 1, 3.6], 16, 1.2, 2, 0.16);
      g.fx.groundRing(p.clone().setY(heightAt(p.x, p.z)), new THREE.Color(2, 0.8, 3.2), maxR * 3, 0.9);
      g.fx.light(p, '#b06bff', 200, 1.2);
      g.sfx.boom(1.6); g.env.shock(p, 2, 22, 1.4);
      return false;
    });
  }

  // ---------------------------------------------------------------- 7 tempest
  tornado(a, ndc) {
    const g = this.g, d = g.d, ch = a.charge;
    const start = g.pick(a.len > 0.06 ? a.pts[0] : ndc);
    const toVillage = new THREE.Vector3(-4 - start.x, 0, -46 - start.z);
    const dir = this.groundDir(a, toVillage.lengthSq() > 4 ? toVillage : null);
    const pos = start.clone(), dur = 7 + ch * 3, speed = 4.5;
    const affected = new Set();
    const L = this.hold('#7fe6d6', 14);
    g.sfx.rumble(dur); g.sfx.whoosh(dur * 0.6, 0.35);
    let t = 0, shockT = 0;
    const off = new THREE.Vector3(), tan = new THREE.Vector3();
    this.every((dt) => {
      t += dt; shockT -= dt;
      const ramp = Math.min(1, t / 0.8) * Math.min(1, (dur - t) / 0.8 + 0.001);
      pos.addScaledVector(dir, speed * dt);
      pos.x += Math.sin(t * 1.7) * dt * 2.2; pos.z += Math.cos(t * 1.3) * dt * 2.2;
      const gy = heightAt(pos.x, pos.z); pos.y = gy;
      if (L) { L.l.position.set(pos.x, gy + 5, pos.z); L.l.intensity = 14 * ramp; }
      for (let i = 0; i < 22 * ramp; i++) {
        const h = Math.pow(Math.random(), 1.2) * 20, r = 0.7 + h * 0.33, an = Math.random() * Math.PI * 2;
        const x = pos.x + Math.cos(an) * r, z = pos.z + Math.sin(an) * r, sp = 6 + h * 0.8;
        const gr = 0.72 + Math.random() * 0.12;
        g.fx.smokeP.emit(x, gy + h, z, -Math.sin(an) * sp, 2.5, Math.cos(an) * sp, 0.55, 0.9 + h * 0.08, 1.6 + h * 0.1, gr, gr * 0.97, gr * 0.92, gr, gr, gr, 0.35, 0, 0.5, 0);
        if (i % 4 === 0) g.fx.glow.emit(x, gy + h, z, -Math.sin(an) * sp, 3, Math.cos(an) * sp, 0.5, 0.15, 0.03, 0.8, 2.4, 2.2, 0.3, 1, 1, 1, 0, 0.5, 0);
      }
      if (Math.random() < 0.5) g.fx.dust(pos, 1.2, 1);
      if (shockT <= 0) { shockT = 0.22; g.env.shock(pos, 1.2 * ramp, 7, 0.6); }
      const touched = new Set();
      let n = 0;
      for (const i of d.staticBlocksNear(off.set(pos.x, gy + 7, pos.z), 12)) {
        if (n > 10) break;
        const bp = d.bpos[i];
        if (Math.hypot(bp.x - pos.x, bp.z - pos.z) > 3.6 + Math.random()) continue;
        touched.add(d.bst[i]); affected.add(d.makeBlockBody(i)); n++;
      }
      for (const st of touched) for (const b of d.supportCheck(st)) affected.add(b);
      for (const sl of d.slicablesNear(pos, 4)) { const b = d.uproot(sl); if (b) affected.add(b); }
      for (const b of g.physics.bodies) {
        if (b.dead || (b.sl && b.sl.fixed)) continue;
        off.set(b.pos.x - pos.x, 0, b.pos.z - pos.z);
        const dist = off.length(), h = b.pos.y - gy;
        if (dist > 10 || h > 26) { if (affected.has(b) && b.gScale !== 1) b.gScale = 1; continue; }
        affected.add(b); b.wake(); b.gScale = 0.25;
        off.divideScalar(dist || 1);
        tan.set(-off.z, 0, off.x);
        const f = ramp / Math.max(1, b.radius * 0.35);
        const rWant = 1.5 + h * 0.3;
        b.vel.addScaledVector(tan, 22 * f * dt).addScaledVector(off, (rWant - dist) * 3 * f * dt);
        b.vel.y += (h < 18 ? 14 : -4) * f * dt;
        b.vel.x += dir.x * speed * dt; b.vel.z += dir.z * speed * dt;
        b.vel.multiplyScalar(1 - Math.min(0.5, 0.9 * dt));
        b.ang.addScaledVector(UP, dt * 2);
      }
      if (t < dur) return true;
      this.release(L);
      for (const b of affected) {
        if (b.dead) continue;
        b.gScale = 1; b.wake();
        off.set(b.pos.x - pos.x, 0, b.pos.z - pos.z).normalize();
        b.vel.addScaledVector(off, 8);
      }
      return false;
    });
  }

  // ---------------------------------------------------------------- 8 levitate
  levitate(a, ndc) {
    const g = this.g, d = g.d, ch = a.charge;
    const p = g.pick(ndc, true), R = 8 + ch * 4;
    g.fx.runeCircle(p.clone().setY(p.y + 0.35), UP, R * 1.15, new THREE.Color(3, 1.9, 0.9), 4.6, { spin: 0.5 });
    g.fx.groundRing(p, new THREE.Color(3, 1.9, 0.9), R * 2.2, 0.8);
    g.sfx.rise(1.4); g.sfx.drone(3);
    const set = new Set(d.detachNear(p, R, 450));
    for (const sl of d.slicablesNear(p, R)) { const b = d.uproot(sl); if (b) set.add(b); }
    for (const b of g.physics.bodies) if (!(b.sl && b.sl.fixed) && b.pos.distanceTo(p) < R) set.add(b);
    for (const b of set) {
      b.wake(); b.gScale = -(0.25 + Math.random() * 0.4); b.drag = 1.3;
      b.vel.y += 1 + Math.random() * 1.5;
      b.ang.set(rs() * 0.8, rs() * 0.8, rs() * 0.8);
    }
    let t = 0, slam = false, boom = false;
    this.every((dt) => {
      t += dt;
      if (!slam) {
        for (let i = 0; i < 5; i++) {
          const an = Math.random() * 6.28, r = Math.random() * R;
          g.fx.glow.emit(p.x + Math.cos(an) * r, p.y + Math.random() * 2, p.z + Math.sin(an) * r, 0, 1 + Math.random() * 2, 0, 1.6, 0.14, 0.03, 3, 1.9, 0.9, 1.5, 0.8, 0.3, 1, 0, 0.3, -0.5);
        }
        if (t > 3.2) {
          slam = true;
          for (const b of set) { if (b.dead) continue; b.gScale = 3.5; b.drag = 0.02; b.vel.y -= 6; b.wake(); }
          g.sfx.whoosh(0.5, 0.5);
        }
        return true;
      }
      if (!boom && t > 3.75) { boom = true; g.sfx.boom(1.3); g.fx.shake(0.7); g.env.shock(p, 2, 20, 1.3); g.fx.dust(p, 3, 20); }
      if (t > 4.6) { for (const b of set) if (!b.dead) b.gScale = 1; return false; }
      return true;
    });
  }

  // ---------------------------------------------------------------- 9 rift
  rift(a) {
    const g = this.g, cam = g.camera;
    const A = a.pts[0], B = a.pts[a.pts.length - 1];
    if (A.distanceTo(B) < 0.12) { g.sfx.fizzle(); g.toast('Trace a longer line'); return; }
    const camPos = cam.getWorldPosition(new THREE.Vector3());
    const ray = new THREE.Raycaster();
    ray.setFromCamera(A, cam); const dA = ray.ray.direction.clone();
    ray.setFromCamera(B, cam); const dB = ray.ray.direction.clone();
    const n = new THREE.Vector3().crossVectors(dA, dB).normalize();
    if (n.y < 0) n.negate();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, camPos);
    const e2 = camPos.clone().addScaledVector(dB, 40).sub(camPos.clone().addScaledVector(dA, 40));
    e2.addScaledVector(n, -e2.dot(n)).normalize();
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    const ch = a.charge;
    // screen coordinates (0..1, y down) for the 2D effects
    const sx = (v) => (v.x + 1) / 2, sy = (v) => (1 - v.y) / 2;
    const ang = Math.atan2((sy(B) - sy(A)) * innerHeight, (sx(B) - sx(A)) * innerWidth);
    g.sfx.slash();
    g.fx.impactFrame((sx(A) + sx(B)) / 2, (sy(A) + sy(B)) / 2, ang, 0.36);
    g.fx.shake(0.3);
    let cuts = 0;
    g.d.cleave(plane, {
      origin: camPos, forward: fwd, e2, charge: ch, delay: 0.38, speed: 120,
      onCut: (pts, kind) => {
        cuts++;
        for (const p of pts) { g.fx.mist(p, kind === 'hill' ? 1.6 : 1.1, 2); if (Math.random() < 0.5) g.fx.sparks(p, 3, [1.2, 3, 2.7], 3, 0.6, 2, 0.1); }
        if (pts.length) g.fx.light(pts[0], '#7ff5e6', 50, 0.6);
        g.sfx.crumble(kind === 'struct' || kind === 'hill' ? 1 : 0.6);
        if (cuts === 1) { g.fx.shake(0.5); g.sfx.boom(0.7); }
      },
    });
    g.d.after(0.36, () => {
      g.fx.slashLine(sx(A), sy(A), sx(B), sy(B), 0.6);
      const dM = dA.clone().add(dB).normalize();
      g.fx.runeCircle(camPos.clone().addScaledVector(dM, 34), n, 26, new THREE.Color(1.1, 3, 2.7), 1.5, { spin: 0.7, grow: 0.22, opacity: 0.9 });
      g.fx.flash('#cffff6', 0.35, 0.4);
      g.fx.aberr = 1.2;
      g.env.gust(camPos.clone().setY(heightAt(camPos.x, camPos.z)), new THREE.Vector3(e2.x, 0, e2.z).lengthSq() > 0.1 ? e2 : fwd, 1.2, 60, 120);
    });
  }
}

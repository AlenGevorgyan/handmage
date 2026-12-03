// Lightweight rigid-body physics: bodies collide with the terrain heightfield through
// sample points (box corners / hull support points), with impulse-based bounce,
// friction and spin. "Slide" mode constrains a freshly cut piece to its cut plane.
import * as THREE from 'three';

const _p = new THREE.Vector3(), _r = new THREE.Vector3(), _vp = new THREE.Vector3(), _t = new THREE.Vector3(),
  _rx = new THREE.Vector3(), _axis = new THREE.Vector3(), _dq = new THREE.Quaternion();
const CP = Array.from({ length: 64 }, () => new THREE.Vector3());

export class Body {
  constructor({ position, quaternion, samples, radius }) {
    this.pos = position.clone();
    this.quat = quaternion.clone();
    this.vel = new THREE.Vector3();
    this.ang = new THREE.Vector3();
    this.samples = samples;
    this.radius = Math.max(0.08, radius);
    this.invI = 1 / (0.4 * this.radius * this.radius);
    this.restitution = 0.2;
    this.friction = 0.7;
    this.gScale = 1;
    this.drag = 0.02;
    this.sleeping = false; this.sleepT = 0; this.needsSync = true;
    this.slide = null;
    this.noGround = false;
    this.age = 0; this.dead = false; this.contact = false;
    this.kind = 'body';
    this.blocks = null; this.props = []; this.sl = null;
    this.onSync = null; this.onImpact = null; this.onDead = null;
    this.user = {};
  }
  wake() { this.sleeping = false; this.sleepT = 0; }
}

export const DIRS = (() => {
  const out = [], n = 34;
  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2, r = Math.sqrt(1 - y * y), phi = i * 2.399963;
    out.push(new THREE.Vector3(Math.cos(phi) * r, y, Math.sin(phi) * r));
  }
  return out;
})();

// pick hull-ish support points (local space) to use as collision samples
export function supportSamples(points) {
  const chosen = new Set();
  for (const d of DIRS) {
    let best = -Infinity, bi = 0;
    for (let i = 0; i < points.length; i++) { const v = points[i].dot(d); if (v > best) { best = v; bi = i; } }
    chosen.add(bi);
  }
  return [...chosen].map((i) => points[i].clone());
}

export class Physics {
  constructor(heightAt) { this.heightAt = heightAt; this.bodies = []; this.g = 15; }
  add(b) { this.bodies.push(b); return b; }
  clear() { this.bodies.length = 0; }

  step(dt) {
    const sub = 2, h = dt / sub;
    for (let s = 0; s < sub; s++) {
      for (let i = 0; i < this.bodies.length; i++) {
        const b = this.bodies[i];
        if (!b.sleeping && !b.dead) this.integrate(b, h);
      }
    }
    let w = 0;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      if (b.dead) { b.onDead && b.onDead(b); continue; }
      if (!b.sleeping || b.needsSync) { b.onSync && b.onSync(b); b.needsSync = false; }
      this.bodies[w++] = b;
    }
    this.bodies.length = w;
  }

  integrate(b, h) {
    b.age += h;
    const g = this.g * b.gScale;
    if (b.slide) {
      const n = b.slide.n, gs = b.slide.gScale;
      b.vel.x += n.x * g * n.y * h * gs;
      b.vel.y += (-g + n.y * g * n.y) * h * gs;
      b.vel.z += n.z * g * n.y * h * gs;
      const vn = b.vel.dot(n);
      if (vn < 0) b.vel.addScaledVector(n, -vn);
      b.vel.multiplyScalar(Math.max(0, 1 - b.slide.friction * h));
      b.ang.multiplyScalar(Math.max(0, 1 - 2.5 * h));
      b.slide.dist += b.vel.length() * h;
      b.slide.time -= h;
      if (!b.slide.forever && (b.slide.dist > b.slide.maxDist || b.slide.time <= 0)) b.slide = null;
    } else {
      b.vel.y -= g * h;
    }
    b.vel.multiplyScalar(Math.max(0, 1 - b.drag * h));
    b.ang.multiplyScalar(Math.max(0, 1 - 0.2 * h));
    b.pos.addScaledVector(b.vel, h);
    const w = b.ang.length();
    if (w > 1e-5) { _axis.copy(b.ang).divideScalar(w); _dq.setFromAxisAngle(_axis, w * h); b.quat.premultiply(_dq).normalize(); }
    if (b.pos.y < -40) { b.dead = true; return; }

    if (b.noGround || (b.slide && !b.slide.ground)) {
      if (b.slide && b.slide.forever && b.age > 0.4 && b.vel.lengthSq() < 0.004) { b.sleeping = true; b.needsSync = true; b.vel.set(0, 0, 0); b.ang.set(0, 0, 0); }
      return;
    }
    // broad phase: clearly airborne?
    if (b.pos.y - b.radius > this.heightAt(b.pos.x, b.pos.z) + 1.2) { b.contact = false; b.sleepT = 0; return; }

    let cnt = 0, maxPen = 0, deep = 0;
    for (let i = 0; i < b.samples.length && cnt < CP.length; i++) {
      _p.copy(b.samples[i]).applyQuaternion(b.quat).add(b.pos);
      const pen = this.heightAt(_p.x, _p.z) - _p.y;
      if (pen > 0) { CP[cnt].copy(_p); if (pen > maxPen) { maxPen = pen; deep = cnt; } cnt++; }
    }
    if (!cnt) { b.contact = false; b.sleepT = 0; return; }
    b.pos.y += maxPen;
    let impact = 0;
    for (let k = 0; k < cnt; k++) {
      _r.subVectors(CP[k], b.pos); _r.y += maxPen;
      _vp.crossVectors(b.ang, _r).add(b.vel);
      const vn = _vp.y;
      if (vn >= 0) continue;
      _rx.set(-_r.z, 0, _r.x);
      const j = -(1 + b.restitution) * vn / (1 + b.invI * _rx.lengthSq());
      b.vel.y += j;
      b.ang.addScaledVector(_rx, b.invI * j);
      if (-vn > impact) impact = -vn;
      _vp.crossVectors(b.ang, _r).add(b.vel);
      _t.set(_vp.x, 0, _vp.z);
      const vt = _t.length();
      if (vt > 1e-4) {
        _t.divideScalar(vt);
        _rx.crossVectors(_r, _t);
        const jt = Math.min(vt / (1 + b.invI * _rx.lengthSq()), b.friction * j);
        b.vel.addScaledVector(_t, -jt);
        b.ang.addScaledVector(_rx, -b.invI * jt);
      }
    }
    b.contact = true;
    b.ang.multiplyScalar(Math.max(0, 1 - 1.2 * h));
    if (impact > 0.9 && b.onImpact) b.onImpact(b, impact, CP[deep]);
    if (b.vel.lengthSq() < 0.06 && b.ang.lengthSq() < 0.1 && b.gScale >= 1 && !b.slide) {
      b.sleepT += h;
      if (b.sleepT > 0.45) { b.sleeping = true; b.needsSync = true; b.vel.set(0, 0, 0); b.ang.set(0, 0, 0); }
    } else b.sleepT = 0;
  }
}

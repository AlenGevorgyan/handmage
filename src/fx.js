// Visual effects: CPU particle systems (additive glow + soft smoke), camera-space light
// ribbons, star glints, world rune circles, ground shock rings, light flashes, the
// full-screen manga "impact frame", screen flash, shake and chromatic aberration.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';

const rs = () => Math.random() * 2 - 1;
const rr = Math.random;

// ------------------------------------------------------------------ particles
class Particles {
  constructor(scene, max, additive) {
    this.max = max; this.next = 0;
    this.p = new Float32Array(max * 3); this.v = new Float32Array(max * 3);
    this.c0 = new Float32Array(max * 3); this.c1 = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.ml = new Float32Array(max);
    this.s0 = new Float32Array(max); this.s1 = new Float32Array(max);
    this.a0 = new Float32Array(max); this.a1 = new Float32Array(max);
    this.drag = new Float32Array(max); this.grav = new Float32Array(max); this.att = new Int8Array(max).fill(-1);
    this.attractors = [];
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aColor', this.aCol); g.setAttribute('aSize', this.aSize); g.setAttribute('aAlpha', this.aAlpha);
    this.uniforms = { uScale: { value: 600 } };
    const frag = additive
      ? `varying vec3 vC; varying float vA; void main(){ vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0; if (d > 1.0) discard;
           float a = pow(1.0 - d, 1.8); float core = pow(1.0 - d, 6.0); gl_FragColor = vec4((vC * a + vec3(core) * 0.6 * length(vC) * 0.3) * vA, 1.0); }`
      : `varying vec3 vC; varying float vA; void main(){ vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0; if (d > 1.0) discard;
           float a = smoothstep(1.0, 0.1, d); a *= a; float shade = 0.82 + 0.3 * (0.5 - q.y); gl_FragColor = vec4(vC * shade, a * vA); }`;
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute vec3 aColor; attribute float aSize; attribute float aAlpha; uniform float uScale; varying vec3 vC; varying float vA;
        void main(){ vC = aColor; vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = aAlpha <= 0.001 ? 0.0 : min(aSize * uScale / max(0.2, -mv.z), 700.0); }`,
      fragmentShader: frag,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 5 : 4;
    scene.add(this.points);
  }
  emit(x, y, z, vx, vy, vz, life, s0, s1, r0, g0, b0, r1, g1, b1, a0, a1, drag = 0, grav = 0, att = -1) {
    const i = this.next; this.next = (this.next + 1) % this.max;
    const k = i * 3;
    this.p[k] = x; this.p[k + 1] = y; this.p[k + 2] = z;
    this.v[k] = vx; this.v[k + 1] = vy; this.v[k + 2] = vz;
    this.c0[k] = r0; this.c0[k + 1] = g0; this.c0[k + 2] = b0;
    this.c1[k] = r1; this.c1[k + 1] = g1; this.c1[k + 2] = b1;
    this.life[i] = life; this.ml[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a0; this.a1[i] = a1;
    this.drag[i] = drag; this.grav[i] = grav; this.att[i] = att;
  }
  update(dt) {
    const P = this.p, V = this.v, C = this.aCol.array, S = this.aSize.array, A = this.aAlpha.array;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (A[i] !== 0) A[i] = 0; continue; }
      this.life[i] -= dt;
      if (this.life[i] <= 0) { A[i] = 0; continue; }
      const k = i * 3, t = 1 - this.life[i] / this.ml[i];
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      V[k] *= dr; V[k + 1] = V[k + 1] * dr - this.grav[i] * dt; V[k + 2] *= dr;
      const ai = this.att[i];
      if (ai >= 0) {
        const at = this.attractors[ai];
        if (at && at.s > 0) {
          const dx = at.x - P[k], dy = at.y - P[k + 1], dz = at.z - P[k + 2], d = Math.hypot(dx, dy, dz) + 0.3;
          const f = at.s * dt / d;
          V[k] += dx * f; V[k + 1] += dy * f; V[k + 2] += dz * f;
          if (d < 0.6) this.life[i] = Math.min(this.life[i], 0.05);
        }
      }
      P[k] += V[k] * dt; P[k + 1] += V[k + 1] * dt; P[k + 2] += V[k + 2] * dt;
      S[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      A[i] = (this.a0[i] + (this.a1[i] - this.a0[i]) * t) * Math.min(1, t * 12);
      C[k] = this.c0[k] + (this.c1[k] - this.c0[k]) * t;
      C[k + 1] = this.c0[k + 1] + (this.c1[k + 1] - this.c0[k + 1]) * t;
      C[k + 2] = this.c0[k + 2] + (this.c1[k + 2] - this.c0[k + 2]) * t;
    }
    this.aPos.needsUpdate = true; this.aCol.needsUpdate = true; this.aSize.needsUpdate = true; this.aAlpha.needsUpdate = true;
  }
  clear() { this.life.fill(0); }
}

// ------------------------------------------------------------------ ribbons
export class Ribbon {
  constructor(parent, color, width = 0.006) {
    const MAX = 180;
    this.MAX = MAX; this.width = width;
    this.pos = new Float32Array(MAX * 2 * 3); this.aT = new Float32Array(MAX * 2); this.aS = new Float32Array(MAX * 2);
    for (let i = 0; i < MAX; i++) { this.aS[i * 2] = -1; this.aS[i * 2 + 1] = 1; }
    const idx = [];
    for (let i = 0; i < MAX - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    this.attrP = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.attrT = new THREE.BufferAttribute(this.aT, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.attrP); g.setAttribute('aT', this.attrT); g.setAttribute('aS', new THREE.BufferAttribute(this.aS, 1));
    g.setIndex(idx); g.setDrawRange(0, 0);
    this.uniforms = { uColor: { value: color.clone() }, uOpacity: { value: 1 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float aT; attribute float aS; varying float vT; varying float vS; void main(){ vT = aT; vS = aS; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 uColor; uniform float uOpacity; varying float vT; varying float vS;
        void main(){ float core = exp(-vS*vS*7.0); float glow = exp(-vS*vS*1.6) * 0.55; float a = smoothstep(0.0, 0.15, vT) * uOpacity;
          vec3 c = mix(uColor, vec3(1.0) * max(1.0, length(uColor)), core * 0.55) * (core * 1.6 + glow); gl_FragColor = vec4(c * a, 1.0); }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 999;
    parent.add(this.mesh);
    this.fading = -1;
  }
  set(points) {
    const n = Math.min(points.length, this.MAX);
    if (n < 2) { this.mesh.geometry.setDrawRange(0, 0); return; }
    const off = points.length - n;
    let total = 0;
    const cum = [0];
    for (let i = 1; i < n; i++) { total += points[off + i].distanceTo(points[off + i - 1]); cum.push(total); }
    total = Math.max(total, 1e-5);
    for (let i = 0; i < n; i++) {
      const p = points[off + i], a = points[off + Math.max(0, i - 1)], b = points[off + Math.min(n - 1, i + 1)];
      let tx = b.x - a.x, ty = b.y - a.y; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      const t = cum[i] / total;
      const w = this.width * (0.25 + 0.75 * Math.pow(t, 0.6)) * (1 - 0.6 * Math.max(0, (t - 0.96) / 0.04));
      const k = i * 6;
      this.pos[k] = p.x - ty * w; this.pos[k + 1] = p.y + tx * w; this.pos[k + 2] = p.z;
      this.pos[k + 3] = p.x + ty * w; this.pos[k + 4] = p.y - tx * w; this.pos[k + 5] = p.z;
      this.aT[i * 2] = t; this.aT[i * 2 + 1] = t;
    }
    this.attrP.needsUpdate = true; this.attrT.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, (n - 1) * 6);
  }
  dispose() { this.mesh.parent && this.mesh.parent.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

// ------------------------------------------------------------------ textures
function drawGlyph(ctx, h, rng) {
  ctx.lineWidth = Math.max(1.5, h * 0.13);
  ctx.beginPath();
  ctx.moveTo(0, -h / 2); ctx.lineTo(0, h / 2);
  const k = 1 + Math.floor(rng() * 3);
  for (let j = 0; j < k; j++) {
    const y0 = -h / 2 + rng() * h * 0.7, side = rng() < 0.5 ? -1 : 1;
    ctx.moveTo(0, y0); ctx.lineTo(side * h * 0.36, y0 + (rng() < 0.5 ? h * 0.28 : -h * 0.22));
    if (rng() < 0.35) ctx.lineTo(0, y0 + h * 0.5);
  }
  ctx.stroke();
}
export function runeCanvas(S, color, seed = 3) {
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const ctx = cv.getContext('2d'), rng = mulberry32(seed), R = S * 0.47;
  ctx.translate(S / 2, S / 2); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const ring = (r, w) => { ctx.lineWidth = w; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke(); };
  ring(R, S * 0.009); ring(R * 0.955, S * 0.0035); ring(R * 0.8, S * 0.01); ring(R * 0.765, S * 0.0035);
  for (let i = 0; i < 144; i++) {
    const a = (i / 144) * Math.PI * 2, l = i % 6 === 0 ? 0.035 : 0.016;
    ctx.lineWidth = S * 0.003; ctx.beginPath();
    ctx.moveTo(Math.cos(a) * R * 0.958, Math.sin(a) * R * 0.958); ctx.lineTo(Math.cos(a) * R * (0.958 - l), Math.sin(a) * R * (0.958 - l)); ctx.stroke();
  }
  const n = 22;
  for (let i = 0; i < n; i++) { ctx.save(); ctx.rotate((i / n) * Math.PI * 2); ctx.translate(0, -R * 0.868); drawGlyph(ctx, S * 0.05, rng); ctx.restore(); }
  ctx.lineWidth = S * 0.004;
  for (let t = 0; t < 2; t++) {
    ctx.beginPath();
    for (let i = 0; i <= 3; i++) { const a = (i / 3) * Math.PI * 2 + t * Math.PI / 3 - Math.PI / 2; const x = Math.cos(a) * R * 0.765, y = Math.sin(a) * R * 0.765; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke();
  }
  ring(R * 0.42, S * 0.005); ring(R * 0.39, S * 0.002); ring(R * 0.16, S * 0.006);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath(); ctx.arc(Math.cos(a) * R * 0.765, Math.sin(a) * R * 0.765, S * 0.016, 0, Math.PI * 2); ctx.stroke();
    ctx.save(); ctx.rotate(a + Math.PI / 2); ctx.translate(0, -R * 0.29); drawGlyph(ctx, S * 0.04, rng); ctx.restore();
  }
  for (let i = 0; i < 4; i++) {
    ctx.save(); ctx.rotate((i / 4) * Math.PI * 2 + Math.PI / 4);
    ctx.beginPath(); ctx.moveTo(-S * 0.02, -R * 0.62); ctx.lineTo(0, -R * 0.7); ctx.lineTo(S * 0.02, -R * 0.62); ctx.stroke();
    ctx.restore();
  }
  return cv;
}
function starCanvas() {
  const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const ctx = cv.getContext('2d'), c = S / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.15, 'rgba(255,240,210,0.6)'); g.addColorStop(1, 'rgba(255,220,160,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  for (const [w, h] of [[4, c], [c, 4]]) {
    ctx.beginPath(); ctx.moveTo(c - w * 0.5, c); ctx.lineTo(c, c - h); ctx.lineTo(c + w * 0.5, c); ctx.lineTo(c, c + h); ctx.closePath(); ctx.fill();
  }
  return cv;
}

// ------------------------------------------------------------------ FX hub
export class FX {
  constructor(game) {
    this.g = game; const scene = game.scene;
    this.glow = new Particles(scene, 9000, true);
    this.smokeP = new Particles(scene, 4500, false);
    this.tasks = [];
    this.trauma = 0; this.aberr = 0; this.shakeT = 0;
    this.lights = [];
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight('#ffffff', 0, 55, 1.6);
      scene.add(l); this.lights.push({ l, t: 0, dur: 0, peak: 0, held: false });
    }
    const runeTex = new THREE.CanvasTexture(runeCanvas(1024, '#ffffff', 11));
    runeTex.colorSpace = THREE.SRGBColorSpace; runeTex.anisotropy = 4;
    this.runeTex = runeTex;
    this.starTex = new THREE.CanvasTexture(starCanvas()); this.starTex.colorSpace = THREE.SRGBColorSpace;
    this.runeGold = runeCanvas(1024, '#9ffcec', 5);
    this.runeInk = runeCanvas(1024, '#0b1030', 5);
    this.cv = document.getElementById('fx'); this.ctx = this.cv.getContext('2d');
    this.flashEl = document.getElementById('flash');
    this.flashS = null; this.impact = null; this.dirty2d = false;
    this.resize();
  }
  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    this.cv.width = Math.floor(innerWidth * dpr); this.cv.height = Math.floor(innerHeight * dpr);
    this.cw = this.cv.width; this.ch = this.cv.height;
    const r = this.g.renderer, sz = r.getDrawingBufferSize(new THREE.Vector2());
    const s = sz.y / (2 * Math.tan(THREE.MathUtils.degToRad(this.g.camera.fov) / 2));
    this.glow.uniforms.uScale.value = s; this.smokeP.uniforms.uScale.value = s;
  }
  clear() { this.glow.clear(); this.smokeP.clear(); }

  // --- particle presets
  flame(p, s = 1) {
    this.glow.emit(p.x + rs() * 0.2 * s, p.y, p.z + rs() * 0.2 * s, rs() * 0.5 * s, (1.6 + rr() * 1.6) * s, rs() * 0.5 * s,
      0.45 + rr() * 0.45, 0.9 * s, 0.15 * s, 4.2, 1.9, 0.5, 1.5, 0.2, 0.03, 1, 0, 1.2, -0.8);
  }
  smoke(p, s = 1, a = 0.5) {
    const g = 0.2 + rr() * 0.1;
    this.smokeP.emit(p.x, p.y, p.z, rs() * 0.5, 0.8 + rr() * 0.8, rs() * 0.5, 2.2 + rr() * 1.6, s, s * 3,
      g, g, g, 0.5, 0.5, 0.52, a, 0, 0.6, -0.15);
  }
  dust(p, s = 1, n = 8) {
    for (let i = 0; i < n; i++) {
      const a = rr() * Math.PI * 2, v = (0.8 + rr() * 2) * s;
      this.smokeP.emit(p.x + rs() * 0.3 * s, p.y + rr() * 0.3, p.z + rs() * 0.3 * s, Math.cos(a) * v, 0.4 + rr() * 0.8 * s, Math.sin(a) * v,
        1.1 + rr() * 1.3, 0.5 * s, 2.0 * s, 0.66, 0.58, 0.46, 0.78, 0.74, 0.66, 0.55, 0, 1.6, -0.1);
    }
  }
  mist(p, s = 1, n = 6, col = [0.96, 0.97, 1]) {
    for (let i = 0; i < n; i++) {
      this.smokeP.emit(p.x + rs() * 0.4 * s, p.y + rs() * 0.3 * s, p.z + rs() * 0.4 * s, rs() * 1.2 * s, rr() * 0.8 * s, rs() * 1.2 * s,
        1.0 + rr() * 0.9, 0.9 * s, 3.2 * s, col[0], col[1], col[2], col[0] * 0.9, col[1] * 0.92, col[2] * 0.95, 0.85, 0, 1.4, -0.1);
    }
  }
  sparks(p, n, col, speed = 6, life = 0.8, grav = 6, size = 0.14) {
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(rs(), rs(), rs()).normalize().multiplyScalar(speed * (0.3 + rr() * 0.9));
      this.glow.emit(p.x, p.y, p.z, v.x, v.y + speed * 0.25, v.z, life * (0.5 + rr()), size, size * 0.3,
        col[0], col[1], col[2], col[0] * 0.6, col[1] * 0.4, col[2] * 0.4, 1, 0, 0.8, grav);
    }
  }
  fireball(p, radius) {
    for (let i = 0; i < 70; i++) {
      const v = new THREE.Vector3(rs(), rs() * 0.7 + 0.35, rs()).normalize().multiplyScalar((2 + rr() * 6) * radius / 3.5);
      this.glow.emit(p.x, p.y + 0.3, p.z, v.x, v.y, v.z, 0.45 + rr() * 0.55, (1.4 + rr() * 1.6) * radius / 3.5, 0.3,
        5.5, 2.4, 0.6, 1.3, 0.15, 0.02, 1, 0, 2.2, -1.5);
    }
    for (let i = 0; i < 26; i++) {
      const v = new THREE.Vector3(rs(), rr() * 0.8 + 0.2, rs()).normalize().multiplyScalar((1 + rr() * 2.5) * radius / 3.5);
      const g = 0.12 + rr() * 0.08;
      this.smokeP.emit(p.x, p.y + 0.5, p.z, v.x, v.y + 1, v.z, 2 + rr() * 2, 1.5 * radius / 3.5, 5 * radius / 3.5, g, g, g, 0.42, 0.4, 0.4, 0.7, 0, 1.0, -0.4);
    }
    this.sparks(p, 50, [4.5, 2, 0.5], 12 * radius / 3.5, 1.4, 9, 0.16);
  }

  // --- world objects
  light(pos, color, intensity, dur) {
    let L = this.lights.find((x) => !x.held && x.t >= x.dur) || this.lights.reduce((a, b) => (!b.held && b.t / (b.dur || 1) > a.t / (a.dur || 1) ? b : a));
    L.l.position.copy(pos); L.l.color.set(color); L.peak = intensity; L.t = 0; L.dur = dur; L.l.intensity = intensity;
    return L;
  }
  holdLight(color, intensity) {
    const L = this.lights.find((x) => !x.held && x.t >= x.dur) || this.lights.find((x) => !x.held);
    if (!L) return null;
    L.held = true; L.l.color.set(color); L.l.intensity = intensity; L.t = 0; L.dur = 0;
    return L;
  }
  releaseLight(L) { if (L) { L.held = false; L.l.intensity = 0; L.t = L.dur = 0; } }

  runeCircle(pos, normal, radius, color, dur, opts = {}) {
    const mat = new THREE.MeshBasicMaterial({ map: this.runeTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, opacity: 0 });
    if (opts.noDepth) mat.depthTest = false;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    mesh.position.copy(pos);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize());
    mesh.renderOrder = 6;
    this.g.scene.add(mesh);
    let t = 0;
    const spin = opts.spin ?? 0.4, grow = opts.grow ?? 0.28;
    const h = { mesh, alive: true, kill: () => { h.alive = false; } };
    this.tasks.push((dt) => {
      t += dt;
      const k = Math.min(1, t / grow), e = 1 + 1.6 * Math.pow(k - 1, 3) + 0.6 * Math.pow(k - 1, 2);
      mesh.scale.setScalar(radius * (0.55 + 0.45 * e));
      mesh.rotateZ(spin * dt);
      const fadeIn = Math.min(1, t / 0.08), fadeOut = 1 - Math.max(0, (t - dur * 0.62) / (dur * 0.38));
      mat.opacity = Math.max(0, fadeIn * fadeOut) * (opts.opacity ?? 1);
      if (t >= dur || !h.alive) { this.g.scene.remove(mesh); mesh.geometry.dispose(); mat.dispose(); return false; }
      return true;
    });
    return h;
  }
  groundRing(pos, color, radius, dur = 0.7, width = 0.06) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uC: { value: new THREE.Color(color) }, uK: { value: 0 }, uW: { value: width } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vU; void main(){ vU = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 uC; uniform float uK; uniform float uW; varying vec2 vU; void main(){ float d = length(vU);
        float ring = exp(-pow((d - 0.9) / uW, 2.0)); float fill = smoothstep(0.9, 0.0, d) * 0.12; float a = (1.0 - uK); a *= a;
        gl_FragColor = vec4(uC * (ring + fill) * a, 1.0); }`,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    mesh.rotation.x = -Math.PI / 2; mesh.position.copy(pos); mesh.position.y += 0.35; mesh.renderOrder = 6;
    this.g.scene.add(mesh);
    let t = 0;
    this.tasks.push((dt) => {
      t += dt; const k = Math.min(1, t / dur);
      mat.uniforms.uK.value = k;
      mesh.scale.setScalar(radius * (0.12 + 0.88 * (1 - Math.pow(1 - k, 3))));
      if (k >= 1) { this.g.scene.remove(mesh); mesh.geometry.dispose(); mat.dispose(); return false; }
      return true;
    });
  }
  glint(parent, camPos, scale = 0.035) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.starTex, color: new THREE.Color(3, 2.7, 2.1), blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true }));
    sp.position.copy(camPos); sp.renderOrder = 1000; parent.add(sp);
    let t = 0;
    this.tasks.push((dt) => {
      t += dt; const k = t / 0.55;
      sp.scale.setScalar(scale * (k < 0.25 ? k / 0.25 : 1 - (k - 0.25) / 0.75 * 0.8) * (1 + 0.15 * Math.sin(t * 40)));
      sp.material.rotation = t * 1.5;
      if (k >= 1) { parent.remove(sp); sp.material.dispose(); return false; }
      return true;
    });
    return sp;
  }
  task(fn) { this.tasks.push(fn); }

  // --- screen effects
  shake(a) { this.trauma = Math.min(1.2, this.trauma + a); }
  flash(color, alpha, dur) { this.flashEl.style.background = color; this.flashS = { a: alpha, dur, t: 0 }; }
  impactFrame(cx, cy, ang, dur = 0.36) { this.impact = { t: 0, dur, cx, cy, ang, seed: Math.floor(Math.random() * 1e6) }; }

  update(dt) {
    this.glow.update(dt); this.smokeP.update(dt);
    if (this.tasks.length) this.tasks = this.tasks.filter((f) => f(dt));
    for (const L of this.lights) {
      if (L.held || L.dur <= 0) continue;
      L.t += dt;
      const k = Math.min(1, L.t / L.dur);
      L.l.intensity = L.peak * (1 - k) * (1 - k);
      if (k >= 1) { L.l.intensity = 0; L.dur = 0; }
    }
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.aberr = Math.max(0, this.aberr - dt * 2.2);
    this.shakeT += dt;
    if (this.flashS) {
      const f = this.flashS; f.t += dt; const k = Math.min(1, f.t / f.dur);
      this.flashEl.style.opacity = String(f.a * (1 - k) * (1 - k));
      if (k >= 1) { this.flashS = null; this.flashEl.style.opacity = '0'; }
    }
    this.draw2D(dt);
  }
  shakeOffset(out) {
    const s = this.trauma * this.trauma, t = this.shakeT * 28;
    out.set(Math.sin(t * 1.1) * 0.6 + Math.sin(t * 2.3) * 0.4, Math.sin(t * 0.9 + 4) * 0.6 + Math.sin(t * 2.7) * 0.4, Math.sin(t * 1.7 + 1) * 0.5).multiplyScalar(s * 0.028);
    return out;
  }
  slashLine(ax, ay, bx, by, dur = 0.55) { (this.lines ||= []).push({ ax, ay, bx, by, t: 0, dur }); }
  draw2D(dt) {
    const ctx = this.ctx;
    if (this.dirty2d) { ctx.clearRect(0, 0, this.cw, this.ch); this.dirty2d = false; }
    if (this.lines && this.lines.length && !this.impact) {
      this.dirty2d = true;
      const W = this.cw, H = this.ch;
      this.lines = this.lines.filter((L) => {
        L.t += dt; const k = L.t / L.dur; if (k >= 1) return false;
        const dx = L.bx - L.ax, dy = L.by - L.ay, l = Math.hypot(dx * W, dy * H) || 1, ux = dx * W / l, uy = dy * H / l;
        const cx = (L.ax + L.bx) / 2 * W, cy = (L.ay + L.by) / 2 * H, ext = Math.max(W, H) * 1.5;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineCap = 'round';
        for (const [w, a, c] of [[H * 0.03, 0.25, '60,220,210'], [H * 0.012, 0.6, '170,255,240'], [H * 0.004, 1, '255,255,255']]) {
          ctx.strokeStyle = `rgba(${c},${a * (1 - k) * (1 - k)})`; ctx.lineWidth = w * (1 - k * 0.6);
          ctx.beginPath(); ctx.moveTo(cx - ux * ext, cy - uy * ext); ctx.lineTo(cx + ux * ext, cy + uy * ext); ctx.stroke();
        }
        ctx.restore();
        return true;
      });
    }
    const I = this.impact;
    if (!I) return;
    I.t += dt;
    const k = I.t / I.dur;
    if (k >= 1) { this.impact = null; return; }
    this.dirty2d = true;
    const W = this.cw, H = this.ch, cx = I.cx * W, cy = I.cy * H;
    const dark = k < 0.3, fade = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
    const rng = mulberry32(I.seed + (dark ? 0 : 7));
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.fillStyle = dark ? 'rgba(6,14,44,0.85)' : 'rgba(206,246,240,0.9)';
    ctx.fillRect(0, 0, W, H);
    const ink = dark ? '#9ffcec' : '#0b1030';
    ctx.fillStyle = ink;
    const M = Math.max(W, H) * 1.4;
    for (let i = 0; i < 140; i++) {
      const a = rng() * Math.PI * 2, r0 = (0.07 + rng() * 0.32) * H, w = (0.0015 + rng() * 0.006) * H;
      const ca = Math.cos(a), sa = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(cx + ca * r0, cy + sa * r0);
      ctx.lineTo(cx + ca * M - sa * w, cy + sa * M + ca * w);
      ctx.lineTo(cx + ca * M + sa * w, cy + sa * M - ca * w);
      ctx.closePath(); ctx.fill();
    }
    const dx = Math.cos(I.ang), dy = Math.sin(I.ang);
    ctx.strokeStyle = ink;
    for (let i = 0; i < 28; i++) {
      const off = (rng() - 0.5) * H * 1.1, len = (0.25 + rng() * 0.8) * W, s = (rng() - 0.5) * W * 0.7;
      ctx.lineWidth = (0.6 + rng() * 2.4) * (H / 900);
      const ox = cx - dy * off + dx * s, oy = cy + dx * off + dy * s;
      ctx.beginPath(); ctx.moveTo(ox - dx * len / 2, oy - dy * len / 2); ctx.lineTo(ox + dx * len / 2, oy + dy * len / 2); ctx.stroke();
    }
    ctx.lineWidth = H * 0.007; ctx.strokeStyle = dark ? '#ffffff' : '#000000';
    ctx.beginPath(); ctx.moveTo(cx - dx * W * 1.5, cy - dy * W * 1.5); ctx.lineTo(cx + dx * W * 1.5, cy + dy * W * 1.5); ctx.stroke();
    const R = H * 0.47 * (1 + k * 0.1);
    ctx.translate(cx, cy); ctx.rotate(k * 0.3 + (I.seed % 7));
    ctx.drawImage(dark ? this.runeGold : this.runeInk, -R, -R, R * 2, R * 2);
    ctx.restore();
  }
}

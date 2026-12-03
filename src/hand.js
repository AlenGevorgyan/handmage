// First-person hand + forearm built from 21 joints (MediaPipe topology), rendered in
// camera space. Driven by real webcam world-landmarks, or by canned open/pinch poses.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { CONN } from './tracking.js';

const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
// right hand, back of the hand toward the viewer, fingers up (metres)
const OPEN = [v3(0, 0, 0),
  v3(-0.025, 0.02, 0.01), v3(-0.05, 0.042, 0.016), v3(-0.07, 0.062, 0.02), v3(-0.086, 0.08, 0.02),
  v3(-0.026, 0.09, 0), v3(-0.032, 0.13, -0.004), v3(-0.035, 0.155, -0.006), v3(-0.037, 0.176, -0.006),
  v3(-0.004, 0.095, 0), v3(-0.004, 0.14, -0.004), v3(-0.004, 0.168, -0.006), v3(-0.004, 0.19, -0.006),
  v3(0.017, 0.088, 0), v3(0.021, 0.128, -0.004), v3(0.024, 0.152, -0.006), v3(0.026, 0.171, -0.006),
  v3(0.035, 0.075, 0), v3(0.043, 0.104, -0.003), v3(0.048, 0.123, -0.004), v3(0.052, 0.14, -0.004)];
const PINCH = OPEN.map((p) => p.clone());
PINCH[2].set(-0.045, 0.05, 0.022); PINCH[3].set(-0.055, 0.078, 0.035); PINCH[4].set(-0.052, 0.104, 0.04);
PINCH[6].set(-0.034, 0.122, 0.022); PINCH[7].set(-0.045, 0.122, 0.045); PINCH[8].set(-0.051, 0.106, 0.046);
PINCH[10].set(-0.006, 0.137, 0.008); PINCH[11].set(-0.007, 0.162, 0.012); PINCH[12].set(-0.008, 0.182, 0.014);
const RAD = [0.016, 0.012, 0.011, 0.0098, 0.009, 0.0095, 0.0088, 0.0082, 0.0076, 0.0098, 0.009, 0.0084, 0.0078,
  0.0092, 0.0085, 0.0079, 0.0073, 0.0085, 0.0076, 0.007, 0.0065];
const PALM = [0, 1, 2, 5, 9, 13, 17];
const UP = new THREE.Vector3(0, 1, 0);

export class FPHand {
  constructor(camera) {
    this.group = new THREE.Group();
    camera.add(this.group);
    const mat = new THREE.MeshStandardMaterial({ color: '#4fb8b0', roughness: 0.5, metalness: 0.05, emissive: '#0c3236' });
    const skin = new THREE.MeshStandardMaterial({ color: '#dca27f', roughness: 0.65, emissive: '#2a140c' });
    this.mat = mat;
    const sg = new THREE.SphereGeometry(1, 14, 10), cg = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
    this.joints = RAD.map(() => { const m = new THREE.Mesh(sg, mat); this.group.add(m); return m; });
    this.bones = CONN.map(() => { const m = new THREE.Mesh(cg, mat); this.group.add(m); return m; });
    this.palm = new THREE.Mesh(new THREE.BufferGeometry(), mat); this.group.add(this.palm);
    this.arm = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.62, 1, 18, 1, true), skin); this.group.add(this.arm);
    this.cuff = new THREE.Mesh(new THREE.TorusGeometry(1, 0.18, 8, 24), new THREE.MeshStandardMaterial({ color: '#c9d4e8', metalness: 0.8, roughness: 0.3, emissive: '#1a2236' }));
    this.group.add(this.cuff);
    this.P = RAD.map(() => new THREE.Vector3());
    this.q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.55, 0.15, 0.32));
    this.pinchPoint = new THREE.Vector3();
    this.t = 0;
    this.group.traverse((o) => { o.frustumCulled = false; o.renderOrder = 2; });
  }
  setVisible(v) { this.group.visible = v; }
  // target: camera-space point where the pinch (thumb/index tips) should sit
  update(dt, target, pinchAmt, world, scale = 1.25) {
    this.t += dt;
    const P = this.P;
    if (world) {
      const s = 0.095 * scale / Math.max(1e-4, world[0].distanceTo(world[9]));
      for (let i = 0; i < 21; i++) P[i].copy(world[i]).sub(world[0]).multiplyScalar(s);
    } else {
      const sway = Math.sin(this.t * 1.3) * 0.02;
      const q = this.q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(sway, 0, sway * 0.6)));
      for (let i = 0; i < 21; i++) P[i].lerpVectors(OPEN[i], PINCH[i], pinchAmt).multiplyScalar(scale).applyQuaternion(q);
    }
    const mid = new THREE.Vector3().addVectors(P[4], P[8]).multiplyScalar(0.5);
    const off = new THREE.Vector3().subVectors(target, mid);
    for (const p of P) p.add(off);
    this.pinchPoint.copy(target);
    const k = scale;
    for (let i = 0; i < 21; i++) { this.joints[i].position.copy(P[i]); this.joints[i].scale.setScalar(RAD[i] * k); }
    CONN.forEach(([a, b], i) => this.cyl(this.bones[i], P[a], P[b], Math.min(RAD[a], RAD[b]) * k));
    // palm slab
    const n = new THREE.Vector3().subVectors(P[5], P[0]).cross(new THREE.Vector3().subVectors(P[17], P[0])).normalize().multiplyScalar(0.0085 * k);
    const pts = [];
    for (const i of PALM) { pts.push(P[i].clone().add(n), P[i].clone().sub(n)); }
    this.palm.geometry.dispose();
    try { this.palm.geometry = new ConvexGeometry(pts); } catch (e) { this.palm.geometry = new THREE.BufferGeometry(); }
    // forearm going out of frame to the lower right
    const dir = new THREE.Vector3().subVectors(P[0], P[9]).normalize().lerp(new THREE.Vector3(0.45, -0.8, 0.4).normalize(), 0.55).normalize();
    const elbow = P[0].clone().addScaledVector(dir, 0.6);
    this.cyl(this.arm, P[0].clone().addScaledVector(dir, -0.005), elbow, 0.026 * k / 0.62);
    this.cuff.position.copy(P[0]).addScaledVector(dir, 0.012);
    this.cuff.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    this.cuff.scale.setScalar(0.024 * k);
  }
  cyl(m, a, b, r) {
    const d = new THREE.Vector3().subVectors(b, a), len = d.length();
    m.position.addVectors(a, b).multiplyScalar(0.5);
    if (len > 1e-6) m.quaternion.setFromUnitVectors(UP, d.divideScalar(len));
    m.scale.set(r, len, r);
  }
}

// Input: webcam hand tracking (MediaPipe HandLandmarker, runs locally) with pinch
// detection, or a mouse fallback where holding the button = pinching.
import * as THREE from 'three';

const MP_VER = '0.10.14';
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/vision_bundle.mjs`;
const MP_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/wasm`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
export const CONN = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14],
  [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Tracker {
  constructor(canvas) {
    this.mode = 'mouse';
    this.ndc = new THREE.Vector2(0.25, -0.3);
    this.present = true; this.down = false; this.pinchAmt = 0; this.world = null; this.lostT = 0;
    this.camReady = false; this.lastT = -1;
    this.video = document.getElementById('video');
    this.overlay = document.getElementById('camoverlay');
    this.octx = this.overlay.getContext('2d');
    canvas.addEventListener('pointermove', (e) => {
      if (this.mode !== 'mouse') return;
      this.ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    });
    canvas.addEventListener('pointerdown', (e) => { if (this.mode === 'mouse' && e.button === 0) { this.ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1); this.down = true; } });
    addEventListener('pointerup', (e) => { if (this.mode === 'mouse' && e.button === 0) this.down = false; });
    addEventListener('blur', () => { if (this.mode === 'mouse') this.down = false; });
  }

  async startCamera(status) {
    status('Waking the camera…');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
    this.video.srcObject = stream;
    await this.video.play();
    status('Summoning the hand spirits…');
    const mp = await import(MP_URL);
    const fs = await mp.FilesetResolver.forVisionTasks(MP_WASM);
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numHands: 1,
      minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { this.lm = await mp.HandLandmarker.createFromOptions(fs, opts('GPU')); }
    catch (e) { this.lm = await mp.HandLandmarker.createFromOptions(fs, opts('CPU')); }
    this.overlay.width = this.video.videoWidth || 640;
    this.overlay.height = this.video.videoHeight || 480;
    this.camReady = true;
    this.setMode('camera');
  }
  setMode(m) {
    if (m === 'camera' && !this.camReady) return false;
    this.mode = m; this.down = false; this.present = m === 'mouse'; this.world = null;
    document.getElementById('camframe').classList.toggle('off', m !== 'camera' || this.camHidden);
    return true;
  }

  update(dt) {
    if (this.mode !== 'camera') { this.pinchAmt += ((this.down ? 1 : 0) - this.pinchAmt) * Math.min(1, dt * 16); return; }
    const v = this.video;
    if (v.readyState < 2 || v.currentTime === this.lastT) return;
    this.lastT = v.currentTime;
    const res = this.lm.detectForVideo(v, performance.now());
    const L = res.landmarks && res.landmarks[0], W = res.worldLandmarks && res.worldLandmarks[0];
    this.draw(L);
    if (!L) {
      this.lostT += 1 / 30;
      if (this.lostT > 0.25) { this.present = false; this.down = false; this.world = null; }
      return;
    }
    this.lostT = 0; this.present = true;
    const ax = (v.videoWidth || 640) / (v.videoHeight || 480);
    const d = (a, b) => Math.hypot((a.x - b.x) * ax, a.y - b.y, (a.z - b.z) * ax);
    const r = d(L[4], L[8]) / Math.max(1e-4, d(L[0], L[9]));
    if (!this.down && r < 0.3) this.down = true;
    else if (this.down && r > 0.46) this.down = false;
    this.pinchAmt = clamp((0.8 - r) / 0.5, 0, 1);
    const mx = 1 - (L[4].x + L[8].x) / 2, my = (L[4].y + L[8].y) / 2;
    const tx = clamp((mx - 0.5) * 2 * 1.55, -1.05, 1.05), ty = clamp(-(my - 0.45) * 2 * 1.55, -1.05, 1.05);
    const sp = Math.hypot(tx - this.ndc.x, ty - this.ndc.y);
    const a = clamp(0.3 + sp * 3, 0.3, 0.9);
    this.ndc.x += (tx - this.ndc.x) * a; this.ndc.y += (ty - this.ndc.y) * a;
    if (W) {
      if (!this.world) this.world = W.map(() => new THREE.Vector3());
      const fresh = this.world.every((p) => p.lengthSq() === 0);
      W.forEach((p, i) => {
        const t = new THREE.Vector3(-p.x, -p.y, p.z);
        if (fresh) this.world[i].copy(t); else this.world[i].lerp(t, 0.6);
      });
    }
  }

  draw(L) {
    const c = this.octx, w = this.overlay.width, h = this.overlay.height;
    c.clearRect(0, 0, w, h);
    if (!L) return;
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = 'rgba(70,40,20,0.55)'; c.lineWidth = 7;
    c.beginPath(); for (const [a, b] of CONN) { c.moveTo(L[a].x * w, L[a].y * h); c.lineTo(L[b].x * w, L[b].y * h); } c.stroke();
    c.strokeStyle = 'rgba(255,244,222,0.95)'; c.lineWidth = 3.5;
    c.beginPath(); for (const [a, b] of CONN) { c.moveTo(L[a].x * w, L[a].y * h); c.lineTo(L[b].x * w, L[b].y * h); } c.stroke();
    const mx = (L[4].x + L[8].x) / 2 * w, my = (L[4].y + L[8].y) / 2 * h;
    c.lineWidth = 3; c.strokeStyle = '#fff';
    c.beginPath(); c.arc(mx, my, this.down ? 9 : 13, 0, Math.PI * 2); c.stroke();
    if (this.down) { c.fillStyle = 'rgba(255,255,255,0.9)'; c.beginPath(); c.arc(mx, my, 5, 0, Math.PI * 2); c.fill(); }
  }
}

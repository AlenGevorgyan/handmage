import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { initTerrain, heightAt, createEnvironment, LOOK_AT } from './world.js';
import { Physics } from './physics.js';
import { Destruction } from './destruct.js';
import { FX } from './fx.js';
import { Sfx } from './audio.js';
import { Spells, SPELLS } from './spells.js';
import { FPHand } from './hand.js';
import { Tracker } from './tracking.js';

// ------------------------------------------------------------------ renderer & scene
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.03, 2000);
scene.add(camera);
initTerrain();
const camPos = new THREE.Vector3(0, heightAt(0, 6) + 1.75, 6);
camera.position.copy(camPos); camera.lookAt(LOOK_AT);

const env = createEnvironment(scene, camera);
const physics = new Physics(heightAt);
const sfx = new Sfx();

const game = {
  scene, camera, renderer, physics, sfx, env, camPos, time: 0,
  ndcToCam(ndc, depth, out = new THREE.Vector3()) {
    const th = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    return out.set(ndc.x * th * camera.aspect * depth, ndc.y * th * depth, -depth);
  },
  toast(msg) { toast(msg); },
};
const fx = new FX(game); game.fx = fx;
const d = new Destruction(game); game.d = d;
d.build(camPos);
const spells = new Spells(game);
const hand = new FPHand(camera);
const tracker = new Tracker(canvas);

// ------------------------------------------------------------------ picking
const ray = new THREE.Raycaster(); ray.far = 320;
game.pick = (ndc, precise = false, hills = false) => {
  ray.setFromCamera(ndc, camera);
  const o = ray.ray.origin, dv = ray.ray.direction;
  let best = null, prev = 0;
  for (let t = 0.5; t < 300; t += t < 30 ? 0.4 : t < 100 ? 1 : 2.5) {
    if (o.y + dv.y * t < heightAt(o.x + dv.x * t, o.z + dv.z * t)) {
      let lo = prev, hi = t;
      for (let k = 0; k < 10; k++) { const m = (lo + hi) / 2; if (o.y + dv.y * m < heightAt(o.x + dv.x * m, o.z + dv.z * m)) hi = m; else lo = m; }
      best = o.clone().addScaledVector(dv, hi);
      break;
    }
    prev = t;
  }
  if (precise || hills) {
    const objs = d.slicables.filter((s) => precise || s.kind === 'hill').map((s) => s.mesh);
    if (precise) objs.push(d.mesh);
    const hit = ray.intersectObjects(objs, false)[0];
    if (hit && (!best || hit.distance < best.distanceTo(o))) best = hit.point.clone();
  }
  if (!best) { best = o.clone().addScaledVector(dv, 140); best.y = heightAt(best.x, best.z); }
  return best;
};

// ------------------------------------------------------------------ post-processing
const composer = new EffectComposer(renderer);
composer.renderTarget1.samples = 4; composer.renderTarget2.samples = 4;
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.5, 0.55, 0.9);
composer.addPass(bloom);
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uAb: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uAb; varying vec2 vUv;
    void main(){ vec2 c = vUv - 0.5; float d = length(c); vec2 off = c * (0.003 + uAb * 0.022) * d * 2.0;
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      float l = dot(col, vec3(0.299, 0.587, 0.114)); col = mix(vec3(l), col, 1.12);
      col *= 1.0 - 0.38 * smoothstep(0.38, 0.9, d);
      gl_FragColor = vec4(col, 1.0); }`,
});
composer.addPass(grade);
composer.addPass(new OutputPass());

// ------------------------------------------------------------------ UI
let started = false;
const ICONS = {
  fire: '<path d="M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 2 4 1-2 1-5 1-8z" fill="#ff8a3a" stroke="#ffd29a" stroke-width="1"/><path d="M12 12c.6 2 2.4 2.6 2.4 4.6a2.4 2.4 0 0 1-4.8 0c0-1.4 1.2-2.2 2.4-4.6z" fill="#ffe27a"/>',
  frost: '<g stroke="#bdeaff" stroke-width="1.8" stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7"/><path d="M12 5l-2-2M12 5l2-2M12 19l-2 2M12 19l2 2M6 8.5L3.5 9M6 8.5L5.5 6M18 15.5l2.5-.5M18 15.5l.5 2.5M6 15.5l-2.5-.5M6 15.5l-.5 2.5M18 8.5l2.5.5M18 8.5l.5-2.5"/></g>',
  gust: '<g fill="none" stroke="#e2f1ff" stroke-width="1.9" stroke-linecap="round"><path d="M3 9h11a3 3 0 1 0-3-3"/><path d="M3 13h15a3 3 0 1 1-3 3"/><path d="M5 17h6"/></g>',
  bloom: '<path d="M12 21v-8" stroke="#a7e27a" stroke-width="1.8"/><path d="M12 13C12 7 7 5 4 5c0 5 3 8 8 8zM12 15c0-5 4-7 8-7 0 4-3 7-8 7z" fill="#7fd84f" stroke="#c9f5a0" stroke-width=".8"/>',
  sun: '<circle cx="12" cy="12" r="5" fill="#ff9f2a" stroke="#ffe08a"/><g stroke="#ffcf5a" stroke-width="1.8" stroke-linecap="round"><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></g>',
  void: '<circle cx="12" cy="12" r="5.2" fill="#2a1240" stroke="#c99bff" stroke-width="1.2"/><ellipse cx="12" cy="12" rx="10" ry="3.4" fill="none" stroke="#b06bff" stroke-width="1.6" transform="rotate(-20 12 12)"/>',
  tornado: '<g stroke="#8ff0e0" stroke-width="1.9" stroke-linecap="round"><path d="M3 4h18M5 8h14M7 12h10M9 16h6M11 20h3"/></g>',
  levitate: '<ellipse cx="12" cy="18" rx="8" ry="2.6" fill="none" stroke="#ffc48a" stroke-width="1.5"/><path d="M8 13l4-4 4 4M12 9v8" fill="none" stroke="#ffe2b8" stroke-width="1.8" stroke-linecap="round"/><path d="M9 6l3-3 3 3" fill="none" stroke="#ffc48a" stroke-width="1.5" stroke-linecap="round"/>',
  rift: '<path d="M4 20L20 4" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M4 20L20 4" stroke="#5ff0dc" stroke-width="5" stroke-linecap="round" opacity=".35"/>',
};
const bar = document.getElementById('spellbar'), nameEl = document.getElementById('spellname'), hintEl = document.getElementById('hint');
const btns = SPELLS.map((s, i) => {
  const b = document.createElement('div');
  b.className = 'spell'; b.style.setProperty('--c', s.color); b.title = s.name;
  b.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[s.id]}</svg><span class="num">${i + 1}</span>`;
  b.addEventListener('pointerdown', (e) => { e.stopPropagation(); selectSpell(i); });
  bar.appendChild(b); return b;
});
function selectSpell(i) {
  if (!spells.select(i)) return;
  btns.forEach((b, k) => b.classList.toggle('active', k === spells.idx));
  nameEl.textContent = spells.spell.name;
  if (started) sfx.select();
}
let toastT = 0;
const toastEl = document.getElementById('toast');
function toast(msg) { toastEl.textContent = msg; toastEl.style.opacity = '1'; toastT = 2.2; }
function setHint(t) { if (hintEl.textContent !== t) hintEl.textContent = t; }

function reset() {
  spells.clear(); fx.clear(); d.reset(camPos);
  toast('The world is made whole again');
}
addEventListener('keydown', (e) => {
  if (!started) return;
  if (e.key >= '1' && e.key <= '9') selectSpell(+e.key - 1);
  else if (e.key === 'r' || e.key === 'R') reset();
  else if (e.key === 'm' || e.key === 'M') {
    const to = tracker.mode === 'camera' ? 'mouse' : 'camera';
    if (tracker.setMode(to)) toast(to === 'camera' ? 'Webcam hands' : 'Mouse: click and hold to pinch');
    else toast('Webcam not started. Reload and choose webcam');
  } else if (e.key === 'h' || e.key === 'H') {
    tracker.camHidden = !tracker.camHidden;
    document.getElementById('camframe').classList.toggle('off', tracker.mode !== 'camera' || tracker.camHidden);
  }
});
addEventListener('wheel', (e) => { if (started && !spells.active) selectSpell(spells.idx + (e.deltaY > 0 ? 1 : -1)); }, { passive: true });
document.getElementById('reset').addEventListener('click', () => started && reset());
selectSpell(8);

// ------------------------------------------------------------------ start screen
const startEl = document.getElementById('start'), statusEl = document.getElementById('status');
function go() { started = true; startEl.classList.add('hide'); sfx.init(); }
document.getElementById('btnMouse').addEventListener('click', () => { sfx.init(); tracker.setMode('mouse'); go(); });
document.getElementById('btnCam').addEventListener('click', async () => {
  sfx.init();
  try {
    await tracker.startCamera((s) => { statusEl.textContent = s; });
    go();
  } catch (err) {
    console.error(err);
    statusEl.textContent = 'Could not start hand tracking (' + (err.name || err.message || 'error') + '). Try mouse mode.';
  }
});

// ------------------------------------------------------------------ resize
function onResize() {
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  fx.resize();
}
addEventListener('resize', onResize);

// ------------------------------------------------------------------ loop
const clock = new THREE.Clock();
const look = new THREE.Vector2(), shake = new THREE.Vector3(), lookAt = new THREE.Vector3();
const handTarget = new THREE.Vector3();
let wasDown = false;

function frame() {
  requestAnimationFrame(frame);
  step(Math.min(clock.getDelta(), 1 / 30));
  composer.render();
}
function step(dt) {
  game.time += dt;
  const t = game.time;

  // input
  if (started) tracker.update(dt);
  const ndc = tracker.ndc;
  const down = started && tracker.down && tracker.present;
  if (down && !wasDown) spells.begin(ndc);
  else if (down) spells.move(ndc);
  else if (!down && wasDown) spells.end(ndc);
  wasDown = down;

  // camera: gentle parallax toward the hand + shake
  const lx = started ? ndc.x : Math.sin(t * 0.2) * 0.4, ly = started ? ndc.y : 0;
  look.x += (lx * 0.06 - look.x) * Math.min(1, dt * 3);
  look.y += (ly * 0.035 - look.y) * Math.min(1, dt * 3);
  fx.shakeOffset(shake);
  camera.position.copy(camPos).add(shake);
  lookAt.copy(LOOK_AT);
  camera.lookAt(lookAt);
  camera.rotateY(-look.x); camera.rotateX(look.y);
  camera.rotateZ(shake.z * 0.6);
  camera.updateMatrixWorld();

  // hand
  const showHand = started && tracker.present;
  hand.setVisible(showHand);
  if (showHand) {
    game.ndcToCam(ndc, 0.62, handTarget);
    hand.update(dt, handTarget, tracker.pinchAmt, tracker.mode === 'camera' ? tracker.world : null);
  }

  // hint
  if (started) {
    if (tracker.mode === 'camera' && !tracker.present) setHint('Show your hand to the camera');
    else if (!down) setHint(tracker.mode === 'camera' ? 'Pinch your fingers to begin' : 'Hold the mouse button to begin');
    else setHint(spells.spell.hint);
  }
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) toastEl.style.opacity = '0'; }

  // simulation
  spells.update(dt);
  physics.step(dt);
  d.update(dt);
  env.update(t, dt);
  fx.update(dt);
  grade.uniforms.uAb.value = fx.aberr;
}
frame();

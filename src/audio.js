// Procedural sound effects with WebAudio (no asset files).
export class Sfx {
  constructor() { this.ctx = null; this.last = {}; this.hums = new Map(); }
  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    const ctx = (this.ctx = new C());
    this.master = ctx.createGain(); this.master.gain.value = 0.75;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 4;
    this.master.connect(comp); comp.connect(ctx.destination);
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
  }
  get ok() { return !!this.ctx; }
  rate(name, ms) { const n = performance.now(); if (this.last[name] && n - this.last[name] < ms) return false; this.last[name] = n; return true; }

  noise(dur, { type = 'lowpass', f0 = 1000, f1 = f0, q = 0.8, gain = 0.5, attack = 0.005, delay = 0 } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }
  tone(f0, f1, dur, { type = 'sine', gain = 0.3, attack = 0.005, delay = 0 } = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }

  select() { this.tone(880, 1320, 0.12, { gain: 0.08 }); this.tone(1320, 1760, 0.1, { gain: 0.05, delay: 0.05 }); }
  pinch() {
    const base = [1568, 1976, 2349, 2637][Math.floor(Math.random() * 4)];
    this.tone(base, base * 1.01, 0.5, { gain: 0.09, attack: 0.003 });
    this.tone(base * 1.5, base * 1.5, 0.35, { gain: 0.05, delay: 0.03 });
  }
  humStart(id, freq = 180) {
    if (!this.ctx) return;
    this.humStop(id);
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = freq;
    const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = freq * 2.01;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500; f.Q.value = 4;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.045, t + 0.15);
    o.connect(f); o2.connect(f); f.connect(g); g.connect(this.master); o.start(); o2.start();
    this.hums.set(id, { o, o2, f, g, freq });
  }
  humSet(id, k) {
    const h = this.hums.get(id); if (!h) return;
    const t = this.ctx.currentTime;
    h.o.frequency.setTargetAtTime(h.freq * (1 + k * 1.2), t, 0.05);
    h.o2.frequency.setTargetAtTime(h.freq * 2.01 * (1 + k * 1.2), t, 0.05);
    h.f.frequency.setTargetAtTime(500 + k * 2200, t, 0.05);
  }
  humStop(id) {
    const h = this.hums.get(id); if (!h) return;
    const t = this.ctx.currentTime;
    h.g.gain.cancelScheduledValues(t); h.g.gain.setTargetAtTime(0.0001, t, 0.04);
    h.o.stop(t + 0.3); h.o2.stop(t + 0.3);
    this.hums.delete(id);
  }
  slash() {
    this.noise(0.35, { type: 'highpass', f0: 2500, f1: 9000, gain: 0.35, attack: 0.002 });
    this.tone(2400, 600, 0.3, { type: 'triangle', gain: 0.12 });
    this.noise(0.9, { type: 'bandpass', f0: 1800, f1: 300, q: 2, gain: 0.2, delay: 0.05 });
    this.tone(220, 55, 0.6, { type: 'sine', gain: 0.35, delay: 0.03 });
  }
  boom(size = 1) {
    this.noise(0.9 + size * 0.8, { type: 'lowpass', f0: 1600 * size, f1: 60, gain: 0.7 * Math.min(1.3, size), attack: 0.004 });
    this.tone(90, 30, 0.8 + size * 0.5, { type: 'sine', gain: 0.6 * Math.min(1.2, size) });
    this.noise(0.25, { type: 'highpass', f0: 3000, f1: 1200, gain: 0.15 });
  }
  crumble(k = 1) {
    if (!this.rate('crumble', 70)) return;
    const n = 2 + Math.floor(k * 4);
    for (let i = 0; i < n; i++) this.noise(0.08 + Math.random() * 0.12, { type: 'bandpass', f0: 300 + Math.random() * 900, f1: 120, q: 1.5, gain: 0.18 * k, delay: i * (0.02 + Math.random() * 0.04) });
    this.tone(120 + Math.random() * 40, 50, 0.25, { gain: 0.12 * k });
  }
  whoosh(dur = 1.2, gain = 0.4) {
    this.noise(dur, { type: 'bandpass', f0: 300, f1: 2400, q: 0.9, gain, attack: dur * 0.25 });
    this.noise(dur * 1.2, { type: 'lowpass', f0: 800, f1: 150, gain: gain * 0.6, attack: 0.05 });
  }
  freeze() {
    if (!this.rate('freeze', 60)) return;
    this.noise(0.4, { type: 'highpass', f0: 4000, f1: 7000, gain: 0.12 });
    for (let i = 0; i < 3; i++) this.tone(2000 + Math.random() * 3000, 1800, 0.25, { type: 'triangle', gain: 0.05, delay: i * 0.04 });
    this.tone(160, 60, 0.3, { gain: 0.2 });
  }
  shatter() {
    if (!this.rate('shatter', 80)) return;
    for (let i = 0; i < 5; i++) this.tone(2500 + Math.random() * 3500, 1500, 0.2, { type: 'triangle', gain: 0.05, delay: i * 0.025 });
    this.noise(0.3, { type: 'highpass', f0: 5000, f1: 3000, gain: 0.1 });
  }
  bloom(i = 0) {
    const notes = [523, 587, 659, 784, 880, 988, 1047, 1175, 1319];
    const f = notes[i % notes.length];
    this.tone(f, f, 0.6, { gain: 0.08, attack: 0.02 });
    this.tone(f * 2, f * 2, 0.4, { gain: 0.03, attack: 0.02 });
    this.noise(0.4, { type: 'bandpass', f0: 600, f1: 300, q: 1, gain: 0.08 });
  }
  drone(dur = 3) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(55, t); o.frequency.exponentialRampToValueAtTime(140, t + dur);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 8;
    f.frequency.setValueAtTime(150, t); f.frequency.exponentialRampToValueAtTime(1400, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.4); g.gain.setValueAtTime(0.22, t + dur - 0.1); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.1);
    o.connect(f); f.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.2);
    this.noise(dur, { type: 'bandpass', f0: 200, f1: 900, q: 3, gain: 0.12, attack: 0.5 });
  }
  rumble(dur = 5) {
    this.noise(dur, { type: 'lowpass', f0: 400, f1: 200, gain: 0.45, attack: 0.4 });
    this.noise(dur, { type: 'bandpass', f0: 700, f1: 1500, q: 1.5, gain: 0.18, attack: 0.6 });
  }
  rise(dur = 0.6) { this.tone(200, 900, dur, { type: 'triangle', gain: 0.12, attack: 0.05 }); this.noise(dur, { type: 'bandpass', f0: 400, f1: 3000, q: 2, gain: 0.12, attack: 0.1 }); }
  fizzle() { this.noise(0.25, { type: 'highpass', f0: 3000, f1: 1500, gain: 0.08 }); this.tone(600, 300, 0.2, { gain: 0.05 }); }
  meteor(dur = 0.8) { this.noise(dur, { type: 'bandpass', f0: 500, f1: 3500, q: 1.2, gain: 0.3, attack: dur * 0.8 }); }
}

import type { World } from '../sim/world';
import type { Fx } from '../sim/types';

/** camera centre in world px, zoom = screen px per world px, view size in screen px */
export interface Listener { x: number; y: number; zoom: number; viewW: number; viewH: number }

const MAX_VOICES = 24;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/**
 * Synthesised sound for the observer. Everything is generated with WebAudio nodes; there are no assets.
 * The engine only ever reads the world and the presentation cues; it never writes to the simulation.
 */
export class AudioEngine {
  enabled = false;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private volume = 0.7;
  private muted = false;
  private voices = 0;
  private shotWindow = 0; private shotCount = 0;
  private activity = 0;            // smoothed count of fighting cues anywhere on the map
  private nearFight = 0;           // smoothed fighting near the listener (silences birds)
  private lastT = 0;
  private nextBird = 0;
  // beds
  private windG: GainNode | null = null; private windF: BiquadFilterNode | null = null;
  private rumbleG: GainNode | null = null;
  private engG: GainNode | null = null; private engO: OscillatorNode | null = null; private engO2: OscillatorNode | null = null; private engF: BiquadFilterNode | null = null; private engP: StereoPannerNode | null = null;
  private trnG: GainNode | null = null; private trnLfo: OscillatorNode | null = null; private trnP: StereoPannerNode | null = null;

  resume(): void {
    try {
      if (!this.ctx) {
        const AC: typeof AudioContext | undefined = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.build();
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      this.enabled = true;
    } catch { this.enabled = false; }
  }
  setVolume(v: number): void { this.volume = clamp(v, 0, 1); this.applyMaster(); }
  setMuted(m: boolean): void { this.muted = m; this.applyMaster(); }
  private applyMaster() {
    if (!this.ctx || !this.master) return;
    try { this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume * 0.9, this.ctx.currentTime, 0.05); } catch { /* ignore */ }
  }

  private build() {
    const ctx = this.ctx!;
    this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : this.volume * 0.9;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.2;
    this.master.connect(comp); comp.connect(ctx.destination);
    // shared noise
    const len = ctx.sampleRate * 2; this.noise = ctx.createBuffer(1, len, ctx.sampleRate); const d = this.noise.getChannelData(0);
    let s = 12345; for (let i = 0; i < len; i++) { s = (Math.imul(s, 1103515245) + 12345) | 0; d[i] = ((s >>> 8) & 0xffff) / 32768 - 1; }
    const loop = () => { const n = ctx.createBufferSource(); n.buffer = this.noise; n.loop = true; n.start(); return n; };
    // wind
    const wn = loop(); this.windF = ctx.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 420; this.windF.Q.value = 0.5;
    this.windG = ctx.createGain(); this.windG.gain.value = 0; wn.connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.master);
    const wl = ctx.createOscillator(); wl.frequency.value = 0.07; const wlg = ctx.createGain(); wlg.gain.value = 160; wl.connect(wlg); wlg.connect(this.windF.frequency); wl.start();
    // regional rumble
    const rn = loop(); rn.playbackRate.value = 0.5; const rf = ctx.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 110; rf.Q.value = 0.8;
    this.rumbleG = ctx.createGain(); this.rumbleG.gain.value = 0; rn.connect(rf); rf.connect(this.rumbleG); this.rumbleG.connect(this.master);
    const rl = ctx.createOscillator(); rl.frequency.value = 0.31; const rlg = ctx.createGain(); rlg.gain.value = 35; rl.connect(rlg); rlg.connect(rf.frequency); rl.start();
    // road engine
    this.engO = ctx.createOscillator(); this.engO.type = 'sawtooth'; this.engO.frequency.value = 58;
    this.engO2 = ctx.createOscillator(); this.engO2.type = 'square'; this.engO2.frequency.value = 29.5;
    this.engF = ctx.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.frequency.value = 260;
    this.engG = ctx.createGain(); this.engG.gain.value = 0; this.engP = ctx.createStereoPanner();
    const e2g = ctx.createGain(); e2g.gain.value = 0.5; this.engO.connect(this.engF); this.engO2.connect(e2g); e2g.connect(this.engF);
    this.engF.connect(this.engG); this.engG.connect(this.engP); this.engP.connect(this.master); this.engO.start(); this.engO2.start();
    // train: pulsed noise chuff over a low drone
    const tn = loop(); const tf = ctx.createBiquadFilter(); tf.type = 'bandpass'; tf.frequency.value = 300; tf.Q.value = 0.7;
    const pulse = ctx.createGain(); pulse.gain.value = 0.5; this.trnLfo = ctx.createOscillator(); this.trnLfo.type = 'sawtooth'; this.trnLfo.frequency.value = 3;
    const lg = ctx.createGain(); lg.gain.value = 0.5; this.trnLfo.connect(lg); lg.connect(pulse.gain); this.trnLfo.start();
    const td = ctx.createOscillator(); td.type = 'sawtooth'; td.frequency.value = 41; const tdf = ctx.createBiquadFilter(); tdf.type = 'lowpass'; tdf.frequency.value = 130; const tdg = ctx.createGain(); tdg.gain.value = 0.45; td.connect(tdf); tdf.connect(tdg); td.start();
    this.trnG = ctx.createGain(); this.trnG.gain.value = 0; this.trnP = ctx.createStereoPanner();
    tn.connect(tf); tf.connect(pulse); pulse.connect(this.trnG); tdg.connect(this.trnG); this.trnG.connect(this.trnP); this.trnP.connect(this.master);
  }

  /** gain (0..1) and pan for a world position */
  private spatial(l: Listener, x: number, y: number): { g: number; pan: number } {
    const half = Math.max(40, l.viewW / Math.max(0.05, l.zoom) / 2);
    const dx = x - l.x, d = Math.hypot(dx, y - l.y);
    const k = d <= half ? 1 : clamp(1 - (d - half) / (half * 2.5), 0, 1);
    return { g: k * k, pan: clamp(dx / (half * 1.6), -1, 1) };
  }
  /** how much detail the zoom level lets through */
  private detail(zoom: number): number { return zoom >= 2.5 ? 1 : zoom >= 0.7 ? 0.22 + 0.78 * ((zoom - 0.7) / 1.8) : clamp(zoom / 0.7, 0, 1) * 0.22; }

  private out(g: number, pan: number, dur: number): GainNode | null {
    const ctx = this.ctx, master = this.master; if (!ctx || !master || this.voices >= MAX_VOICES || g < 0.004) return null;
    const gn = ctx.createGain(); gn.gain.value = g; const p = ctx.createStereoPanner(); p.pan.value = pan; gn.connect(p); p.connect(master);
    this.voices++;
    setTimeout(() => { this.voices--; try { gn.disconnect(); p.disconnect(); } catch { /* ignore */ } }, dur * 1000 + 80);
    return gn;
  }
  private burst(dest: AudioNode, t: number, dur: number, type: BiquadFilterType, f0: number, f1: number, peak: number, q = 0.8, rate = 1) {
    const ctx = this.ctx!; const n = ctx.createBufferSource(); n.buffer = this.noise; n.playbackRate.value = rate;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(f); f.connect(g); g.connect(dest); n.start(t, Math.random() * 1.5, dur + 0.05);
    n.onended = () => { try { n.disconnect(); f.disconnect(); g.disconnect(); } catch { /* ignore */ } };
  }
  private tone(dest: AudioNode, t: number, dur: number, type: OscillatorType, f0: number, f1: number, peak: number, attack = 0.004): OscillatorNode {
    const ctx = this.ctx!; const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.03);
    o.onended = () => { try { o.disconnect(); g.disconnect(); } catch { /* ignore */ } };
    return o;
  }

  private play(l: Listener, fx: Fx) {
    const ctx = this.ctx!; const t = ctx.currentTime; const sp = this.spatial(l, fx.x, fx.y); const det = this.detail(l.zoom);
    switch (fx.type) {
      case 'shot': {
        const now = performance.now(); if (now - this.shotWindow > 100) { this.shotWindow = now; this.shotCount = 0; }
        if (++this.shotCount > 14) return;
        const o = this.out(sp.g * det * 0.5, sp.pan, 0.2); if (!o) return;
        const j = 0.85 + Math.random() * 0.3;
        if (fx.heavy) { this.burst(o, t, 0.13, 'bandpass', 1500 * j, 500, 0.9, 0.7); this.tone(o, t, 0.08, 'triangle', 150, 60, 0.5); }
        else { this.burst(o, t, 0.085, 'bandpass', 2600 * j, 900, 0.9, 0.9); this.tone(o, t, 0.05, 'triangle', 220, 90, 0.3); }
        break;
      }
      case 'launch': {
        const o = this.out(sp.g * (0.35 + 0.65 * det) * 0.8, sp.pan, 0.5); if (!o) return;
        this.tone(o, t, 0.3, 'sine', 170, 48, 0.9); this.burst(o, t, 0.16, 'lowpass', 1400, 300, 0.5);
        break;
      }
      case 'impact': {
        const o = this.out(sp.g * (0.4 + 0.6 * det), sp.pan, 1.5); if (!o) return;
        this.burst(o, t, 0.55, 'lowpass', 3200, 140, 1.0, 0.6); this.tone(o, t, 0.5, 'sine', 95, 32, 1.0);
        this.burst(o, t + 0.12, 1.1, 'lowpass', 500, 70, 0.28, 0.5, 0.6);
        break;
      }
      case 'bell': {
        const o = this.out(sp.g * det * 0.3, sp.pan, 0.6); if (!o) return;
        this.tone(o, t, 0.5, 'sine', 1700, 1700, 0.7, 0.002); this.tone(o, t, 0.32, 'sine', 2540, 2540, 0.3, 0.002);
        this.tone(o, t + 0.26, 0.4, 'sine', 1430, 1430, 0.45, 0.002);
        break;
      }
      case 'whistle': {
        const o = this.out(sp.g * (0.3 + 0.7 * det) * 0.32, sp.pan, 1.1); if (!o) return;
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 1.2; f.connect(o);
        const a = this.tone(f, t, 0.9, 'square', 740, 700, 0.5, 0.06), b = this.tone(f, t, 0.9, 'triangle', 988, 940, 0.6, 0.06);
        const v = ctx.createOscillator(); v.frequency.value = 6.5; const vg = ctx.createGain(); vg.gain.value = 9; v.connect(vg); vg.connect(a.frequency); vg.connect(b.frequency); v.start(t); v.stop(t + 1);
        v.onended = () => { try { v.disconnect(); vg.disconnect(); f.disconnect(); } catch { /* ignore */ } };
        this.burst(o, t, 0.9, 'highpass', 3000, 2500, 0.12);
        break;
      }
      case 'clank': {
        const o = this.out(sp.g * det * 0.35, sp.pan, 0.25); if (!o) return;
        const j = 0.9 + Math.random() * 0.25;
        this.tone(o, t, 0.12, 'square', 1250 * j, 1180 * j, 0.35, 0.001); this.tone(o, t, 0.18, 'sine', 2130 * j, 2100 * j, 0.3, 0.001); this.burst(o, t, 0.03, 'highpass', 4000, 3000, 0.4);
        break;
      }
      case 'horn': {
        const o = this.out(sp.g * det * 0.25, sp.pan, 0.4); if (!o) return;
        this.tone(o, t, 0.3, 'square', 330, 330, 0.4, 0.01); this.tone(o, t, 0.3, 'square', 415, 415, 0.3, 0.01);
        break;
      }
      default: break; // 'engine', 'dust': beds or visual only
    }
  }

  private chirp(l: Listener) {
    const ctx = this.ctx!; const o = this.out(0.05 * clamp((l.zoom - 1.2) / 1.5, 0, 1), Math.random() * 1.6 - 0.8, 0.6); if (!o) return;
    let t = ctx.currentTime; const base = 2400 + Math.random() * 1800; const n = 2 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) { const up = Math.random() < 0.5; this.tone(o, t, 0.07, 'sine', base * (up ? 0.85 : 1.15), base * (up ? 1.2 : 0.8), 0.8, 0.01); t += 0.09 + Math.random() * 0.05; }
  }

  update(l: Listener, w: World, fx: Fx[], paused: boolean, speed: number): void {
    const ctx = this.ctx; if (!ctx || !this.enabled || !this.master) return;
    try {
      const t = ctx.currentTime; const dt = clamp(t - this.lastT, 0, 0.25); this.lastT = t;
      void speed;
      const set = (g: GainNode | null, v: number, tc = 0.25) => { if (g) g.gain.setTargetAtTime(v, t, tc); };
      this.activity *= Math.exp(-dt / 5); this.nearFight *= Math.exp(-dt / 6);
      if (paused) { set(this.windG, 0.01); set(this.rumbleG, 0); set(this.engG, 0, 0.1); set(this.trnG, 0, 0.1); return; }
      for (const f of fx) {
        if (f.type === 'shot') { this.activity += f.heavy ? 0.5 : 0.3; if (this.spatial(l, f.x, f.y).g > 0.2) this.nearFight += 0.4; }
        else if (f.type === 'impact' || f.type === 'launch') { this.activity += 3; if (this.spatial(l, f.x, f.y).g > 0.1) this.nearFight += 2; }
        this.play(l, f);
      }
      const det = this.detail(l.zoom);
      // wind: a touch stronger from high up
      set(this.windG, 0.035 + 0.03 * (1 - det), 0.6);
      // distant front-line murmur, strongest when pulled back
      set(this.rumbleG, clamp(this.activity / 40, 0, 1) * (0.1 + 0.5 * (1 - det)), 0.5);
      // birds
      if (l.zoom >= 1.5 && this.nearFight < 0.3 && t >= this.nextBird) { this.nextBird = t + 2.5 + Math.random() * 7; this.chirp(l); }
      else if (t >= this.nextBird && this.nextBird < t - 1) this.nextBird = t + 2;
      // nearest road engine
      const zf = clamp((l.zoom - 0.8) / 1.2, 0, 1);
      let bg = 0, bpan = 0, bsp = 0, idle = false;
      for (const v of w.vehicles) {
        const moving = v.speed > 1, work = v.state === 'loading' || v.state === 'unloading'; if (!moving && !work) continue;
        const s = this.spatial(l, v.x, v.y); const g = s.g * (moving ? 1 : 0.55); if (g > bg) { bg = g; bpan = s.pan; bsp = v.speed; idle = !moving; }
      }
      set(this.engG, bg * zf * 0.11, 0.2);
      if (this.engO && this.engO2 && this.engF && this.engP) {
        const f = idle ? 44 : 52 + bsp * 1.3; this.engO.frequency.setTargetAtTime(f, t, 0.2); this.engO2.frequency.setTargetAtTime(f / 2 + 0.7, t, 0.2);
        this.engF.frequency.setTargetAtTime(idle ? 180 : 240 + bsp * 6, t, 0.2); this.engP.pan.setTargetAtTime(bpan, t, 0.15);
      }
      // nearest train
      let tg = 0, tpan = 0, tsp = 0;
      for (const tr of w.trains) { if (tr.speed <= 2) continue; const s = this.spatial(l, tr.x, tr.y); if (s.g > tg) { tg = s.g; tpan = s.pan; tsp = tr.speed; } }
      set(this.trnG, tg * (0.25 + 0.75 * zf) * 0.16, 0.25);
      if (this.trnLfo && this.trnP) { this.trnLfo.frequency.setTargetAtTime(1.5 + tsp * 0.12, t, 0.3); this.trnP.pan.setTargetAtTime(tpan, t, 0.15); }
    } catch { /* audio must never break the game */ }
  }
}

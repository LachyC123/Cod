import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Sprite, Text, Texture, TextureSource } from 'pixi.js';
import { paintTerrain } from './painter';
import { FACTION_COLOR, Sprites, type Pose } from './sprites';
import { CARGO, TILE, stockWeight, type Fx, type Ref, type Site, type Soldier, type Vehicle } from '../sim/types';
import { R, type World } from '../sim/world';
import { pointAt } from '../sim/vehicles';

const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
interface Particle { kind: number; x: number; y: number; x2: number; y2: number; vx: number; vy: number; age: number; life: number; c: number; s: number }
export interface Overlays { territory: boolean; supply: boolean; traffic: boolean; medical: boolean; signals: boolean }

export class Renderer {
  app = new Application(); sprites = new Sprites(); world!: World;
  cam = { x: 0, y: 0, zoom: 1.6 };
  selected: Ref | null = null; follow: Ref | null = null; overlays: Overlays = { territory: true, supply: false, traffic: false, medical: false, signals: false };
  terrainCanvas!: HTMLCanvasElement; freshFx: Fx[] = [];
  private root = new Container(); private terrain = new Container(); private decals = new Graphics(); private terr = new Sprite(); private groundG = new Graphics();
  private siteLayer = new Container(); private unitLayer = new Container(); private vehLayer = new Container(); private fxG = new Graphics();
  private symG = new Graphics(); private labels = new Container(); private skyG = new Graphics(); private lightG = new Graphics();
  private poles: { x: number; y: number }[][] = [];
  private terrCv = document.createElement('canvas'); private terrCtx!: CanvasRenderingContext2D; private terrTick = -1;
  private sold = new Map<number, Sprite>(); private veh = new Map<number, Sprite>(); private trainS: Sprite[][] = [];
  private pool: Sprite[] = []; private poolN = 0; private txt: Text[] = []; private txtN = 0;
  private parts: Particle[] = []; private craters: { x: number; y: number }[] = []; private craterDirty = true;
  private fxSeen = 0; private time = 0; private front: number[] = []; private frontTick = -1; private smokeT = 0;

  async init(parent: HTMLElement) {
    TextureSource.defaultOptions.scaleMode = 'nearest';
    await this.app.init({ resizeTo: parent, background: 0x232a26, antialias: false, resolution: Math.min(2, window.devicePixelRatio || 1), autoDensity: true, preference: 'webgl' });
    parent.appendChild(this.app.canvas); this.app.canvas.style.imageRendering = 'pixelated';
    this.root.addChild(this.terrain, this.decals, this.terr, this.groundG, this.siteLayer, this.unitLayer, this.vehLayer, this.fxG);
    this.app.stage.addChild(this.root, this.skyG, this.lightG, this.symG, this.labels);
    this.app.ticker.stop();
  }
  get viewW() { return this.app.renderer.width / this.app.renderer.resolution; }
  get viewH() { return this.app.renderer.height / this.app.renderer.resolution; }

  setWorld(w: World) {
    this.world = w; const m = w.map;
    this.terrain.removeChildren().forEach((c) => c.destroy({ texture: true, textureSource: true }));
    this.terrainCanvas = paintTerrain(m);
    const CH = 1024;
    for (let y = 0; y < m.H * TILE; y += CH) for (let x = 0; x < m.W * TILE; x += CH) {
      const cv = document.createElement('canvas'); cv.width = Math.min(CH, m.W * TILE - x); cv.height = Math.min(CH, m.H * TILE - y);
      cv.getContext('2d')!.drawImage(this.terrainCanvas, -x, -y); const s = new Sprite(Texture.from(cv)); s.x = x; s.y = y; this.terrain.addChild(s);
    }
    this.terrCv.width = w.CW; this.terrCv.height = w.CH; this.terrCtx = this.terrCv.getContext('2d')!;
    const tt = Texture.from(this.terrCv); tt.source.scaleMode = 'linear'; this.terr.texture = tt; this.terr.scale.set(32); this.terrTick = -1;
    for (const s of this.sold.values()) s.destroy(); this.sold.clear(); for (const s of this.veh.values()) s.destroy(); this.veh.clear();
    for (const a of this.trainS) for (const s of a) s.destroy(); this.trainS = [];
    this.parts = []; this.craters = []; this.craterDirty = true; this.fxSeen = 0; this.selected = null; this.follow = null; this.frontTick = -1;
    this.cam.x = m.start.x; this.cam.y = m.start.y; this.cam.zoom = m.start.zoom;
    this.poles = w.lines.map((l) => { const out: { x: number; y: number }[] = []; for (let i = 0; i < l.pts.length - 1; i++) { const a = l.pts[i], b = l.pts[i + 1]; const d = Math.hypot(b.x - a.x, b.y - a.y); for (let s = 0; s < d; s += 44) out.push({ x: a.x + ((b.x - a.x) * s) / d, y: a.y + ((b.y - a.y) * s) / d }); } return out; });
  }

  // ---------------------------------------------------------------- camera
  s2w(sx: number, sy: number) { return { x: this.cam.x + (sx - this.viewW / 2) / this.cam.zoom, y: this.cam.y + (sy - this.viewH / 2) / this.cam.zoom }; }
  w2s(x: number, y: number) { return { x: (x - this.cam.x) * this.cam.zoom + this.viewW / 2, y: (y - this.cam.y) * this.cam.zoom + this.viewH / 2 }; }
  zoomAt(sx: number, sy: number, factor: number) {
    const before = this.s2w(sx, sy); const minZ = Math.max(this.viewW / (this.world.map.W * TILE), 0.28);
    this.cam.zoom = Math.max(minZ, Math.min(8, this.cam.zoom * factor)); const after = this.s2w(sx, sy);
    this.cam.x += before.x - after.x; this.cam.y += before.y - after.y; this.clamp();
  }
  clamp() { const m = this.world.map; this.cam.x = Math.max(0, Math.min(m.W * TILE, this.cam.x)); this.cam.y = Math.max(0, Math.min(m.H * TILE, this.cam.y)); }
  jumpTo(x: number, y: number, zoom?: number) { this.cam.x = x; this.cam.y = y; if (zoom) this.cam.zoom = zoom; this.clamp(); }
  refPos(r: Ref) { return this.world.pos(r); }

  /** What is under the cursor? Vehicles first, then people, installations, crossings, places. */
  pick(sx: number, sy: number): Ref | null {
    const w = this.world, p = this.s2w(sx, sy), z = this.cam.zoom; const rad = (px: number) => Math.max(px, (px * 1.6) / z);
    let best: Ref | null = null, bd = 1e9; const consider = (r: Ref, x: number, y: number, reach: number, bias = 0) => { const d = Math.hypot(x - p.x, y - p.y); if (d < reach && d + bias < bd) { bd = d + bias; best = r; } };
    for (const tr of w.trains) if (tr.state !== 'offmap') { const dir = w.map.rails[tr.faction].dir; const n = tr.wagons.length; const x0 = Math.min(tr.x, tr.x - dir * n * 31), x1 = Math.max(tr.x, tr.x - dir * n * 31); if (p.x > x0 - 4 && p.x < x1 + 4 && Math.abs(p.y - tr.y) < rad(8)) { best = R('train', tr.id); bd = 0; } }
    for (const v of w.vehicles) consider(R('vehicle', v.id), v.x, v.y, rad(11), -4);
    if (z >= 0.9) for (const s of w.soldiers) if (s.where === 'field' && (s.status !== 'dead' || w.t - s.woundT < 160)) consider(R('soldier', s.id), s.x, s.y, rad(6));
    if (z >= 0.9) for (const s of w.sites) { let i = 0; for (const id of [...s.waiting, ...s.intake]) { consider(R('soldier', id), s.x + 10 + (i % 6) * 6, s.y + 12 + Math.floor(i / 6) * 6, rad(4), 1); i++; } i = 0; for (const id of s.pool) { consider(R('soldier', id), s.x - 8 - (i % 6) * 5, s.y + 16 + Math.floor(i / 6) * 6, rad(4), 1); i++; } }
    for (const s of w.sites) if (s.kind !== 'source') { consider(R('site', s.id), s.x, s.y, rad(12), 2); if (s.kind === 'mortar') consider(R('site', s.id), s.cx, s.cy, rad(9), 2); }
    for (const l of w.lines) { if (l.cut && (z >= 1 || this.overlays.signals)) consider(R('line', l.id), l.cut.x, l.cut.y, rad(9), 1); if (this.overlays.signals) for (const q of l.pts.slice(1, 2)) consider(R('line', l.id), q.x, q.y, 14 / z, 3); }
    for (const c of w.crossings) { const cp = w.pos(R('crossing', c.id)); consider(R('crossing', c.id), cp.x, cp.y, rad(c.kind === 'bridge' ? 18 : 12), 6); }
    if (z < 1.1) for (const q of w.squads) if (q.kind === 'rifle' && w.fitMembers(q).length) consider(R('squad', q.id), q.cx, q.cy, 16 / z, -2);
    if (!best) for (const L of w.map.landmarks) consider(R('place', L.id), L.x, L.y, L.r * 0.9, 0);
    return best;
  }

  // ---------------------------------------------------------------- frame
  private spr(tex: Texture, x: number, y: number, layer: Container, alpha = 1, rot = 0, sx = 1): Sprite {
    let s = this.pool[this.poolN]; if (!s) { s = new Sprite(); s.anchor.set(0.5); this.pool.push(s); }
    this.poolN++; if (s.parent !== layer) layer.addChild(s);
    s.texture = tex; s.x = x; s.y = y; s.alpha = alpha; s.rotation = rot; s.scale.set(sx, 1); s.visible = true; s.tint = 0xffffff; return s;
  }
  private label(str: string, sx: number, sy: number, size: number, color: number, alpha: number, italic = false, anchor = 0.5) {
    let t = this.txt[this.txtN]; if (!t) { t = new Text({ text: '', style: { fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 12, fill: 0xffffff, stroke: { color: 0x14181a, width: 3, join: 'round' } } }); this.txt.push(t); this.labels.addChild(t); }
    this.txtN++; if (t.text !== str) t.text = str; t.style.fontSize = size; t.style.fill = color; t.style.fontStyle = italic ? 'italic' : 'normal'; t.anchor.set(anchor, 0.5); t.x = Math.round(sx); t.y = Math.round(sy); t.alpha = alpha; t.visible = true;
  }

  frame(alpha: number, dt: number, paused: boolean) {
    const w = this.world, z = this.cam.zoom; this.time += dt;
    if (this.follow) { const p = this.ipos(this.follow, alpha); const k = 1 - Math.pow(0.002, dt); this.cam.x = lerp(this.cam.x, p.x, k); this.cam.y = lerp(this.cam.y, p.y, k); this.clamp(); }
    this.root.scale.set(z); this.root.x = Math.round(this.viewW / 2 - this.cam.x * z); this.root.y = Math.round(this.viewH / 2 - this.cam.y * z);
    const fig = ss(0.85, 1.25, z), sym = 1 - ss(0.8, 1.3, z);
    this.poolN = 0; this.txtN = 0;
    this.territory(z); this.ingestFx(); this.groundG.clear(); this.fxG.clear(); this.symG.clear();
    this.unitLayer.alpha = fig; this.siteLayer.alpha = ss(0.7, 1.1, z);
    this.drawWire(w, z); this.drawSites(w, fig); this.drawSoldiers(w, alpha, fig); this.drawVehicles(w, alpha, z); this.drawTrains(w, alpha);
    this.drawFx(w, dt, paused, alpha); this.drawSky(w, z, alpha); this.drawSelection(w, alpha, z); this.drawSymbols(w, z, sym, alpha); this.drawOverlays(w, z); this.drawLabels(w, z, sym);
    for (let i = this.poolN; i < this.pool.length; i++) this.pool[i].visible = false;
    for (let i = this.txtN; i < this.txt.length; i++) this.txt[i].visible = false;
    this.app.renderer.render(this.app.stage);
  }
  private ipos(r: Ref, a: number): { x: number; y: number } { const w = this.world; if (r.k === 'vehicle') { const v = w.vehicles[r.id]; return { x: lerp(v.px, v.x, a), y: lerp(v.py, v.y, a) }; } if (r.k === 'train') { const t = w.trains[r.id]; const dir = w.map.rails[t.faction].dir; return { x: lerp(t.px, t.x, a) - dir * 50, y: t.y }; } if (r.k === 'soldier') { const s = w.soldiers[r.id]; if (s.where === 'field') return { x: lerp(s.px, s.x, a), y: lerp(s.py, s.y, a) }; if (s.where === 'vehicle') return this.ipos(R('vehicle', s.whereId), a); } return w.pos(r); }

  private territory(z: number) {
    const w = this.world; const a = this.overlays.territory ? lerp(0.4, 0.13, ss(0.7, 1.4, z)) * (1 - ss(2.0, 3.0, z)) : 0; this.terr.alpha = a; this.terr.visible = a > 0.01;
    if (!this.terr.visible || this.terrTick === Math.floor(w.tick / 10)) return; this.terrTick = Math.floor(w.tick / 10);
    const img = this.terrCtx.createImageData(w.CW, w.CH); const d = img.data;
    for (let i = 0; i < w.CW * w.CH; i++) { const c = w.ctl[i]; const m = Math.min(1, Math.abs(c)); const con = w.contest[i]; const o = i * 4;
      if (w.ctlWater[i]) { d[o + 3] = 0; continue; }
      if (c >= 0) { d[o] = 58; d[o + 1] = 104; d[o + 2] = 178; } else { d[o] = 196; d[o + 1] = 92; d[o + 2] = 44; }
      if (con > 0.25) { d[o] = 232; d[o + 1] = 205; d[o + 2] = 120; d[o + 3] = 150 + con * 80; } else d[o + 3] = m < 0.25 ? 40 : 60 + m * 150; }
    this.terrCtx.putImageData(img, 0, 0); this.terr.texture.source.update();
  }

  private ingestFx() {
    const w = this.world; this.freshFx = [];
    for (const f of w.fx) { const n = (f as any).n as number; if (n <= this.fxSeen) continue; this.freshFx.push(f);
      if (f.type === 'shot') { this.parts.push({ kind: 0, x: f.x, y: f.y, x2: f.x2!, y2: f.y2!, vx: 0, vy: 0, age: 0, life: 0.11, c: 0xfff2b0, s: 1 }); this.parts.push({ kind: 1, x: f.x, y: f.y, x2: 0, y2: 0, vx: 0, vy: 0, age: 0, life: 0.07, c: 0xffe27a, s: f.heavy ? 3 : 2 }); if (!f.hit) this.parts.push({ kind: 2, x: f.x2!, y: f.y2!, x2: 0, y2: 0, vx: 0, vy: -3, age: 0, life: 0.35, c: 0xd9ceb0, s: 1 }); }
      else if (f.type === 'launch') { this.parts.push({ kind: 1, x: f.x, y: f.y - 3, x2: 0, y2: 0, vx: 0, vy: 0, age: 0, life: 0.12, c: 0xffd27a, s: 4 }); for (let i = 0; i < 5; i++) this.parts.push({ kind: 3, x: f.x + (i - 2) * 2, y: f.y - 2, x2: 0, y2: 0, vx: (i - 2) * 2.5, vy: -5 - (i % 2) * 3, age: 0, life: 1.4, c: 0xcfcabb, s: 2 }); }
      else if (f.type === 'impact') { this.craters.push({ x: f.x, y: f.y }); if (this.craters.length > 140) this.craters.shift(); this.craterDirty = true;
        this.parts.push({ kind: 4, x: f.x, y: f.y, x2: 0, y2: 0, vx: 0, vy: 0, age: 0, life: 0.45, c: 0xffe9a0, s: 1 });
        for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283 + (n % 7); this.parts.push({ kind: 3, x: f.x, y: f.y, x2: 0, y2: 0, vx: Math.cos(a) * (6 + (i % 3) * 5), vy: Math.sin(a) * (6 + (i % 3) * 5) - 4, age: 0, life: 1.2 + (i % 4) * 0.35, c: i % 3 === 0 ? 0x4a443a : 0x857c6c, s: 2 + (i % 2) }); } }
      else if (f.type === 'clank') this.parts.push({ kind: 2, x: f.x + ((n * 7) % 9) - 4, y: f.y - 2, x2: 0, y2: 0, vx: 0, vy: -4, age: 0, life: 0.3, c: 0xffe27a, s: 1 });
      this.fxSeen = n; }
    if (this.craterDirty) { this.craterDirty = false; this.decals.clear(); for (const c of this.craters) { this.decals.circle(c.x, c.y, 4).fill({ color: 0x3f382d, alpha: 0.55 }); this.decals.circle(c.x, c.y, 2).fill({ color: 0x26221c, alpha: 0.6 }); } }
  }

  private pose(s: Soldier): { pose: Pose; frame: number } {
    if (s.status === 'dead') return { pose: 'dead', frame: 0 }; if (s.status === 'serious') return { pose: 'down', frame: 0 };
    const step = Math.floor(this.time * 7 + s.id) & 1;
    if (s.status === 'light') return { pose: s.act === 'down' ? 'down' : 'hurt', frame: 0 };
    switch (s.act) {
      case 'cover': return { pose: 'cover', frame: 0 }; case 'aim': case 'fire': return { pose: 'aim', frame: 0 };
      case 'run': case 'move': case 'carry': case 'runner': case 'withdraw': return { pose: 'run', frame: step };
      case 'rest': case 'wait': return { pose: 'rest', frame: 0 }; case 'crew': case 'aid': return { pose: 'crew', frame: 0 };
      default: return { pose: 'stand', frame: 0 };
    }
  }
  private drawSoldiers(w: World, a: number, fig: number) {
    if (fig < 0.02) { for (const s of this.sold.values()) s.visible = false; return; }
    const vw = this.viewW / this.cam.zoom / 2 + 20, vh = this.viewH / this.cam.zoom / 2 + 20;
    for (const s of w.soldiers) {
      let sp = this.sold.get(s.id);
      const show = s.where === 'field' && Math.abs(s.x - this.cam.x) < vw && Math.abs(s.y - this.cam.y) < vh && !(s.status === 'serious' && s.act === 'carried');
      if (!show) { if (sp) sp.visible = false; continue; }
      if (!sp) { sp = new Sprite(); sp.anchor.set(0.5, 0.62); this.unitLayer.addChild(sp); this.sold.set(s.id, sp); }
      const { pose, frame } = this.pose(s); const dir = Math.round(s.face / (Math.PI / 4)) & 7;
      sp.texture = this.sprites.soldier(s.faction, s.role, pose, dir, frame); sp.visible = true; sp.x = lerp(s.px, s.x, a); sp.y = lerp(s.py, s.y, a); sp.zIndex = sp.y;
      sp.alpha = s.status === 'dead' ? Math.max(0, 1 - (w.t - s.woundT - 120) / 40) : 1;
      if (s.act === 'carried') sp.visible = false;
    }
    // stretcher parties: the casualty rides between the two bearers
    for (const c of w.sites) if (c.kind === 'ccp') for (const tm of c.teams) if (tm.state === 'back' && tm.patient >= 0) { const p = w.soldiers[tm.patient], b = w.soldiers[tm.a]; this.spr(this.sprites.misc('stretcher'), lerp(p.px, p.x, a), lerp(p.py, p.y, a), this.unitLayer, 1, b.face); }
  }

  private drawSites(w: World, fig: number) {
    const t = this.time; const S = this.sprites;
    const puppet = (f: number, role: string, ax: number, ay: number, bx: number, by: number, k: number, carry: boolean) => {
      const ph = (t * 0.32 + k) % 1; const u = ph < 0.5 ? ph * 2 : 2 - ph * 2; const x = lerp(ax, bx, u), y = lerp(ay, by, u); const go = ph < 0.5; const ang = Math.atan2((go ? 1 : -1) * (by - ay), (go ? 1 : -1) * (bx - ax));
      this.spr(S.soldier(f, role, 'run', Math.round(ang / (Math.PI / 4)) & 7, carry && go ? 1 : Math.floor(t * 6 + k * 9) & 1), x, y, this.unitLayer).anchor.set(0.5, 0.62);
    };
    for (const s of w.sites) {
      if (s.kind === 'source') continue;
      if (Math.abs(s.x - this.cam.x) > this.viewW / this.cam.zoom / 2 + 200 || Math.abs(s.y - this.cam.y) > this.viewH / this.cam.zoom / 2 + 200) continue;
      const busy = w.t - s.activity < 1.2;
      if (s.kind === 'railhead') {
        const names = ['crateR', 'crateR', 'drum', 'medbox', 'crate'];
        CARGO.forEach((c, row) => { const n = Math.min(9, Math.ceil((s.inv[c] / s.want[c]) * 9)); for (let i = 0; i < 9; i++) this.spr(S.misc(i < n ? (c === 'mortar' ? 'crateR' : names[row]) : 'pallet'), s.x - 8 + i * 7, s.y - 20 + row * 7, this.siteLayer, i < n ? 1 : 0.6).tint = c === 'mortar' && i < n ? 0xc8d0b0 : 0xffffff; });
        const tr = w.trains.find((x) => x.faction === s.faction)!;
        if (tr.state === 'unloading' && busy) for (let k = 0; k < 4; k++) puppet(s.faction, 'worker', tr.x - w.map.rails[s.faction].dir * (50 + k * 30), tr.y + 9, s.x + 8 + k * 8, s.y - 8 + k * 4, k / 4, true);
        if (w.t - s.noVehicleT < 3 && Math.floor(t * 3) % 2 === 0) this.groundG.rect(s.x + 58, s.y - 22, 4, 4).fill(0xf0b040);
      } else if (s.kind === 'dump') {
        const na = Math.min(6, Math.ceil((s.inv.ammo / Math.max(1, s.want.ammo)) * 6)), ns = Math.min(3, Math.ceil((s.inv.stores / Math.max(1, s.want.stores)) * 3));
        for (let i = 0; i < 6; i++) this.spr(S.misc(i < na ? 'crateR' : 'pallet'), s.x - 7 + (i % 3) * 7, s.y - 4 + Math.floor(i / 3) * 7, this.siteLayer, i < na ? 1 : 0.55);
        for (let i = 0; i < 3; i++) this.spr(S.misc(i < ns ? 'crate' : 'pallet'), s.x - 7 + i * 7, s.y + 10, this.siteLayer, i < ns ? 1 : 0.55);
      } else if (s.kind === 'mortar') {
        const tube = this.spr(S.misc('mortar'), s.cx, s.cy - 2, this.siteLayer); if (w.t - s.lastFireT < 0.25) tube.y += 1;
        const n = Math.min(6, Math.ceil(s.inv.mortar / 5)); for (let i = 0; i < 6; i++) this.spr(S.misc(i < n ? 'crateR' : 'pallet'), s.cx + 12 + (i % 2) * 7, s.cy - 8 + Math.floor(i / 2) * 7, this.siteLayer, i < n ? 1 : 0.5).tint = i < n ? 0xc8d0b0 : 0xffffff;
      } else if (s.kind === 'hospital') {
        if (busy) { const b = s.bays[0]; puppet(s.faction, 'orderly', s.x, s.y + 6, b.x, b.y + 5, 0, false); puppet(s.faction, 'orderly', s.x + 4, s.y + 6, b.x + 4, b.y + 6, 0.5, false); }
        else if (s.wards.length) puppet(s.faction, 'orderly', s.x - 6, s.y + 8, s.x + 14, s.y + 9, (s.id * 0.37) % 1, false);
      }
      if (busy && (s.kind === 'dump' || s.kind === 'mortar' || s.kind === 'railhead')) for (const b of s.bays) if (b.occ >= 0) { const v = w.vehicles[b.occ]; if (v.state === 'loading' || v.state === 'unloading') { const tx = s.kind === 'mortar' ? s.cx + 14 : s.kind === 'railhead' ? b.x : s.x, ty = s.kind === 'railhead' ? b.y - 22 : s.y + 4; puppet(s.faction, 'worker', v.x - Math.cos(v.ang) * 10, v.y - Math.sin(v.ang) * 10, tx, ty, 0, v.state === 'unloading'); puppet(s.faction, 'worker', v.x - Math.cos(v.ang) * 12, v.y - Math.sin(v.ang) * 12 + 3, tx + 4, ty + 3, 0.5, v.state === 'unloading'); } }
      // real people waiting at this site, drawn where they lie or stand
      let i = 0; for (const id of [...s.waiting, ...s.intake]) { const p = w.soldiers[id]; this.spr(S.soldier(p.faction, p.role, p.status === 'light' ? 'rest' : 'down', 0, 0), s.x + 10 + (i % 6) * 6, s.y + 12 + Math.floor(i / 6) * 6, this.unitLayer); i++; }
      i = 0; for (const id of s.pool) { const p = w.soldiers[id]; this.spr(S.soldier(p.faction, p.role === 'rifle' || p.role === 'nco' || p.role === 'lmg' ? 'bearer' : p.role, i % 3 === 0 ? 'rest' : 'stand', 2, 0), s.x - 8 - (i % 6) * 5, s.y + 16 + Math.floor(i / 6) * 6, this.unitLayer); i++; }
    }
    // working parties on the road
    for (const v of w.vehicles) if (v.state === 'working' && v.job) {
      if (v.job.type === 'recover') { const d = w.vehicles[v.job.target]; this.spr(S.soldier(v.faction, 'worker', 'crew', 0, 0), d.x + Math.cos(d.ang) * 9, d.y + Math.sin(d.ang) * 9 + 4, this.unitLayer); puppet(v.faction, 'worker', v.x, v.y + 5, d.x, d.y + 6, 0, true); }
      else if (v.job.type === 'repair') { const p = w.pos(R('crossing', v.job.target)); puppet(v.faction, 'worker', v.x, v.y + 4, p.x, p.y + 2, 0, true); puppet(v.faction, 'worker', v.x, v.y - 2, p.x - 8, p.y - 2, 0.5, true); this.spr(S.soldier(v.faction, 'worker', 'crew', 0, 0), p.x + 5, p.y, this.unitLayer); }
    }
    // level crossing gates, signals
    for (const c of w.crossings) if (c.kind === 'level') { const p = w.pos(R('crossing', c.id)); const closed = c.state === 'closed'; for (const dy of [-22, 22]) { this.groundG.rect(p.x - (closed ? 9 : 1), p.y + dy - 1, closed ? 18 : 2, 2).fill(closed ? 0xd8d2c0 : 0x8a8478); if (closed) { this.groundG.rect(p.x - 5, p.y + dy - 1, 3, 2).fill(0xb83a32); this.groundG.rect(p.x + 2, p.y + dy - 1, 3, 2).fill(0xb83a32); } } if (closed && Math.floor(t * 4) % 2 === 0) this.groundG.rect(p.x + 6, p.y + 18, 2, 2).fill(0xff5040); }
    for (const tr of w.trains) { const line = w.map.rails[tr.faction]; const sx = line.pts[0].x + line.dir * line.signalS; const go = !w.dev.railHold[tr.faction]; this.groundG.rect(sx - 1, line.pts[0].y - 12, 3, 3).fill(go ? 0x58c070 : 0xe04838); }
    void fig;
  }

  private drawVehicles(w: World, a: number, z: number) {
    for (const v of w.vehicles) {
      let sp = this.veh.get(v.id); if (!sp) { sp = new Sprite(); sp.anchor.set(0.5); this.vehLayer.addChild(sp); this.veh.set(v.id, sp); }
      const loaded = stockWeight(v.cargo) > 0.5 || v.passengers.length > 0;
      sp.texture = this.sprites.vehicle(v.kind, v.faction, v.kind === 'lorry' && !loaded ? 'empty' : 'full');
      sp.x = lerp(v.px, v.x, a); sp.y = lerp(v.py, v.y, a); let da = v.ang - v.pang; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; sp.rotation = v.pang + da * a;
      sp.tint = v.state === 'disabled' ? 0x9a9488 : 0xffffff; sp.alpha = ss(0.5, 0.9, z);
      const k = z < 1 ? Math.min(2.2, 1 / z) : 1; sp.scale.set(k);
    }
  }
  private drawTrains(w: World, a: number) {
    for (const tr of w.trains) {
      const arr = (this.trainS[tr.id] ??= []); const dir = w.map.rails[tr.faction].dir; const x = lerp(tr.px, tr.x, a);
      for (let i = 0; i < Math.max(arr.length, tr.wagons.length); i++) {
        let sp = arr[i]; if (!sp) { sp = new Sprite(); sp.anchor.set(0.5); this.vehLayer.addChild(sp); arr[i] = sp; }
        const wg = tr.wagons[i]; if (!wg || tr.state === 'offmap') { sp.visible = false; continue; }
        sp.visible = true; sp.texture = wg.cargo === 'loco' ? this.sprites.loco(tr.faction) : this.sprites.wagon(wg.cargo, wg.load <= 0.01 ? 'empty' : 'full');
        sp.x = x - dir * (19 + (i === 0 ? 0 : 4 + i * 31)); sp.y = tr.y - 1; sp.scale.x = dir;
      }
    }
  }

  private drawFx(w: World, dt: number, paused: boolean, a: number) {
    const g = this.fxG; const step = paused ? 0 : dt;
    // smoke from disabled vehicles and from kitchens in occupied camps and hospitals
    this.smokeT -= step; if (this.smokeT <= 0) { this.smokeT = 0.22;
      for (const v of w.vehicles) if (v.state === 'disabled') this.parts.push({ kind: 3, x: v.x + Math.cos(v.ang) * 8, y: v.y + Math.sin(v.ang) * 8, x2: 0, y2: 0, vx: 2, vy: -7, age: 0, life: 1.8, c: 0x3a3a38, s: 2 });
      for (const s of w.sites) if ((s.kind === 'hospital' && s.wards.length) || s.kind === 'railhead') this.parts.push({ kind: 3, x: s.x + (s.kind === 'railhead' ? -70 : -20), y: s.y - (s.kind === 'railhead' ? 30 : 40), x2: 0, y2: 0, vx: 2.5, vy: -5, age: 0, life: 2.6, c: 0xc9c4b6, s: 2 });
      for (const tr of w.trains) if (tr.state !== 'offmap') { const dir = w.map.rails[tr.faction].dir; this.parts.push({ kind: 3, x: tr.x - dir * 9, y: tr.y - 2, x2: 0, y2: 0, vx: -dir * (tr.speed * 0.3) + 1, vy: -9, age: 0, life: tr.speed > 2 ? 1.6 : 2.4, c: tr.speed > 2 ? 0xdedbd0 : 0xbab6aa, s: tr.speed > 2 ? 3 : 2 }); }
    }
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i]; p.age += step; if (p.age >= p.life) { this.parts.splice(i, 1); continue; } const k = p.age / p.life;
      if (p.kind === 0) g.moveTo(lerp(p.x, p.x2, Math.max(0, k - 0.5)), lerp(p.y, p.y2, Math.max(0, k - 0.5))).lineTo(lerp(p.x, p.x2, Math.min(1, k + 0.5)), lerp(p.y, p.y2, Math.min(1, k + 0.5))).stroke({ color: p.c, width: 0.6, alpha: 0.75 * (1 - k) });
      else if (p.kind === 1) g.rect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s).fill({ color: p.c, alpha: 1 - k });
      else if (p.kind === 2) { p.y += p.vy * step; g.rect(Math.round(p.x), Math.round(p.y), 1, 1).fill({ color: p.c, alpha: 0.9 * (1 - k) }); }
      else if (p.kind === 3) { p.x += p.vx * step; p.y += p.vy * step; p.vx *= 1 - 1.5 * step; p.vy *= 1 - 1.2 * step; const s = p.s + k * 2; g.rect(Math.round(p.x - s / 2), Math.round(p.y - s / 2), Math.round(s), Math.round(s)).fill({ color: p.c, alpha: 0.5 * (1 - k) }); }
      else if (p.kind === 4) { g.circle(p.x, p.y, 3 + k * 13).stroke({ color: 0xfff4c8, width: 1.2, alpha: 0.8 * (1 - k) }); g.rect(p.x - 3 + k * 2, p.y - 3 + k * 2, 6 - k * 4, 6 - k * 4).fill({ color: p.c, alpha: 1 - k }); }
    }
    for (const sh of w.shells) { const k = Math.max(0, Math.min(1, (w.t + a * 0.1 - sh.t0) / (sh.t1 - sh.t0))); const x = lerp(sh.x0, sh.x1, k), y = lerp(sh.y0, sh.y1, k); const h = Math.sin(k * Math.PI) * 70; g.ellipse(x, y, 2, 1).fill({ color: 0x10120f, alpha: 0.3 }); if (k > 0.85 || k < 0.2) g.rect(x - 0.5, y - h - 1, 1.5, 2.5).fill({ color: 0x2a2c29, alpha: 0.9 }); if (k > 0.75) g.circle(sh.x1, sh.y1, 9 * (1 - (k - 0.75) * 4) + 3).stroke({ color: 0x1a1712, width: 0.5, alpha: 0.35 }); }
    // repair progress bars
    for (const v of w.vehicles) if (v.state === 'disabled' && v.work > 0) { g.rect(v.x - 8, v.y - 12, 16, 2).fill({ color: 0x14181a, alpha: 0.7 }); g.rect(v.x - 8, v.y - 12, 16 * v.work, 2).fill(0xf0b040); }
    for (const c of w.crossings) if (c.state === 'damaged') { const p = w.pos(R('crossing', c.id)); g.rect(p.x - 6, p.y - 5, 5, 4).fill({ color: 0x1c1a18, alpha: 0.8 }); g.rect(p.x + 2, p.y + 1, 4, 3).fill({ color: 0x1c1a18, alpha: 0.8 }); if (c.work > 0) { g.rect(p.x - 10, p.y - 14, 20, 2).fill({ color: 0x14181a, alpha: 0.7 }); g.rect(p.x - 10, p.y - 14, 20 * c.work, 2).fill(0xf0b040); } }
  }

  private drawSelection(w: World, a: number, z: number) {
    const g = this.groundG; const sel = this.selected; if (!sel) return; const pulse = 0.6 + 0.4 * Math.sin(this.time * 5);
    const ring = (x: number, y: number, r: number, c = 0xfff4c8) => g.circle(x, y, r).stroke({ color: c, width: Math.max(0.6, 1.4 / z), alpha: 0.55 + 0.4 * pulse });
    const p = this.ipos(sel, a);
    if (sel.k === 'soldier') { ring(p.x, p.y, 7); const s = w.soldiers[sel.id]; if (s.squad >= 0 && s.where === 'field') for (const id of w.squads[s.squad].members) { const m = w.soldiers[id]; if (m.where === 'field' && m.status !== 'dead' && m.id !== s.id) g.circle(m.x, m.y, 5).stroke({ color: 0xfff4c8, width: 0.5, alpha: 0.35 }); } }
    else if (sel.k === 'squad') { const q = w.squads[sel.id]; for (const id of q.members) { const m = w.soldiers[id]; if (m.where === 'field' && m.status !== 'dead') ring(lerp(m.px, m.x, a), lerp(m.py, m.y, a), 6); } const L = w.map.landmarks[q.order.place]; g.moveTo(q.cx, q.cy).lineTo(L.x, L.y).stroke({ color: 0xfff4c8, width: 1 / z, alpha: 0.5 }); g.circle(L.x, L.y, L.r).stroke({ color: 0xfff4c8, width: 1 / z, alpha: 0.25 }); }
    else if (sel.k === 'vehicle') { const v = w.vehicles[sel.id]; ring(p.x, p.y, 15);
      if (v.atSite < 0 && v.route.length) { let first = true; for (let i = v.ri; i < v.route.length; i++) { const e = w.map.edges[v.route[i].e], d = v.route[i].d; const pts = d > 0 ? e.pts : [...e.pts].reverse(); if (first) { g.moveTo(p.x, p.y); const pa = pointAt(e, v.s, d); let j = 1; while (j < pts.length - 1 && Math.hypot(pts[j].x - pts[0].x, pts[j].y - pts[0].y) < Math.hypot(pa.x - pts[0].x, pa.y - pts[0].y)) j++; for (; j < pts.length; j++) g.lineTo(pts[j].x, pts[j].y); first = false; } else for (const q of pts) g.lineTo(q.x, q.y); } g.stroke({ color: 0xfff4c8, width: Math.max(1, 2 / z), alpha: 0.45 }); }
      if (v.destSite >= 0) { const d = w.sites[v.destSite]; g.rect(d.x - 3, d.y - 3, 6, 6).stroke({ color: 0xfff4c8, width: 1 / z + 0.5, alpha: 0.8 }); } }
    else if (sel.k === 'train') { const t = w.trains[sel.id]; const dir = w.map.rails[t.faction].dir; const n = t.wagons.length; g.rect(Math.min(t.x, t.x - dir * n * 31) - 4, t.y - 10, n * 31 + 8, 20).stroke({ color: 0xfff4c8, width: 1, alpha: 0.5 + 0.4 * pulse }); }
    else if (sel.k === 'site') { const s = w.sites[sel.id]; ring(s.x, s.y, 16); if (s.kind === 'mortar') { ring(s.cx, s.cy, 10); for (const mi of s.missions) { g.moveTo(mi.x - 5, mi.y).lineTo(mi.x + 5, mi.y).moveTo(mi.x, mi.y - 5).lineTo(mi.x, mi.y + 5).stroke({ color: 0xffb060, width: 1 / z + 0.4, alpha: 0.9 }); } } }
    else if (sel.k === 'place') { const L = w.map.landmarks[sel.id]; g.circle(L.x, L.y, L.r).stroke({ color: 0xfff4c8, width: 1.5 / z, alpha: 0.4 + 0.3 * pulse }); }
    else if (sel.k === 'crossing') ring(p.x, p.y, 24);
    else if (sel.k === 'line') { const l = w.lines[sel.id]; g.moveTo(l.pts[0].x, l.pts[0].y); for (const q of l.pts) g.lineTo(q.x, q.y); g.stroke({ color: 0xfff4c8, width: Math.max(1, 2 / z), alpha: 0.5 + 0.3 * pulse }); if (l.cut) ring(l.cut.x, l.cut.y, 9, 0xff8060); }
  }

  /** Telephone wire, poles and breaks; fieldworks in front of dug-in men. */
  private drawWire(w: World, z: number) {
    const g = this.groundG; const a = ss(0.9, 1.4, z);
    if (a > 0.02) w.lines.forEach((l, i) => {
      g.moveTo(l.pts[0].x, l.pts[0].y); for (const q of l.pts) g.lineTo(q.x, q.y); g.stroke({ color: l.cut ? 0x5a2a22 : 0x1e1c1a, width: 0.5, alpha: 0.55 * a });
      for (const p of this.poles[i]) { g.rect(p.x - 0.5, p.y - 4, 1, 5).fill({ color: 0x3a2e22, alpha: a }); g.rect(p.x - 2, p.y - 4, 4, 1).fill({ color: 0x3a2e22, alpha: a }); g.ellipse(p.x + 2, p.y + 1, 2.5, 1).fill({ color: 0x10120f, alpha: 0.2 * a }); }
      if (l.cut) { const c = l.cut, k = 0.6 + 0.4 * Math.sin(this.time * 6); g.moveTo(c.x - 3, c.y - 3).lineTo(c.x + 3, c.y + 3).moveTo(c.x + 3, c.y - 3).lineTo(c.x - 3, c.y + 3).stroke({ color: 0xff7050, width: 1, alpha: k * a }); }
    });
    const f = ss(1.2, 1.8, z); if (f < 0.02) return;
    for (const q of w.squads) { if (q.kind !== 'rifle' || q.dug < 0.15 || !q.arrived) continue; const dir = q.faction === 0 ? 1 : -1;
      for (const id of q.members) { const s = w.soldiers[id]; if (s.where !== 'field' || s.status === 'dead' || w.t - s.lastMove < 3) continue; const n = q.dug >= 0.75 ? 3 : q.dug >= 0.4 ? 2 : 1;
        for (let k = 0; k < n; k++) { const bx = Math.round(s.x + dir * 6) - 1, by = Math.round(s.y - 4 + k * 3 - (n - 1)); g.rect(bx, by, 3, 2).fill({ color: k % 2 ? 0xa9986e : 0xbcab80, alpha: f }); g.rect(bx, by + 2, 3, 1).fill({ color: 0x6f6247, alpha: 0.7 * f }); } } }
  }

  /** Darkness, rain and fog over the map; then the lights that show through them. */
  private drawSky(w: World, z: number, a: number) {
    const g = this.skyG, lg = this.lightG, W = w.weather, vw = this.viewW, vh = this.viewH; g.clear(); lg.clear(); const dark = 1 - W.light;
    if (W.kind === 'overcast') g.rect(0, 0, vw, vh).fill({ color: 0x3c4448, alpha: 0.07 });
    if (W.kind === 'rain') { g.rect(0, 0, vw, vh).fill({ color: 0x27323a, alpha: 0.2 }); const n = Math.round((vw * vh) / 9000);
      for (let i = 0; i < n; i++) { const sp = 900 + (i % 5) * 120; const x = ((i * 197.3 + this.time * sp * 0.22) % (vw + 60)) - 30, y = (i * 113.7 + this.time * sp) % (vh + 40) - 20; g.moveTo(x, y).lineTo(x - 3.5, y + 14); } g.stroke({ color: 0xc8d4dc, width: 1, alpha: 0.22 }); }
    if (W.kind === 'fog') { g.rect(0, 0, vw, vh).fill({ color: 0xc4ccc8, alpha: 0.3 }); for (let i = 0; i < 7; i++) { const x = ((i * 331 + this.time * (6 + i)) % (vw + 500)) - 250, y = ((i * 177) % vh); g.ellipse(x, y, 260, 60).fill({ color: 0xd8dedb, alpha: 0.07 }); } }
    if (W.wet > 0.3 && W.kind !== 'rain' && W.kind !== 'fog') g.rect(0, 0, vw, vh).fill({ color: 0x2a3034, alpha: 0.06 * W.wet });
    if (dark > 0.02) g.rect(0, 0, vw, vh).fill({ color: 0x070d24, alpha: 0.66 * dark });
    if (dark < 0.25) return; const k = Math.min(1, (dark - 0.25) / 0.5);
    for (const v of w.vehicles) { if (v.state !== 'driving' && v.state !== 'queued' && v.state !== 'manoeuvre') continue; const p = this.w2s(lerp(v.px, v.x, a), lerp(v.py, v.y, a)); if (p.x < -40 || p.y < -40 || p.x > vw + 40 || p.y > vh + 40) continue; const c = Math.cos(v.ang), s = Math.sin(v.ang), r = Math.max(1, z);
      lg.poly([p.x + c * 11 * r, p.y + s * 11 * r, p.x + c * 34 * r - s * 9 * r, p.y + s * 34 * r + c * 9 * r, p.x + c * 34 * r + s * 9 * r, p.y + s * 34 * r - c * 9 * r]).fill({ color: 0xffe9a8, alpha: 0.16 * k }); lg.circle(p.x + c * 11 * r, p.y + s * 11 * r, 1.6 * r).fill({ color: 0xfff2c0, alpha: 0.9 * k }); }
    for (const s of w.sites) if (s.kind === 'hospital' || s.kind === 'railhead') { const p = this.w2s(s.x, s.y - 8); if (p.x < -40 || p.y < -40 || p.x > vw + 40 || p.y > vh + 40) continue; lg.circle(p.x, p.y, 16 * Math.max(0.6, z)).fill({ color: 0xffc870, alpha: 0.1 * k }); lg.rect(p.x - 2 * z, p.y - 1.5 * z, 4 * z, 3 * z).fill({ color: 0xffd890, alpha: 0.85 * k }); }
    for (const pt of this.parts) if (pt.kind === 1 || pt.kind === 4) { const p = this.w2s(pt.x, pt.y); const kk = 1 - pt.age / pt.life; lg.circle(p.x, p.y, (pt.kind === 4 ? 22 : 7) * Math.max(0.6, z)).fill({ color: 0xffe2a0, alpha: 0.3 * kk * k }); lg.circle(p.x, p.y, (pt.kind === 4 ? 5 : 1.6) * Math.max(0.8, z)).fill({ color: 0xfff6d8, alpha: kk * k }); }
    for (const sh of w.shells) { const kk = Math.max(0, Math.min(1, (w.t - sh.t0) / (sh.t1 - sh.t0))); if (kk > 0.15) continue; const p = this.w2s(sh.x0, sh.y0); lg.circle(p.x, p.y, 10 * z).fill({ color: 0xffd080, alpha: 0.25 * k }); }
  }

  private frontline(w: World) {
    const key = Math.floor(w.tick / 10); if (key === this.frontTick) return; this.frontTick = key; const { CW, CH } = w; const v = new Float32Array(CW * CH);
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const i = y * CW + x; if (!w.ctlWater[i]) { v[i] = w.ctl[i]; continue; } let l = 0, r = 0; for (let k = 1; k < 4; k++) { if (!l && x - k >= 0 && !w.ctlWater[i - k]) l = w.ctl[i - k]; if (!r && x + k < CW && !w.ctlWater[i + k]) r = w.ctl[i + k]; } v[i] = (l + r) / 2; }
    const seg: number[] = []; const ip = (a: number, b: number) => (Math.abs(a - b) < 1e-6 ? 0.5 : a / (a - b));
    for (let y = 0; y < CH - 1; y++) for (let x = 0; x < CW - 1; x++) {
      const a = v[y * CW + x], b = v[y * CW + x + 1], c = v[(y + 1) * CW + x + 1], d = v[(y + 1) * CW + x]; const code = (a > 0 ? 1 : 0) | (b > 0 ? 2 : 0) | (c > 0 ? 4 : 0) | (d > 0 ? 8 : 0); if (code === 0 || code === 15) continue;
      const T = [x + ip(a, b), y], Rr = [x + 1, y + ip(b, c)], B = [x + ip(d, c), y + 1], Ll = [x, y + ip(a, d)]; const P = (p: number[], q: number[]) => seg.push((p[0] + 0.5) * 32, (p[1] + 0.5) * 32, (q[0] + 0.5) * 32, (q[1] + 0.5) * 32);
      switch (code) { case 1: case 14: P(Ll, T); break; case 2: case 13: P(T, Rr); break; case 3: case 12: P(Ll, Rr); break; case 4: case 11: P(Rr, B); break; case 6: case 9: P(T, B); break; case 7: case 8: P(Ll, B); break; case 5: P(Ll, T); P(Rr, B); break; case 10: P(T, Rr); P(Ll, B); break; }
    }
    this.front = seg;
  }

  private drawSymbols(w: World, z: number, sym: number, a: number) {
    const g = this.symG; const fa = Math.max(sym, this.overlays.territory ? 0.35 * (1 - ss(1.6, 2.6, z)) : 0);
    if (fa > 0.02 && this.overlays.territory) { this.frontline(w); const f = this.front; for (let i = 0; i < f.length; i += 4) { const p = this.w2s(f[i], f[i + 1]), q = this.w2s(f[i + 2], f[i + 3]); g.moveTo(p.x, p.y).lineTo(q.x, q.y); } g.stroke({ color: 0x1a1612, width: 3.5, alpha: 0.5 * fa }); for (let i = 0; i < f.length; i += 4) { const p = this.w2s(f[i], f[i + 1]), q = this.w2s(f[i + 2], f[i + 3]); g.moveTo(p.x, p.y).lineTo(q.x, q.y); } g.stroke({ color: 0xf2e6c4, width: 1.4, alpha: 0.85 * fa }); }
    if (sym < 0.02) return;
    // threatened places pulse
    for (const L of w.map.landmarks) { const P = w.places[L.id]; if (!P.contested && P.owner >= 0 && w.t - P.since > 40) continue; if (L.sector === 'rear') continue; const p = this.w2s(L.x, L.y); const k = (this.time * 0.7 + L.id * 0.3) % 1; g.circle(p.x, p.y, 8 + k * 14).stroke({ color: 0xffe08a, width: 1.5, alpha: (1 - k) * 0.7 * sym }); }
    // installations
    for (const s of w.sites) {
      if (s.kind === 'source' || s.kind === 'ccp' || s.kind === 'motorpool') continue; const p = this.w2s(s.x, s.y); const col = FACTION_COLOR[s.faction];
      if (s.kind === 'railhead') { const tr = w.trains.find((t) => t.faction === s.faction)!; const busy = tr.state === 'unloading' || w.t - s.activity < 2; g.roundRect(p.x - 9, p.y - 7, 18, 14, 2).fill({ color: 0x1c211e, alpha: 0.85 * sym }).stroke({ color: col, width: 2, alpha: sym }); for (const dx of [-5, 0, 5]) g.rect(p.x + dx - 1, p.y - 4, 2, 8).fill({ color: 0xd8d2c0, alpha: sym }); g.rect(p.x - 7, p.y - 1, 14, 2).fill({ color: 0xd8d2c0, alpha: sym }); if (busy) { const k = (this.time * 0.9) % 1; g.roundRect(p.x - 9 - k * 8, p.y - 7 - k * 8, 18 + k * 16, 14 + k * 16, 4).stroke({ color: 0xf2e6c4, width: 1.5, alpha: (1 - k) * sym }); } }
      else if (s.kind === 'hospital') { const free = s.beds - s.wards.length; const c2 = free <= 0 || s.intake.length > 2 ? 0xe04838 : free <= 2 ? 0xf0b040 : 0x58c070; g.rect(p.x - 6, p.y - 6, 12, 12).fill({ color: 0xeeeae0, alpha: sym }).stroke({ color: c2, width: 2, alpha: sym }); g.rect(p.x - 1, p.y - 4, 2, 8).fill({ color: 0xb83a32, alpha: sym }); g.rect(p.x - 4, p.y - 1, 8, 2).fill({ color: 0xb83a32, alpha: sym }); }
      else if (s.kind === 'mortar') { g.circle(p.x, p.y, 5).fill({ color: 0x1c211e, alpha: 0.85 * sym }).stroke({ color: col, width: 1.5, alpha: sym }); g.circle(p.x, p.y, 1.5).fill({ color: s.mstate === 'waiting-ammo' ? 0xe04838 : 0xd8d2c0, alpha: sym }); }
    }
    // formations
    for (const q of w.squads) {
      if (q.kind !== 'rifle') continue; const fit = w.fitMembers(q).length; if (!fit) continue; const p = this.w2s(q.cx, q.cy); const col = FACTION_COLOR[q.faction]; const dy = ((q.id * 7) % 3 - 1) * 5, dx = ((q.id * 5) % 3 - 1) * 7;
      const x = p.x + dx - 9, y = p.y + dy - 6; g.rect(x, y, 18, 12).fill({ color: col, alpha: 0.92 * sym }).stroke({ color: 0x14181a, width: 1, alpha: sym }); g.moveTo(x, y).lineTo(x + 18, y + 12).moveTo(x + 18, y).lineTo(x, y + 12).stroke({ color: 0xf2ece0, width: 1, alpha: 0.9 * sym });
      g.rect(x, y + 13, 18, 2).fill({ color: 0x14181a, alpha: 0.7 * sym }); g.rect(x, y + 13, (18 * fit) / q.nominal, 2).fill({ color: fit <= q.nominal / 2 ? 0xf0b040 : 0xd8e4c8, alpha: sym });
      if (w.t - q.contactT < 6 && Math.floor(this.time * 6 + q.id) % 2 === 0) g.star(x + 20, y, 4, 4, 1.6).fill({ color: 0xffe08a, alpha: sym });
      if (q.order.type === 'attack' || q.order.type === 'withdraw' || q.order.type === 'relieve') { const L = w.map.landmarks[q.order.place]; const t = this.w2s(L.x, L.y); const d = Math.hypot(t.x - p.x, t.y - p.y); if (d > 16) { const ux = (t.x - p.x) / d, uy = (t.y - p.y) / d; const ex = p.x + ux * Math.min(d, 34), ey = p.y + uy * Math.min(d, 34); g.moveTo(p.x + ux * 12, p.y + uy * 12).lineTo(ex, ey).lineTo(ex - ux * 5 - uy * 3, ey - uy * 5 + ux * 3).moveTo(ex, ey).lineTo(ex - ux * 5 + uy * 3, ey - uy * 5 - ux * 3).stroke({ color: q.order.type === 'withdraw' ? 0xd8d2c0 : 0xffe08a, width: 1.5, alpha: sym }); } }
    }
    for (const c of w.crossings) if (c.kind === 'bridge' && c.state !== 'open') { const p = this.w2s(w.pos(R('crossing', c.id)).x, w.pos(R('crossing', c.id)).y); g.circle(p.x, p.y, 7).fill({ color: 0xe04838, alpha: 0.9 * sym }); g.rect(p.x - 4, p.y - 1, 8, 2).fill({ color: 0xffffff, alpha: sym }); }
    void a;
  }

  private drawOverlays(w: World, z: number) {
    const g = this.symG; const o = this.overlays; const S = (x: number, y: number) => this.w2s(x, y);
    if (o.traffic) {
      const count = new Map<number, number>(); for (const v of w.vehicles) if (v.atSite < 0 && v.route.length && v.ri < v.route.length) count.set(v.route[v.ri].e, (count.get(v.route[v.ri].e) ?? 0) + 1);
      for (const e of w.map.edges) { const n = count.get(e.id) ?? 0; const closed = e.crossing >= 0 && w.crossings[e.crossing].state !== 'open'; const unsafe = !w.edgeSafe[0][e.id] && !w.edgeSafe[1][e.id]; const p0 = S(e.pts[0].x, e.pts[0].y); g.moveTo(p0.x, p0.y); for (const p of e.pts) { const q = S(p.x, p.y); g.lineTo(q.x, q.y); } g.stroke({ color: closed ? 0xe04838 : n >= 3 ? 0xf08a3a : n >= 1 ? 0xf2d16a : unsafe ? 0x555555 : 0xe8e2d0, width: closed ? 5 : 2 + n, alpha: closed ? 0.9 : n ? 0.85 : 0.3 }); }
      for (const c of w.crossings) { const p = S(w.pos(R('crossing', c.id)).x, w.pos(R('crossing', c.id)).y); g.circle(p.x, p.y, 8).fill({ color: c.state === 'open' ? 0x58c070 : c.state === 'closed' ? 0xf0b040 : 0xe04838, alpha: 0.9 }).stroke({ color: 0x14181a, width: 1.5 }); if (c.queue.length) this.label(`${c.queue.length} queued`, p.x, p.y - 16, 11, 0xffe08a, 1); }
      for (const v of w.vehicles) if (v.state === 'queued' || v.state === 'waiting' || v.state === 'disabled') { const p = S(v.x, v.y); g.circle(p.x, p.y, 4).fill({ color: v.state === 'disabled' ? 0xe04838 : 0xf0b040, alpha: 0.95 }); }
    }
    if (o.supply) {
      for (const s of w.sites) {
        if (s.kind !== 'dump' && s.kind !== 'mortar' && s.kind !== 'railhead' && s.kind !== 'hospital') continue; const p = S(s.x, s.y); const cs = CARGO.filter((c) => s.want[c] > 0); let i = 0;
        g.roundRect(p.x - 3, p.y - 24, cs.length * 7 + 5, 22, 2).fill({ color: 0x14181a, alpha: 0.75 });
        for (const c of cs) { const k = Math.max(0, Math.min(1, s.inv[c] / s.want[c])); g.rect(p.x + i * 7, p.y - 4 - 16 * k, 5, 16 * k).fill(k < 0.2 ? 0xe04838 : k < 0.5 ? 0xf0b040 : 0x8fc27a); g.rect(p.x + i * 7, p.y - 4, 5, 1).fill(0xd8d2c0); i++; }
      }
      for (const v of w.vehicles) if (v.kind === 'lorry' && v.job?.type === 'deliver' && v.job.phase !== 'return') { const p = S(v.x, v.y), d = w.sites[v.job.to], q = S(d.x, d.y); g.moveTo(p.x, p.y).lineTo(q.x, q.y).stroke({ color: FACTION_COLOR[v.faction], width: 1.5, alpha: 0.7 }); g.rect(p.x - 4, p.y - 4, 8, 8).fill({ color: 0xf2e6c4, alpha: 0.95 }).stroke({ color: FACTION_COLOR[v.faction], width: 2 }); }
    }
    if (o.signals) {
      for (const l of w.lines) { const p0 = S(l.pts[0].x, l.pts[0].y); g.moveTo(p0.x, p0.y); for (const q of l.pts) { const p = S(q.x, q.y); g.lineTo(p.x, p.y); } g.stroke({ color: 0x14181a, width: 5, alpha: 0.6 }); g.moveTo(p0.x, p0.y); for (const q of l.pts) { const p = S(q.x, q.y); g.lineTo(p.x, p.y); } g.stroke({ color: l.cut ? 0xe04838 : FACTION_COLOR[l.faction], width: 2.5, alpha: 0.95 });
        const e = S(l.pts[0].x, l.pts[0].y); g.rect(e.x - 4, e.y - 4, 8, 8).fill(0x14181a).stroke({ color: FACTION_COLOR[l.faction], width: 2 });
        if (l.cut) { const c = S(l.cut.x, l.cut.y); g.circle(c.x, c.y, 8).fill({ color: 0xe04838, alpha: 0.95 }).stroke({ color: 0xffffff, width: 1.5 }); g.moveTo(c.x - 3, c.y - 3).lineTo(c.x + 3, c.y + 3).moveTo(c.x + 3, c.y - 3).lineTo(c.x - 3, c.y + 3).stroke({ color: 0xffffff, width: 1.5 }); this.label(l.crewOut ? 'linemen out' : 'line dead', c.x, c.y - 16, 11, 0xffb0a0, 1); } }
      for (const q of w.squads) if (q.kind === 'signals') for (const id of q.members) { const s = w.soldiers[id]; if (s.where === 'field' && s.status === 'fit') { const p = S(s.x, s.y); g.circle(p.x, p.y, 3.5).fill(0xffe08a).stroke({ color: 0x14181a, width: 1 }); } }
    }
    if (o.medical) {
      for (const s of w.sites) {
        const p = S(s.x, s.y);
        if (s.kind === 'hospital') { g.roundRect(p.x - 4, p.y - 22, s.beds * 5 + 7, 12, 2).fill({ color: 0x14181a, alpha: 0.8 }); for (let i = 0; i < s.beds; i++) g.rect(p.x + i * 5, p.y - 19, 4, 6).fill(i < s.wards.length ? 0xe04838 : 0x8fc27a); if (s.intake.length) this.label(`${s.intake.length} waiting for a bed`, p.x, p.y - 32, 11, 0xffb0a0, 1, false, 0); }
        else if (s.kind === 'ccp' && s.waiting.length) { g.circle(p.x, p.y, 9).fill({ color: 0xe04838, alpha: 0.9 }).stroke({ color: 0xffffff, width: 1.5 }); this.label(String(s.waiting.length), p.x, p.y, 12, 0xffffff, 1); }
      }
      for (const v of w.vehicles) if (v.kind === 'ambulance' && v.job?.type === 'evac') { const p = S(v.x, v.y); const to = v.job.phase === 'toPickup' || v.job.phase === 'loading' ? v.job.from : v.job.to; if (to >= 0) { const q = S(w.sites[to].x, w.sites[to].y); g.moveTo(p.x, p.y).lineTo(q.x, q.y).stroke({ color: 0xffffff, width: 1.5, alpha: 0.7 }); } g.circle(p.x, p.y, 5).fill({ color: 0xffffff, alpha: 0.95 }).stroke({ color: 0xb83a32, width: 2 }); }
    }
    void z;
  }

  private drawLabels(w: World, z: number, sym: number) {
    const m = w.map;
    for (const l of m.labels) { const a = l.size >= 2 ? Math.max(sym, 0.55 * (1 - ss(1.8, 2.6, z))) : l.size === 1 ? 1 - ss(1.6, 2.4, z) : (1 - ss(1.4, 2.2, z)) * 0.7; if (a < 0.03) continue; const p = this.w2s(l.x, l.y); if (p.x < -200 || p.y < -50 || p.x > this.viewW + 200 || p.y > this.viewH + 50) continue; this.label(l.name, p.x, p.y, l.size === 3 ? 20 : l.size === 2 ? 15 : l.size === 1 ? 12 : 12, l.size === 0 ? 0xbcd0d8 : 0xf2ece0, a, l.size <= 1); }
    const town = ss(1.05, 1.5, z) * (1 - ss(3.4, 4.6, z));
    for (const L of m.landmarks) {
      const P = w.places[L.id]; const sel = this.selected?.k === 'place' && this.selected.id === L.id; const hot = P.contested || w.t - P.since < 60;
      const a = sel ? 1 : Math.max(town * (L.sector === 'rear' ? 0.6 : 0.8), hot && z > 1 ? 0.9 : 0); if (a < 0.03) continue; const p = this.w2s(L.x, L.y - L.r * 0.55);
      if (p.x < -100 || p.y < -30 || p.x > this.viewW + 100 || p.y > this.viewH + 30) continue;
      const nm = L.name.replace(/^the /, ''); this.label(nm, p.x, p.y, 11, hot ? 0xffe6a0 : P.owner < 0 ? 0xe8e2d0 : P.owner === 0 ? 0xc6d8f0 : 0xf4cdb4, a, true);
    }
    // a quiet marker over a silent mortar or an empty dump, so the reason for the quiet can be found
    if (z > 1.1) for (const s of w.sites) {
      const p = this.w2s(s.kind === 'mortar' ? s.cx : s.x, (s.kind === 'mortar' ? s.cy : s.y) - 14);
      if (p.x < 0 || p.y < 0 || p.x > this.viewW || p.y > this.viewH) continue;
      if (s.kind === 'mortar' && s.mstate === 'waiting-ammo') this.label('waiting for rounds', p.x, p.y, 10, 0xffb0a0, 0.95, true);
      else if (s.kind === 'dump' && s.inv.ammo < 10) this.label('dump empty', p.x, p.y, 10, 0xffb0a0, 0.9, true);
      else if (s.kind === 'ccp' && s.waiting.length >= 3) this.label(`${s.waiting.length} wounded waiting`, p.x, p.y, 10, 0xffb0a0, 0.9, true);
    }
    if (z > 1.1) for (const v of w.vehicles) if ((v.state === 'queued' || v.state === 'disabled') && (v.state === 'disabled' || w.t - v.waitSince > 6)) { const p = this.w2s(v.x, v.y - 12); if (p.x > 0 && p.y > 0 && p.x < this.viewW && p.y < this.viewH) this.label(v.state === 'disabled' ? 'disabled' : 'queued', p.x, p.y, 10, v.state === 'disabled' ? 0xffb0a0 : 0xffe6a0, 0.9, true); }
  }
}

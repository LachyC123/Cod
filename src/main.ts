import { Renderer } from './render/renderer';
import { AudioEngine } from './audio/audio';
import { World, clockStr, R } from './sim/world';
import { createMap } from './sim/validate';
import { scenario } from './sim/scenario';
import { inboundJobs } from './sim/logistics';
import { CARGO, DT, FACTION_SHORT, SHOWCASE_SEED, TILE, refEq, type GameEvent, type Ref } from './sim/types';
import { inspect, type Sel } from './ui/inspector';
import { weatherLine } from './sim/weather';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $('stage'), R_ = new Renderer(), audio = new AudioEngine();
let world!: World; let paused = false, speed = 1, acc = 0;
let sel: Sel | null = null; const trail: Sel[] = [];
const isRef = (s: Sel | null): s is Ref => !!s && s.k !== 'hq';

// ---------------------------------------------------------------- campaign
const SEEDS: [number, string][] = [[-1, 'New random campaign…'], [SHOWCASE_SEED, 'Campaign 4207'], [1101, 'Campaign 1101'], [2313, 'Campaign 2313']];
const randomSeed = () => 1000 + Math.floor(Math.random() * 9000);
function start(seed: number) {
  world = new World(seed, createMap(seed)); R_.setWorld(world); acc = 0; sel = null; trail.length = 0; feedN = -1; noteKey = ''; incidentI = -1; miniBase = null;
  $('inspector').hidden = true; document.body.classList.remove('insp'); $('banner').hidden = true; $('tip').hidden = true; setPaused(false); $('mapname').textContent = `${world.map.name} · campaign ${seed}`;
  (window as any).__lf = { world, renderer: R_, select, scenario, setSpeed, setPaused };
}
function setPaused(p: boolean) { paused = p; $('pause').classList.toggle('on', p); $('pause').textContent = p ? '▶' : '❚❚'; }
function setSpeed(s: number) { speed = s; document.querySelectorAll<HTMLElement>('#speed [data-speed]').forEach((b) => b.classList.toggle('on', +b.dataset.speed! === s)); if (paused) setPaused(false); }

// ---------------------------------------------------------------- selection
const MINZ: Record<string, number> = { line: 1.6, soldier: 2.8, vehicle: 2, site: 2, crossing: 2, squad: 1.8, place: 1.5, train: 1.6 };
function select(s: Sel | null, o: { jump?: boolean; keep?: boolean } = {}) {
  if (s && sel && !o.keep && !(s.k === sel.k && s.id === sel.id)) { trail.push(sel); if (trail.length > 40) trail.shift(); }
  const wasFollowing = !!R_.follow; sel = s; R_.selected = isRef(s) ? s : null; R_.follow = null;
  $('inspector').hidden = !s; document.body.classList.toggle('insp', !!s); if (!s) return;
  if (isRef(s) && o.jump) { const p = R_.refPos(s); R_.jumpTo(p.x, p.y, Math.max(R_.cam.zoom, MINZ[s.k])); if (wasFollowing && canFollow(s)) R_.follow = s; }
  inspHtml = ''; refreshInspector(); $('inspector').scrollTop = 0;
}
const canFollow = (s: Ref) => s.k === 'vehicle' || s.k === 'soldier' || s.k === 'train' || s.k === 'squad';
function toggleFollow() { if (!isRef(sel)) return; R_.follow = R_.follow ? null : sel; if (R_.follow && R_.cam.zoom < MINZ[sel.k]) R_.cam.zoom = MINZ[sel.k]; refreshInspector(); }
let inspHtml = '';
function refreshInspector() {
  if (!sel) return; const h = inspect(world, sel); if (h !== inspHtml) { inspHtml = h; $('insp').innerHTML = h; }
  $('follow').classList.toggle('on', !!R_.follow); $('follow').hidden = !isRef(sel) || !canFollow(sel); $('goto').hidden = !isRef(sel); $('back').hidden = !trail.length;
}
function refFrom(el: HTMLElement): Sel { return { k: el.dataset.k as any, id: +el.dataset.id! }; }
$('insp').addEventListener('pointerdown', (e) => { const a = (e.target as HTMLElement).closest<HTMLElement>('a.ref'); if (a) { e.preventDefault(); select(refFrom(a), { jump: true }); } });
$('follow').onclick = toggleFollow;
$('goto').onclick = () => { if (isRef(sel)) { const p = R_.refPos(sel); R_.jumpTo(p.x, p.y, Math.max(R_.cam.zoom, MINZ[sel.k])); } };
$('back').onclick = () => { const p = trail.pop(); if (p) select(p, { jump: true, keep: true }); };
$('close').onclick = () => select(null);
$('hq0').onclick = () => select({ k: 'hq', id: 0 }); $('hq1').onclick = () => select({ k: 'hq', id: 1 });

// ---------------------------------------------------------------- camera input
const ptrs = new Map<number, { x: number; y: number }>(); let moved = 0, downT = 0, pinch = 0, lastClick = { t: 0, x: 0, y: 0 };
stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (ptrs.size === 1) { moved = 0; downT = performance.now(); } pinch = 0; audio.resume(); });
stage.addEventListener('pointermove', (e) => {
  const p = ptrs.get(e.pointerId); if (!p) { hover(e.clientX, e.clientY); return; }
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (ptrs.size === 1) { moved += Math.abs(dx) + Math.abs(dy); if (moved > 5) { R_.cam.x -= dx / R_.cam.zoom; R_.cam.y -= dy / R_.cam.zoom; R_.clamp(); R_.follow = null; stage.classList.add('drag'); $('tip').hidden = true; } }
  else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) R_.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch); pinch = d; moved = 99; }
});
const up = (e: PointerEvent) => {
  if (!ptrs.delete(e.pointerId)) return; stage.classList.remove('drag'); pinch = 0; if (ptrs.size) return;
  if (moved > 5 || performance.now() - downT > 500) return;
  const now = performance.now(); const dbl = now - lastClick.t < 380 && Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < 14; lastClick = { t: now, x: e.clientX, y: e.clientY };
  const hit = R_.pick(e.clientX, e.clientY);
  if (dbl) { const t = hit ?? (isRef(sel) ? sel : null); if (t) { select(t); if (canFollow(t)) { R_.follow = t; if (R_.cam.zoom < MINZ[t.k]) R_.cam.zoom = MINZ[t.k]; } else { const p = R_.refPos(t); R_.jumpTo(p.x, p.y, Math.max(R_.cam.zoom, MINZ[t.k])); } refreshInspector(); } return; }
  select(hit);
};
stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
stage.addEventListener('wheel', (e) => { e.preventDefault(); R_.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016))); }, { passive: false });
let hoverT = 0;
function hover(x: number, y: number) { const now = performance.now(); if (now - hoverT < 70) return; hoverT = now; const h = R_.pick(x, y); const tip = $('tip'); tip.hidden = !h; if (h) { tip.textContent = world.name(h); tip.style.left = x + 14 + 'px'; tip.style.top = y + 12 + 'px'; } stage.style.cursor = h ? 'pointer' : ''; }
stage.addEventListener('pointerleave', () => ($('tip').hidden = true));

const keys = new Set<string>();
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return; const k = e.key.toLowerCase(); audio.resume();
  if (k === ' ') { e.preventDefault(); setPaused(!paused); } else if (k === '1') setSpeed(1); else if (k === '2') setSpeed(2); else if (k === '3') setSpeed(4);
  else if (k === 'b') lastIncident(); else if (k === 'f') toggleFollow(); else if (k === 'm') toggleMute(); else if (k === 'escape') select(null); else if (k === '`') toggleDev();
  else if (k === 't') overlay('territory'); else if (k === 'g') overlay('supply'); else if (k === 'r') overlay('traffic'); else if (k === 'h') overlay('medical'); else if (k === 'l') overlay('signals');
  else if ('wasd'.includes(k) || k.startsWith('arrow')) { keys.add(k); e.preventDefault(); }
});

// ---------------------------------------------------------------- HUD
$('pause').onclick = () => setPaused(!paused);
document.querySelectorAll<HTMLElement>('#speed [data-speed]').forEach((b) => (b.onclick = () => setSpeed(+b.dataset.speed!)));
function overlay(k: keyof Renderer['overlays']) { R_.overlays[k] = !R_.overlays[k]; document.querySelector(`[data-ov="${k}"]`)!.classList.toggle('on', R_.overlays[k]); }
document.querySelectorAll<HTMLElement>('[data-ov]').forEach((b) => (b.onclick = () => overlay(b.dataset.ov as any)));
let muted = false; function toggleMute() { muted = !muted; audio.setMuted(muted); $('mute').classList.toggle('off', muted); }
$('mute').onclick = () => { audio.resume(); toggleMute(); };
$<HTMLInputElement>('vol').oninput = (e) => { audio.resume(); audio.setVolume(+(e.target as HTMLInputElement).value / 100); };
const seedSel = $<HTMLSelectElement>('seed'); for (const [v, n] of SEEDS) seedSel.add(new Option(n, String(v)));
const pickSeed = (v: number) => { if (![...seedSel.options].some((o) => o.value === String(v))) seedSel.add(new Option(`Campaign ${v}`, String(v))); seedSel.value = String(v); };
seedSel.onchange = () => { let v = +seedSel.value; if (v < 0) { v = randomSeed(); pickSeed(v); } start(v); };
$('restart').onclick = () => start(world.seed);
$('hintx').onclick = () => { $('hint').remove(); try { localStorage.setItem('lf-hint', '1'); } catch { /* private mode */ } };
try { if (localStorage.getItem('lf-hint')) $('hint').remove(); } catch { /* private mode */ }

// ---------------------------------------------------------------- signals log
let feedN = -1, incidentI = -1, incidentT = 0;
function jumpEvent(ev: GameEvent) {
  const r = ev.refs[0] ?? (ev.place >= 0 ? R('place', ev.place) : null);
  R_.follow = null; R_.jumpTo(ev.x, ev.y, Math.max(R_.cam.zoom, 1.8)); if (r) select(r);
}
function refreshFeed() {
  if (feedN === world.events.length) return; feedN = world.events.length; const all = $<HTMLInputElement>('feedall').checked;
  const list = world.events.filter((e) => all || e.imp >= 2).slice(-70).reverse();
  $('feed').innerHTML = list.map((e) => `<li class="i${e.imp} f${e.faction}" data-ev="${e.id}"><time>${clockStr(e.t)}</time><span>${e.text.replace(/</g, '&lt;')}</span></li>`).join('');
}
$('feedall').onchange = () => { feedN = -1; };
$('feed').addEventListener('click', (e) => { const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-ev]'); if (li) { const ev = world.events.find((x) => x.id === +li.dataset.ev!); if (ev) jumpEvent(ev); } });
/** B: go back to the last incident; press again to step to the one before. */
function lastIncident() {
  const inc = world.events.filter((e) => e.imp === 3); if (!inc.length) return; const now = performance.now();
  incidentI = now - incidentT < 6000 && incidentI > 0 ? incidentI - 1 : inc.length - 1; incidentT = now; jumpEvent(inc[incidentI]);
}

// ---------------------------------------------------------------- observer's notes
interface Note { key: string; score: number; title: string; why: string; ref: Ref }
function notes(): Note[] {
  const w = world, out: Note[] = []; const stuck = (s: string) => s === 'queued' || s === 'waiting' || s === 'disabled';
  for (const s of w.sites) {
    if (s.kind === 'mortar' && s.mstate === 'waiting-ammo') { const vs = inboundJobs(w, s); const v = vs.find((x) => stuck(x.state)) ?? vs[0]; out.push({ key: 'm' + s.id, score: 92, title: `${s.name} has fallen silent`, why: v ? (stuck(v.state) ? `Its rounds are aboard ${v.name}: ${v.waitReason || v.state}${v.waitRef ? ' — ' + w.name(v.waitRef) : ''}.` : `Out of rounds since ${clockStr(s.dryT)}. ${v.name} is bringing more, expected ${clockStr(v.eta)}.`) : `Out of rounds since ${clockStr(s.dryT)}, and nothing is on its way.`, ref: R('site', s.id) }); }
    if (s.kind === 'hospital' && s.intake.length >= 2) out.push({ key: 'h' + s.id, score: 70 + s.intake.length, title: `${s.name} is full`, why: `${s.wards.length} of ${s.beds} beds taken and ${s.intake.length} wounded waiting at the door${s.strained ? '; medical stores are short' : ''}.`, ref: R('site', s.id) });
    if (s.kind === 'ccp' && s.waiting.length >= 3) out.push({ key: 'c' + s.id, score: 58 + s.waiting.length, title: `${s.waiting.length} wounded waiting at ${s.name}`, why: w.vehicles.some((v) => v.kind === 'ambulance' && v.job?.type === 'evac' && v.job.from === s.id) ? 'An ambulance has been sent for them.' : 'No ambulance is free to fetch them.', ref: R('site', s.id) });
    if (s.kind === 'railhead' && w.t - s.noVehicleT < 20) out.push({ key: 'r' + s.id, score: 44, title: `Stock is piling up at ${s.name}`, why: 'The platform is full but every lorry is out on the road.', ref: R('site', s.id) });
  }
  for (const c of w.crossings) if (c.state === 'blocked' || c.state === 'damaged') out.push({ key: 'x' + c.id, score: 84 + c.queue.length * 2, title: `${c.name} is ${c.state === 'blocked' ? 'blocked' : 'closed by damage'}`, why: `${c.blockedBy >= 0 ? w.vehicles[c.blockedBy].name + ' has broken down on it. ' : ''}${c.queue.length ? c.queue.length + ' waiting to cross. ' : ''}${c.crew >= 0 ? w.vehicles[c.crew].name + (c.work > 0 ? ' is working on it.' : ` is on the way; clear about ${clockStr(c.estClear)}.`) : 'No one has been sent yet.'}`, ref: R('crossing', c.id) });
  for (const l of w.lines) if (l.cut) out.push({ key: 'l' + l.id + l.cut.t, score: l.sector === 'town' ? 64 : l.sector === 'mortar' ? 60 : 50, title: `The ${l.name} is dead`, why: `Cut by ${l.cut.cause} at ${clockStr(l.cut.t)}. ${l.note || 'Linemen have not gone out yet.'}`, ref: R('line', l.id) });
  if (w.shells.length) { const sh = w.shells[0]; const p = w.placeAt(sh.x1, sh.y1); out.push({ key: 's' + sh.site, score: 66, title: `Mortar rounds falling${p >= 0 ? ' on ' + w.map.landmarks[p].name : ''}`, why: `Fired from ${w.sites[sh.site].name}.`, ref: p >= 0 ? R('place', p) : R('site', sh.site) }); }
  w.places.forEach((P, i) => { if (!P.contested) return; const L = w.map.landmarks[i]; out.push({ key: 'p' + i, score: 52 + (L.key_ ? 8 : 0) + Math.min(P.str[0], P.str[1]), title: `Fighting at ${L.name}`, why: `${FACTION_SHORT[0]} ${Math.round(P.str[0])} against ${FACTION_SHORT[1]} ${Math.round(P.str[1])}; held by ${P.owner < 0 ? 'no one' : FACTION_SHORT[P.owner as 0 | 1]} since ${clockStr(P.since)}.`, ref: R('place', i) }); });
  for (const q of w.squads) { if (q.kind !== 'rifle' || !w.fitMembers(q).length) continue;
    if (q.impractical) out.push({ key: 'i' + q.id, score: 56, title: `${q.name} cannot carry out its order`, why: q.impractical, ref: R('squad', q.id) });
    else if (q.order.type === 'attack' && w.t - q.order.t < 90) out.push({ key: 'a' + q.id, score: 48, title: `${q.name} is attacking ${w.map.landmarks[q.order.place].name}`, why: q.order.reason, ref: R('squad', q.id) }); }
  for (const t of w.trains) if (t.state === 'unloading' || t.state === 'held') out.push({ key: 't' + t.id + t.state, score: t.state === 'held' ? 46 : 30, title: t.state === 'held' ? `${t.name} is held at the signal` : `${t.name} is unloading`, why: t.state === 'held' ? 'Nothing reaches the railhead until it is released.' : 'Porters are moving its load on to the platform stacks.', ref: R('train', t.id) });
  return out.sort((a, b) => b.score - a.score).slice(0, 4);
}
let noteKey = '', noteMoveT = 0, noteList: Note[] = [];
function refreshNotes() {
  noteList = notes(); const html = noteList.length ? noteList.map((n, i) => `<li data-n="${i}"><b>${n.title}</b><span>${n.why}</span></li>`).join('') : '<li class="empty">Nothing out of the ordinary. The line is quiet.</li>';
  if ($('notes').dataset.h !== html) { $('notes').dataset.h = html; $('notes').innerHTML = html; }
  const top = noteList[0]; const now = performance.now();
  if ($<HTMLInputElement>('auto').checked && top && top.key !== noteKey && now - noteMoveT > 14000 && !ptrs.size) { noteKey = top.key; noteMoveT = now; select(top.ref, { jump: true }); }
}
$('notes').addEventListener('click', (e) => { const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-n]'); if (li) { const n = noteList[+li.dataset.n!]; if (n) select(n.ref, { jump: true }); } });

// ---------------------------------------------------------------- minimap
const mini = $<HTMLCanvasElement>('minimap'), mctx = mini.getContext('2d')!; let miniBase: HTMLCanvasElement | null = null; const terrMini = document.createElement('canvas');
function refreshMini() {
  const w = world, MW = mini.width, MH = mini.height, sx = MW / (w.map.W * TILE), sy = MH / (w.map.H * TILE);
  if (!miniBase) { miniBase = document.createElement('canvas'); miniBase.width = MW; miniBase.height = MH; const c = miniBase.getContext('2d')!; c.imageSmoothingQuality = 'high'; c.drawImage(R_.terrainCanvas, 0, 0, MW, MH); c.fillStyle = 'rgba(20,24,22,0.25)'; c.fillRect(0, 0, MW, MH); terrMini.width = w.CW; terrMini.height = w.CH; }
  mctx.imageSmoothingEnabled = true; mctx.drawImage(miniBase, 0, 0);
  const tc = terrMini.getContext('2d')!; const img = tc.createImageData(w.CW, w.CH);
  for (let i = 0; i < w.CW * w.CH; i++) { const c = w.ctl[i], o = i * 4; if (w.ctlWater[i] || Math.abs(c) < 0.2) continue; if (w.contest[i] > 0.25) { img.data[o] = 240; img.data[o + 1] = 210; img.data[o + 2] = 120; img.data[o + 3] = 200; } else { img.data[o] = c > 0 ? 70 : 215; img.data[o + 1] = c > 0 ? 120 : 100; img.data[o + 2] = c > 0 ? 200 : 50; img.data[o + 3] = 110; } }
  tc.putImageData(img, 0, 0); mctx.drawImage(terrMini, 0, 0, MW, MH); mctx.imageSmoothingEnabled = false;
  for (const s of w.sites) if (s.kind === 'railhead' || s.kind === 'hospital') { mctx.fillStyle = s.kind === 'hospital' ? '#fff' : '#1c201d'; mctx.fillRect(s.x * sx - 2, s.y * sy - 2, 4, 4); mctx.fillStyle = s.kind === 'hospital' ? '#c0392b' : '#e9e2d0'; mctx.fillRect(s.x * sx - 1, s.y * sy - 1, 2, 2); }
  for (const q of w.squads) if (q.kind === 'rifle' && w.fitMembers(q).length) { mctx.fillStyle = '#14181a'; mctx.fillRect(q.cx * sx - 2, q.cy * sy - 2, 4, 4); mctx.fillStyle = q.faction ? '#f08a4a' : '#7fb0f0'; mctx.fillRect(q.cx * sx - 1, q.cy * sy - 1, 3, 3); }
  for (const v of w.vehicles) if (v.atSite < 0) { mctx.fillStyle = v.state === 'disabled' ? '#ff5040' : '#f6efd8'; mctx.fillRect(v.x * sx - 0.5, v.y * sy - 0.5, 2, 2); }
  for (const c of w.crossings) if (c.kind === 'bridge' && c.state !== 'open') { const p = w.pos(R('crossing', c.id)); mctx.strokeStyle = '#ff5040'; mctx.lineWidth = 1.5; mctx.strokeRect(p.x * sx - 3, p.y * sy - 3, 6, 6); }
  const a = R_.s2w(0, 0), b = R_.s2w(R_.viewW, R_.viewH); mctx.strokeStyle = '#fff4c8'; mctx.lineWidth = 1; mctx.strokeRect(Math.round(a.x * sx) + 0.5, Math.round(a.y * sy) + 0.5, Math.max(4, (b.x - a.x) * sx), Math.max(3, (b.y - a.y) * sy));
}
const miniGo = (e: PointerEvent) => { const r = mini.getBoundingClientRect(); R_.follow = null; R_.jumpTo(((e.clientX - r.left) / r.width) * world.map.W * TILE, ((e.clientY - r.top) / r.height) * world.map.H * TILE); };
mini.addEventListener('pointerdown', (e) => { mini.setPointerCapture(e.pointerId); miniGo(e); }); mini.addEventListener('pointermove', (e) => { if (e.buttons) miniGo(e); });

// ---------------------------------------------------------------- scenario panel
function toggleDev() { $('dev').hidden = !$('dev').hidden; refreshDev(); }
$('devbtn').onclick = toggleDev; $('devbtn2').onclick = () => { document.body.classList.remove('menu'); toggleDev(); };
$('menubtn').onclick = () => document.body.classList.toggle('menu');
stage.addEventListener('pointerdown', () => document.body.classList.remove('menu'));
document.querySelectorAll<HTMLElement>('#tabs [data-tab]').forEach((b) => (b.onclick = () => { const t = b.dataset.tab!; if (sel) select(null); document.body.dataset.tab = document.body.dataset.tab === t ? '' : t; document.querySelectorAll('#tabs [data-tab]').forEach((x) => x.classList.toggle('on', (x as HTMLElement).dataset.tab === document.body.dataset.tab)); }));
$('dev').addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).dataset?.dev; if (!k) return; const w = world;
  if (k === 'rail0' || k === 'rail1') { const f = k === 'rail0' ? 0 : 1; scenario.holdRail(w, f, !w.dev.railHold[f]); }
  else if (k === 'block') scenario.blockBridge(w); else if (k === 'reopen') scenario.reopenBridge(w);
  else if (k === 'mortar0') scenario.emptyMortar(w, 0); else if (k === 'mortar1') scenario.emptyMortar(w, 1);
  else if (k.startsWith('wx-')) scenario.weather(w, k.slice(3) as any); else if (k === 'cut0') scenario.cutLine(w, 0); else if (k === 'cut1') scenario.cutLine(w, 1);
  else if (k === 'surge0') scenario.patientSurge(w, 0); else if (k === 'surge1') scenario.patientSurge(w, 1);
  refreshDev();
});
function refreshDev() {
  if ($('dev').hidden) return; const w = world;
  for (const f of [0, 1] as const) { const b = document.querySelector<HTMLElement>(`[data-dev="rail${f}"]`)!; b.textContent = `${w.dev.railHold[f] ? 'Release' : 'Hold'} ${FACTION_SHORT[f]} train`; b.classList.toggle('on', w.dev.railHold[f]); }
  let s = 'ledger audit     in system  used  lost  drift\n';
  for (const f of [0, 1] as const) for (const c of CARGO) { const tot = w.totalOf(f, c); const drift = tot - w.initial[f][c]; s += `${FACTION_SHORT[f].padEnd(8)}${c.padEnd(8)}${String(Math.round(tot)).padStart(9)}${String(Math.round(w.consumed[f][c])).padStart(6)}${String(Math.round(w.lost[f][c])).padStart(6)}${(Math.abs(drift) < 0.01 ? 'ok' : drift.toFixed(2)).padStart(7)}\n`; }
  s += `${w.ledger.length} ledger entries · t=${w.t.toFixed(0)}s · seed ${w.seed}`; $('audit').textContent = s;
}

// ---------------------------------------------------------------- main loop
function refreshHud() {
  const w = world; $('clock').textContent = clockStr(w.t); $('day').textContent = weatherLine(w.weather); $('clock').parentElement!.dataset.wx = weatherLine(w.weather).replace(/ · (dry roads|damp ground)$/, '');
  const z = R_.cam.zoom; $('scale').textContent = z < 0.8 ? 'campaign view' : z < 2.4 ? 'town view' : 'close view';
  const row = (f: 0 | 1) => { let fit = 0, hurt = 0, dead = 0; for (const s of w.soldiers) if (s.faction === f && s.squad >= 0) { if (s.status === 'dead') dead++; else if (s.status === 'fit') { if (s.where === 'field') fit++; } else hurt++; } return `<span class="fac f${f}">${FACTION_SHORT[f]}</span> <b>${fit}</b> in the line · <b>${hurt}</b> wounded · <b>${dead}</b> lost · holds <b>${w.map.landmarks.filter((L) => L.key_ && w.places[L.id].owner === f).length}</b> of ${w.map.landmarks.filter((L) => L.key_).length} key places`; };
  $('tally').innerHTML = row(0) + '<br>' + row(1);
  if (w.outcome && $('banner').hidden) { $('banner').hidden = false; $('banner').innerHTML = `${w.outcome.text}<small>The campaign goes on; keep watching, or restart.</small>`; setTimeout(() => ($('banner').hidden = true), 15000); }
}
let last = performance.now(), slowT = 0;
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  const pan = (380 * dt) / R_.cam.zoom; let moved = false;
  if (keys.has('a') || keys.has('arrowleft')) { R_.cam.x -= pan; moved = true; } if (keys.has('d') || keys.has('arrowright')) { R_.cam.x += pan; moved = true; }
  if (keys.has('w') || keys.has('arrowup')) { R_.cam.y -= pan; moved = true; } if (keys.has('s') || keys.has('arrowdown')) { R_.cam.y += pan; moved = true; }
  if (moved) { R_.follow = null; R_.clamp(); }
  if (!paused) { acc += dt * speed; let n = 0; while (acc >= DT && n < 14) { world.step(); acc -= DT; n++; } if (acc > DT) acc = DT; }
  R_.frame(Math.min(1, acc / DT), dt, paused);
  audio.update({ x: R_.cam.x, y: R_.cam.y, zoom: R_.cam.zoom, viewW: R_.viewW, viewH: R_.viewH }, world, R_.freshFx, paused, speed);
  slowT -= dt; if (slowT <= 0) { slowT = 0.25; refreshHud(); refreshInspector(); refreshFeed(); refreshNotes(); refreshMini(); refreshDev(); }
  requestAnimationFrame(frame);
}

(async () => {
  await R_.init(stage);
  // every visit is a different campaign unless a seed is asked for; nothing in any of them is arranged in advance
  const q = new URLSearchParams(location.search); const seed = +(q.get('seed') ?? 0) || randomSeed();
  pickSeed(seed); start(seed); if (q.has('dev')) toggleDev();
  requestAnimationFrame(frame);
})();

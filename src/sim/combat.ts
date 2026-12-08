import { lineUp, requestFire, shellOnLines } from './signals';
import { DT, TILE, type Faction, type Shell, type Site, type Soldier, type Squad } from './types';
import { R, type World } from './world';
import { sendReport } from './command';
import { damageCrossing, disable } from './vehicles';
import { inboundJobs } from './logistics';

const RUN = 15, WALK = 8.5, HURT = 5;
const RANGE = { rifle: 190, lmg: 235 };
export const MORTAR_RANGE = 560, MORTAR_MIN = 70;
let pathBudget = 0;
const placeTiles = new WeakMap<World, number[][]>();

function tilesOf(w: World, place: number): number[] {
  let all = placeTiles.get(w); if (!all) { all = []; placeTiles.set(w, all); }
  if (!all[place]) {
    const L = w.map.landmarks[place]; const out: number[] = []; const r = Math.ceil(L.r / TILE), cx = Math.floor(L.x / TILE), cy = Math.floor(L.y / TILE);
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) { if (x < 1 || y < 1 || x >= w.map.W - 1 || y >= w.map.H - 1) continue; if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue; const i = y * w.map.W + x; if (w.nav.passable(i) && w.nav.cost[i] < 2.5) out.push(i); }
    all[place] = out;
  }
  return all[place];
}

export function setGoal(w: World, s: Soldier, tile: number) { if (s.goalT !== tile) { s.goalT = tile; s.path = null; } }
function claim(w: World, s: Soldier, tile: number) { if (s.slot >= 0 && w.claims.get(s.slot) === s.id) w.claims.delete(s.slot); s.slot = tile; if (tile >= 0) w.claims.set(tile, s.id); }

/** Advance along the current path. Returns true once the goal tile is reached (or there is nowhere to go). */
export function moveAlong(w: World, s: Soldier, speed: number): boolean {
  const here = w.nav.tileOf(s.x, s.y);
  if (s.goalT < 0) return true;
  if (!s.path) {
    if (here === s.goalT) return true;
    if (pathBudget <= 0) return false; pathBudget--;
    s.path = w.nav.findPath(here, s.goalT); s.pathI = 0;
    if (!s.path) { s.goalT = -1; return true; }
  }
  if (s.pathI >= s.path.length) { s.path = null; return true; }
  const tgt = s.path[s.pathI]; const tx = w.nav.cx(tgt), ty = w.nav.cy(tgt); const dx = tx - s.x, dy = ty - s.y, d = Math.hypot(dx, dy);
  const sp = (speed / Math.pow(w.nav.cost[here] || 1, 0.7)) * DT;
  if (d <= sp) { s.x = tx; s.y = ty; s.pathI++; if (s.pathI >= s.path.length) { s.path = null; return true; } }
  else { s.x += (dx / d) * sp; s.y += (dy / d) * sp; s.face = Math.atan2(dy, dx); }
  s.lastMove = w.t; s.boundLeft -= sp;
  return false;
}

// ------------------------------------------------------------------ squads
export function setOrder(w: World, q: Squad, type: Squad['order']['type'], place: number, reason: string, other = -1, imp: 1 | 2 = 1) {
  if (place !== q.order.place) { q.dug = 0; q.digAcc = 0; }
  q.order = { type, place, reason, t: w.t, other }; q.slotT = -99; q.arrived = false; q.impractical = '';
  const L = w.map.landmarks[place];
  const verb = type === 'attack' ? 'ordered to attack' : type === 'hold' ? 'ordered to hold' : type === 'relieve' ? 'ordered to relieve the garrison of' : type === 'withdraw' ? 'falling back to' : 'ordered into reserve at';
  w.event('order', `${q.name} ${verb} ${L.name}. ${reason}`, q.cx, q.cy, { place, refs: [R('squad', q.id), R('place', place)], imp, faction: q.faction });
}

function assignSlots(w: World, q: Squad, fit: Soldier[], place: number, ang: number) {
  const L = w.map.landmarks[place]; const tiles = tilesOf(w, place); const W = w.map.W;
  const resting = q.order.type === 'reserve'; const ux = Math.cos(ang), uy = Math.sin(ang);
  const scored: { i: number; sc: number }[] = [];
  for (const i of tiles) {
    const o = w.claims.get(i); if (o !== undefined && w.soldiers[o].squad !== q.id) continue;
    const x = w.nav.cx(i), y = w.nav.cy(i); const cov = w.nav.coverToward(i, ang);
    const fwd = ((x - L.x) * ux + (y - L.y) * uy) / L.r; const dist = Math.hypot(x - L.x, y - L.y) / L.r;
    const sc = resting ? -dist + cov * 0.5 + ((i * 7919) % 13) * 0.02 : cov * 3 + fwd * 0.9 - dist * 0.5 + ((i * 7919) % 13) * 0.015;
    scored.push({ i, sc });
  }
  scored.sort((a, b) => b.sc - a.sc || a.i - b.i);
  const taken: number[] = [];
  const order = [...fit].sort((a, b) => a.id - b.id);
  for (const s of order) {
    if (s.task) continue;
    let pick = -1;
    for (const c of scored) { const cx = c.i % W, cy = (c.i / W) | 0; let ok = true; for (const t of taken) { if (Math.abs((t % W) - cx) < 2 && Math.abs(((t / W) | 0) - cy) < 2) { ok = false; break; } } if (ok) { pick = c.i; break; } }
    if (pick < 0) continue; taken.push(pick); claim(w, s, pick); setGoal(w, s, pick);
    s.boundLeft = w.rng.range(20, 60);
  }
  q.slotT = w.t;
}

/** Put every rifle squad into sensible positions before the clock starts: the campaign is already in motion. */
export function deploy(w: World) {
  for (const q of w.squads) {
    if (q.kind !== 'rifle') continue; const fit = w.fitMembers(q); if (!fit.length) continue; const f = q.faction; const L = w.map.landmarks[q.order.place];
    let best = -1, bd = 1e9; for (const a of L.adj) { if (w.places[a].owner === f) continue; const A = w.map.landmarks[a]; const d = Math.hypot(A.x - L.x, A.y - L.y); if (d < bd) { bd = d; best = a; } }
    if (best >= 0) { q.tx = w.map.landmarks[best].x; q.ty = w.map.landmarks[best].y; } else { q.tx = L.x + (f === 0 ? 200 : -200); q.ty = L.y; }
    const ang = Math.atan2(q.ty - L.y, q.tx - L.x); (q as any)._ang = ang; assignSlots(w, q, fit, q.order.place, ang);
    for (const s of fit) if (s.goalT >= 0) { s.x = s.px = w.nav.cx(s.goalT); s.y = s.py = w.nav.cy(s.goalT); s.face = ang; s.lastMove = -99; }
  }
}

export function stepSquads(w: World) {
  for (const q of w.squads) {
    if ((w.tick + q.id * 3) % 10 !== 0) continue;
    const fit = w.fitMembers(q); const f = q.faction;
    if (!fit.length) { q.posture = 'resting'; q.cohesion = 0; q.note = 'No fit men in the line.'; continue; }
    let cx = 0, cy = 0, sup = 0; for (const s of fit) { cx += s.x; cy += s.y; sup += s.supp; } q.cx = cx / fit.length; q.cy = cy / fit.length; sup /= fit.length;
    if (q.kind !== 'rifle') { q.cohesion = fit.length / q.nominal; continue; }
    q.known = q.known.filter((k) => w.t - k.t < 22 && w.soldiers[k.id].status === 'fit' && w.soldiers[k.id].where === 'field');
    const contact = w.t - q.contactT < 9;
    q.fatigue = Math.max(0, Math.min(1, q.fatigue + (contact ? 0.004 : q.order.type === 'reserve' ? -0.006 : -0.0015)));
    q.losses = q.losses.filter((t) => w.t - t < 70);
    const target = (fit.length / q.nominal) * 0.55 + 0.45 - sup * 0.35 - q.losses.length * 0.075 - q.fatigue * 0.15 - (q.hungry ? 0.06 : 0);
    q.cohesion = Math.max(0, Math.min(1, q.cohesion + (target - q.cohesion) * 0.2));
    // fieldworks: a section left alone on its position digs in, spending sandbags and wire from its dump
    if (q.order.type === 'hold' && q.arrived && !contact && fit.length >= 3 && q.dug < 1 && q.dump >= 0) {
      q.digAcc += (fit.length / 8) * (1 - 0.35 * w.weather.wet);
      if (q.digAcc >= 14) {
        const d = w.sites[q.dump];
        if (d.inv.stores >= 8 && w.places[d.place]?.owner !== 1 - f) {
          q.digAcc = 0; w.use(d, 'stores', 1, R('squad', q.id), `Sandbags and wire drawn by ${q.name}`); const before = q.dug; q.dug = Math.min(1, q.dug + 0.1);
          if (before < 0.5 && q.dug >= 0.5) w.hist(R('squad', q.id), `Weapon pits dug at ${w.map.landmarks[q.at].name}; sandbags going up.`);
          if (before < 1 && q.dug >= 1) { w.hist(R('squad', q.id), `Fully dug in at ${w.map.landmarks[q.at].name}.`); w.hist(R('place', q.at), `${q.name} has finished its fieldworks here.`, [R('squad', q.id)]); }
        } else q.digAcc = 10;
      }
    }
    // rations
    q.storesT -= 1; if (q.storesT <= 0) { q.storesT = 40; const d = w.sites[q.dump]; if (d.inv.stores >= 1 && w.places[d.place]?.owner !== 1 - f) { w.use(d, 'stores', 1, R('squad', q.id), `Rations drawn by ${q.name}`); q.hungry = false; } else q.hungry = true; }
    const L = w.map.landmarks[q.order.place];
    // where is the enemy?
    if (q.known.length) { let kx = 0, ky = 0; for (const k of q.known) { kx += k.x; ky += k.y; } q.tx = kx / q.known.length; q.ty = ky / q.known.length; }
    else { let best = -1, bd = 1e9; for (const a of L.adj) { if (w.places[a].owner === f && !w.places[a].contested) continue; const A = w.map.landmarks[a]; const d = Math.hypot(A.x - L.x, A.y - L.y); if (d < bd) { bd = d; best = a; } } if (best >= 0) { q.tx = w.map.landmarks[best].x; q.ty = w.map.landmarks[best].y; } else { q.tx = L.x + (f === 0 ? 200 : -200); q.ty = L.y; } }
    const ang = Math.atan2(q.ty - L.y, q.tx - L.x);
    const near = fit.filter((s) => Math.hypot(s.x - L.x, s.y - L.y) < L.r * 1.35).length;
    const arrived = near >= Math.ceil(fit.length * 0.6);
    if (arrived && !q.arrived) {
      q.arrived = true; q.at = q.order.place;
      if (q.order.type === 'relieve' && q.order.other >= 0) {
        const o = w.squads[q.order.other]; const rear = L.rear[f] >= 0 ? L.rear[f] : q.order.place;
        if (o.order.place === q.order.place && w.fitMembers(o).length) { setOrder(w, o, 'reserve', rear, `Relieved at ${L.name} by ${q.name}; resting and awaiting replacements.`, -1, 1); w.event('relief', `${q.name} has relieved ${o.name} at ${L.name}.`, L.x, L.y, { place: L.id, refs: [R('squad', q.id), R('squad', o.id)], imp: 2, faction: f }); }
        q.order = { type: 'hold', place: q.order.place, reason: `Took over ${L.name} from ${o.name}.`, t: w.t, other: -1 };
      } else if (q.order.type === 'withdraw') q.order = { type: 'hold', place: q.order.place, reason: `Holding ${L.name} after falling back. ${q.order.reason}`, t: w.t, other: -1 };
      else if (q.order.type === 'attack') w.event('assault', `${q.name} has reached ${L.name}.`, L.x, L.y, { place: L.id, refs: [R('squad', q.id)], imp: 1, faction: f });
    }
    // positions
    let da = Math.abs(ang - ((q as any)._ang ?? ang)); if (da > Math.PI) da = 2 * Math.PI - da;
    if (w.t - q.slotT > 30 || (da > 1.0 && w.t - q.slotT > 8) || q.slotT < 0) { (q as any)._ang = ang; assignSlots(w, q, fit, q.order.place, ang); }
    else for (const s of fit) if (!s.task && s.goalT < 0 && s.slot < 0) { assignSlots(w, q, fit, q.order.place, ang); break; }
    // ammunition
    let pouches = 0; for (const s of fit) pouches += s.ammo;
    const dump = w.sites[q.dump]; const dumpOk = w.places[dump.place]?.owner !== 1 - f;
    if (q.runner >= 0) { const r = w.soldiers[q.runner]; if (r.status !== 'fit' || r.task?.type !== 'runner') q.runner = -1; }
    if (q.reserveAmmo < 70 && q.runner < 0 && dumpOk && dump.inv.ammo >= 10 && fit.length >= 3) {
      const r = fit.filter((s) => s.role === 'rifle' && !s.task && s.act !== 'cover').sort((a, b) => a.id - b.id)[0];
      if (r) { q.runner = r.id; r.task = { type: 'runner', id: dump.id, phase: 0 }; claim(w, r, -1); r.path = null; setGoal(w, r, w.nav.nearestPassable(w.nav.tileOf(dump.x, dump.y + 10))); w.hist(R('soldier', r.id), `Sent back to ${dump.name} for ammunition.`, [R('site', dump.id)]); }
    }
    const low = pouches + q.reserveAmmo < fit.length * 12;
    // notes, posture, breaking point
    q.note = low ? (dump.inv.ammo < 10 ? `Short of ammunition: ${dump.name} is empty${inboundJobs(w, dump).length ? ', a lorry is on its way' : ' and nothing is on the road yet'}.` : 'Short of ammunition: a runner has gone to the dump.') : q.hungry ? `No rations left at ${dump.name}.` : '';
    q.posture = sup > 0.6 ? 'pinned' : contact ? 'engaged' : q.order.type === 'withdraw' ? 'withdrawing' : !q.arrived ? (q.order.type === 'attack' ? 'advancing' : 'moving') : q.order.type === 'reserve' ? 'resting' : 'holding';
    if (q.order.type === 'attack' && w.t - q.order.t > 15 && !q.impractical) {
      if (fit.length <= 3) q.impractical = `Cannot press the attack on ${L.name}: only ${fit.length} of ${q.nominal} men fit.`;
      else if (q.cohesion < 0.42) q.impractical = `Attack on ${L.name} has stalled: the squad is shaken and pinned.`;
      else if (low) q.impractical = `Cannot press the attack on ${L.name}: almost out of ammunition.`;
    }
    if (contact && q.order.type !== 'withdraw' && w.t - q.order.t > 45 && (q.cohesion < 0.27 || (fit.length <= 2 && q.nominal >= 6))) {
      const from = w.map.landmarks[q.at]; let rear = from.rear[f]; if (rear >= 0 && w.places[rear].owner === 1 - f) rear = -1;
      if (rear >= 0 && rear !== q.order.place) {
        const why = `Lost cohesion under fire at ${from.name} (${fit.length} of ${q.nominal} fit).`;
        setOrder(w, q, 'withdraw', rear, why, -1, 1); q.impractical = why;
        w.event('withdrew', `${q.name} withdrew from ${from.name} toward ${w.map.landmarks[rear].name}: ${fit.length} of ${q.nominal} men still fit, the rest wounded or shaken.`, q.cx, q.cy, { place: q.at, refs: [R('squad', q.id), R('place', q.at), R('place', rear)], imp: 2, faction: f });
        for (const s of fit) s.supp *= 0.5;
      }
    }
    // call for mortar support
    if (contact && q.known.length >= 2 && w.t - q.supportT > 75) {
      const m = w.sites.find((s) => s.kind === 'mortar' && s.faction === f);
      if (m && m.missions.length < 2 && w.places[m.place]?.owner !== 1 - f) {
        const k0 = q.known[0]; let mx = 0, my = 0, n = 0; for (const k of q.known) if (Math.hypot(k.x - k0.x, k.y - k0.y) < 60) { mx += k.x; my += k.y; n++; }
        mx /= n; my /= n; const dm = Math.hypot(mx - m.x, my - m.y);
        if (n >= 2 && Math.hypot(mx - q.cx, my - q.cy) > 55 && dm < MORTAR_RANGE && dm > MORTAR_MIN) {
          q.supportT = w.t; requestFire(w, q, m, { x: mx, y: my, rounds: 3, by: q.id, place: w.nearPlace(mx, my), t: w.t, kind: 'support' });
          w.hist(R('squad', q.id), `Asked ${m.name} for fire on ${w.map.landmarks[w.nearPlace(mx, my)].name}.`, [R('site', m.id)]);
        }
      }
    }
    if ((w.tick + q.id * 17) % 200 === 0) sendReport(w, q, fit.length);
  }
}

// ------------------------------------------------------------------ soldiers
export function wound(w: World, s: Soldier, by: Soldier | null, cause: 'fire' | 'mortar', fromPlace = -1) {
  if (s.status !== 'fit' || s.where !== 'field' || s.squad < 0) return;
  const r = w.rng.next(); const f = s.faction; const q = s.squad >= 0 ? w.squads[s.squad] : null;
  const dead = r < (cause === 'mortar' ? 0.24 : 0.17), serious = !dead && r < (cause === 'mortar' ? 0.66 : 0.52);
  claim(w, s, -1); s.path = null; s.goalT = -1; s.target = -1; s.supp = 0;
  if (s.carry > 0) { w.lose(f, 'ammo', s.carry); s.carry = 0; }
  if (s.task?.type === 'runner' && q) q.runner = -1;
  s.task = null; s.woundT = w.t;
  if (s.ammo > 0) { if (dead || !q) { w.lose(f, 'ammo', s.ammo); } else q.reserveAmmo += s.ammo; s.ammo = 0; s.mag = 0; }
  const place = w.placeAt(s.x, s.y); const where = place >= 0 ? `at ${w.map.landmarks[place].name}` : `near ${w.map.landmarks[w.nearPlace(s.x, s.y)].name}`;
  const how = cause === 'mortar' ? 'by a mortar round' : fromPlace >= 0 && fromPlace !== place ? `by fire from ${w.map.landmarks[fromPlace].name}` : 'by rifle fire';
  const refs = [R('soldier', s.id), ...(q ? [R('squad', q.id)] : [])];
  if (dead) { s.status = 'dead'; s.act = 'down'; w.stats.killed[f]++; if (by) by.kills++; w.event('killed', `${s.rank} ${s.name}${q ? ` (${q.name})` : ''} was killed ${where} ${how}.`, s.x, s.y, { place, refs, imp: 1, faction: f }); }
  else {
    s.status = serious ? 'serious' : 'light'; s.act = serious ? 'down' : 'walkwounded'; s.stabilised = false; s.bleed = w.rng.range(170, 300); w.stats.wounded[f]++;
    w.event('wounded', `${s.rank} ${s.name}${q ? ` (${q.name})` : ''} was ${serious ? 'badly wounded' : 'wounded'} ${where} ${how}.`, s.x, s.y, { place, refs, imp: 1, faction: f });
    if (serious && q) { const m = q.members.map((id) => w.soldiers[id]).find((m) => m.role === 'medic' && m.status === 'fit' && m.where === 'field' && !m.task); if (m) { m.task = { type: 'aid', id: s.id, phase: 0 }; claim(w, m, -1); setGoal(w, m, w.nav.tileOf(s.x, s.y)); } }
  }
  if (q) { q.losses.push(w.t); q.lastLossT = w.t; q.contactT = w.t; }
}

function nearestCcp(w: World, s: Soldier): Site | null {
  const q = s.squad >= 0 ? w.squads[s.squad] : null; if (q && q.ccp >= 0 && w.places[w.sites[q.ccp].place]?.owner !== 1 - s.faction) return w.sites[q.ccp];
  let best: Site | null = null, bd = 1e9; for (const c of w.sites) if (c.kind === 'ccp' && c.faction === s.faction && w.places[c.place]?.owner !== 1 - s.faction) { const d = Math.hypot(c.x - s.x, c.y - s.y); if (d < bd) { bd = d; best = c; } } return best;
}

function acquire(w: World, s: Soldier, q: Squad): number {
  const range = (s.role === 'lmg' ? RANGE.lmg : RANGE.rifle) * w.weather.vis; const gr = Math.ceil(range / 64); const gx = (s.x / 64) | 0, gy = (s.y / 64) | 0;
  const cand: { e: Soldier; d: number }[] = [];
  for (let y = Math.max(0, gy - gr); y <= Math.min(w.GH - 1, gy + gr); y++) for (let x = Math.max(0, gx - gr); x <= Math.min(w.GW - 1, gx + gr); x++) for (const id of w.sgrid[y * w.GW + x]) {
    const e = w.soldiers[id]; if (e.faction === s.faction || e.status !== 'fit' || e.role === 'bearer' || e.squad < 0) continue;
    const d = Math.hypot(e.x - s.x, e.y - s.y); if (d > range) continue; cand.push({ e, d });
  }
  if (!cand.length) return -1;
  cand.sort((a, b) => a.d - b.d || a.e.id - b.e.id);
  let best = -1, checks = 0;
  for (const c of cand) {
    if (checks >= 5) break; const e = c.e;
    const moving = w.t - e.lastMove < 0.8, fired = w.t - e.lastFire < 3.5;
    if (!(c.d < 48 || moving || fired || w.nav.coverAt(e.x, e.y, s.x, s.y) < 0.15)) continue;
    checks++; if (!w.nav.los(s.x, s.y, e.x, e.y)) continue;
    const k = q.known.find((k) => k.id === e.id); if (k) { k.x = e.x; k.y = e.y; k.t = w.t; } else q.known.push({ id: e.id, x: e.x, y: e.y, t: w.t });
    if (best < 0) best = e.id;
  }
  if (best >= 0) q.contactT = w.t;
  return best;
}

function fire(w: World, s: Soldier, q: Squad) {
  const e = w.soldiers[s.target]; if (!e || e.status !== 'fit' || e.where !== 'field') { s.target = -1; return; }
  const lmg = s.role === 'lmg'; const n = lmg ? 3 : 1;
  if (s.ammo < n) { const take = Math.min(lmg ? 60 : 20, q.reserveAmmo); if (take > 0) { q.reserveAmmo -= take; s.ammo += take; s.act = 'reload'; s.actT = 2.5; return; } s.act = 'watch'; return; }
  if (s.mag < n) { s.act = 'reload'; s.actT = lmg ? 4.2 : w.rng.range(2.2, 3.4); s.mag = lmg ? 30 : 5; return; }
  if (!w.nav.los(s.x, s.y, e.x, e.y)) { s.target = -1; s.act = 'watch'; return; } // he has gone behind something solid: no shot
  const dx = e.x - s.x, dy = e.y - s.y, dist = Math.hypot(dx, dy); const range = (lmg ? RANGE.lmg : RANGE.rifle) * (0.5 + 0.5 * w.weather.vis);
  s.face = Math.atan2(dy, dx); s.ammo -= n; s.mag -= n; w.consume(s.faction, 'ammo', n); w.stats.shots[s.faction] += n; s.lastFire = w.t;
  let cover = w.nav.coverAt(e.x, e.y, s.x, s.y); if (e.act === 'cover') cover = Math.min(0.85, Math.max(cover, 0.3) + 0.15); if (w.t - e.lastMove < 0.5) cover *= 0.35; else { const eq0 = e.squad >= 0 ? w.squads[e.squad] : null; if (eq0 && eq0.dug > 0.05 && eq0.arrived) cover = Math.max(cover, 0.22 + 0.4 * eq0.dug); }
  const rf = Math.max(0.15, Math.min(1, 1.15 - dist / range));
  const p = 0.05 * rf * (1 - cover) * (1 - cover * 0.3) * s.skill * (1 - 0.6 * Math.min(1, s.supp)) * (lmg ? 0.85 : 1);
  // A man keeping his head down behind something solid cannot be hit by rifle fire at all: he can only be kept there.
  // One who is up and shooting over it shows little more than his head.
  const still = w.t - e.lastMove >= 0.5, solid = still && cover >= 0.45;
  const hit = w.rng.chance(solid ? (e.act === 'cover' ? 0 : p * 0.4) : p);
  const mx = hit ? 0 : w.rng.range(-7, 7), my = hit ? 0 : w.rng.range(-7, 7);
  w.pushFx({ type: 'shot', x: s.x + Math.cos(s.face) * 4, y: s.y + Math.sin(s.face) * 4, x2: e.x + mx, y2: e.y + my, hit, faction: s.faction, heavy: lmg });
  const eq = e.squad >= 0 ? w.squads[e.squad] : null;
  if (eq) { eq.contactT = w.t; if (w.rng.chance(0.6) && !eq.known.some((k) => k.id === s.id)) eq.known.push({ id: s.id, x: s.x, y: s.y, t: w.t }); }
  if (hit) wound(w, e, s, 'fire', w.placeAt(s.x, s.y));
  else {
    e.supp = Math.min(1.4, e.supp + 0.14 * (lmg ? 1.8 : 1) * (1 - cover * 0.45));
    const gx = (e.x / 64) | 0, gy = (e.y / 64) | 0; const cell = w.sgrid[Math.min(w.GH - 1, gy) * w.GW + Math.min(w.GW - 1, gx)];
    for (const id of cell) { const o = w.soldiers[id]; if (o !== e && o.faction === e.faction && Math.abs(o.x - e.x) + Math.abs(o.y - e.y) < 26) o.supp = Math.min(1.4, o.supp + 0.05 * (lmg ? 1.8 : 1)); }
  }
  s.act = 'fire'; s.actT = 0.22; s.think = lmg ? w.rng.range(1.6, 3.2) : w.rng.range(3, 7.5) / s.skill;
}

export function stepSoldiers(w: World) {
  pathBudget = 6;
  for (const s of w.soldiers) {
    if (s.where !== 'field') continue;
    if (s.status === 'dead') { if (w.t - s.woundT > 160) s.where = 'grave'; continue; }
    if (s.supp > 0) s.supp = Math.max(0, s.supp - 0.11 * DT);
    if (s.status === 'serious') {
      if (s.act !== 'carried') s.act = 'down';
      s.bleed -= DT * (s.stabilised ? 0.25 : 1);
      if (s.bleed <= 0) dieOfWounds(w, s, 'before help could reach him');
      continue;
    }
    if (s.status === 'light') {
      const c = nearestCcp(w, s); if (!c) { s.act = 'down'; continue; }
      const goal = w.nav.nearestPassable(w.nav.tileOf(c.x, c.y)); setGoal(w, s, goal); s.act = 'walkwounded';
      if (moveAlong(w, s, HURT) && s.goalT < 0) { s.act = 'down'; continue; }
      if (Math.hypot(s.x - c.x, s.y - c.y) < 16) { s.where = 'ccp'; s.whereId = c.id; c.waiting.push(s.id); s.path = null; s.goalT = -1; s.act = 'none'; w.hist(R('soldier', s.id), `Walked back to ${c.name}; waiting for an ambulance.`, [R('site', c.id)]); }
      continue;
    }
    if (s.squad < 0) continue; // drivers, porters and orderlies: moved by the crews system
    if (s.role === 'bearer') continue; // moved by the medical system
    if (s.role === 'signaller') { if (s.supp > 0.8) s.act = 'cover'; else if (s.act === 'cover') s.act = 'wait'; continue; } // moved by the signals system
    const q = w.squads[s.squad];
    if (s.role === 'mortar') { if (s.supp > 0.7) s.act = 'cover'; continue; }
    // pinned?
    if (s.act === 'cover') { if (s.supp < 0.4 * s.nerve) s.act = 'watch'; else continue; }
    else if (s.supp > 0.82 * s.nerve && q.order.type !== 'withdraw') { s.act = 'cover'; continue; }
    if (s.task) { runTask(w, s, q); continue; }
    s.think -= DT;
    if (s.think <= 0 && s.act !== 'aim' && s.act !== 'reload' && s.act !== 'fire') { s.think = w.rng.range(0.35, 0.8); s.target = acquire(w, s, q); }
    if (s.act === 'reload') { s.actT -= DT; if (s.actT <= 0) s.act = 'watch'; continue; }
    if (s.act === 'aim') { s.actT -= DT; if (s.actT <= 0) fire(w, s, q); continue; }
    if (s.act === 'fire') { s.actT -= DT; if (s.actT <= 0) s.act = 'watch'; continue; }
    const here = w.nav.tileOf(s.x, s.y); const moving = s.goalT >= 0 && here !== s.goalT;
    const contact = w.t - q.contactT < 9;
    if (moving && s.pauseT <= 0) {
      const withdrawing = q.order.type === 'withdraw';
      if (s.boundLeft <= 0 && contact && !withdrawing) { s.pauseT = w.rng.range(0.8, 3.2) + s.supp * 2.5; s.boundLeft = w.rng.range(28, 72); s.act = 'watch'; continue; }
      const done = moveAlong(w, s, contact || q.order.type === 'attack' || withdrawing ? RUN : WALK);
      s.act = done ? 'watch' : contact || withdrawing || q.order.type === 'attack' ? 'run' : 'move';
      continue;
    }
    if (s.pauseT > 0) s.pauseT -= DT;
    if (s.target >= 0 && q.order.type !== 'withdraw') {
      const e = w.soldiers[s.target]; if (e.status !== 'fit' || e.where !== 'field') { s.target = -1; continue; }
      s.face = Math.atan2(e.y - s.y, e.x - s.x); s.act = 'aim'; s.actT = w.rng.range(0.5, 1.5) / s.skill + s.supp * 1.2;
    } else {
      if (s.ammo < (s.role === 'lmg' ? 30 : 10) && q.reserveAmmo > 0 && !contact) { const take = Math.min(s.role === 'lmg' ? 60 : 25, q.reserveAmmo); q.reserveAmmo -= take; s.ammo += take; }
      const ta = Math.atan2(q.ty - s.y, q.tx - s.x); s.face += Math.max(-0.1, Math.min(0.1, Math.atan2(Math.sin(ta - s.face), Math.cos(ta - s.face))));
      s.act = !contact && (q.order.type === 'reserve' || (w.t - q.contactT > 40 && (s.id * 31 + ((w.t / 20) | 0)) % 5 === 0)) ? 'rest' : 'watch';
    }
  }
}

function runTask(w: World, s: Soldier, q: Squad) {
  const tk = s.task!;
  if (tk.type === 'join') {
    const L = w.map.landmarks[q.order.place]; if (s.goalT < 0) setGoal(w, s, w.nav.nearestPassable(w.nav.tileOf(q.cx, q.cy)));
    s.act = 'move'; const done = moveAlong(w, s, WALK * 1.2);
    if (done || Math.hypot(s.x - q.cx, s.y - q.cy) < 34 || Math.hypot(s.x - L.x, s.y - L.y) < L.r * 0.8) {
      s.task = null; s.goalT = -1; s.path = null; q.slotT = -99; s.act = 'watch';
      w.event('rejoined', `${s.rank} ${s.name} joined ${q.name} at ${w.map.landmarks[w.nearPlace(s.x, s.y)].name}.`, s.x, s.y, { refs: [R('soldier', s.id), R('squad', q.id)], imp: 1, faction: s.faction });
    }
  } else if (tk.type === 'runner') {
    const d = w.sites[tk.id]; s.act = 'run';
    if (tk.phase === 0) {
      if (moveAlong(w, s, RUN * 0.9) || Math.hypot(s.x - d.x, s.y - d.y) < 14) {
        const take = Math.min(90, Math.floor(d.inv.ammo));
        if (take > 0 && w.places[d.place]?.owner !== 1 - s.faction) { w.move('ammo', take, R('site', d.id), R('soldier', s.id), R('soldier', s.id), `Drawn from ${d.name} by ${s.rank} ${s.name} for ${q.name}`); d.activity = w.t; }
        tk.phase = 1; s.path = null; setGoal(w, s, w.nav.nearestPassable(w.nav.tileOf(q.cx, q.cy)));
      }
    } else {
      setGoal(w, s, w.nav.nearestPassable(w.nav.tileOf(q.cx, q.cy)));
      if (Math.hypot(s.x - q.cx, s.y - q.cy) < 22 || (moveAlong(w, s, RUN * 0.8) && Math.hypot(s.x - q.cx, s.y - q.cy) < 60)) {
        if (s.carry > 0) { const n = s.carry; w.move('ammo', n, R('soldier', s.id), R('squad', q.id), R('soldier', s.id), `Carried up to ${q.name} from ${d.name}`); w.event('ammo-up', `${s.rank} ${s.name} brought ${n} rounds up to ${q.name} from ${d.name}.`, s.x, s.y, { refs: [R('soldier', s.id), R('squad', q.id), R('site', d.id)], imp: 1, faction: s.faction }); }
        s.task = null; q.runner = -1; s.goalT = -1; s.path = null; q.slotT = -99; s.act = 'watch';
      }
    }
  } else if (tk.type === 'aid') {
    const c = w.soldiers[tk.id];
    if (c.status !== 'serious' || c.where !== 'field' || c.act === 'carried') { s.task = null; s.goalT = -1; q.slotT = -99; return; }
    if (Math.hypot(c.x - s.x, c.y - s.y) > 11) { setGoal(w, s, w.nav.tileOf(c.x, c.y)); s.act = 'run'; if (moveAlong(w, s, RUN) && s.goalT < 0) { s.task = null; } tk.phase = 0; }
    else { s.act = 'aid'; s.face = Math.atan2(c.y - s.y, c.x - s.x); tk.phase += DT; if (tk.phase >= 6) { c.stabilised = true; w.hist(R('soldier', c.id), `Dressed and steadied by ${s.rank} ${s.name}; waiting for stretcher bearers.`, [R('soldier', s.id)]); s.task = null; s.goalT = -1; q.slotT = -99; } }
  }
}

export function dieOfWounds(w: World, s: Soldier, how: string) {
  const loc = s.where === 'field' ? w.map.landmarks[w.nearPlace(s.x, s.y)].name : w.sites[s.whereId]?.name ?? 'the rear';
  s.status = 'dead'; s.act = 'down'; s.woundT = w.t; w.stats.killed[s.faction]++;
  const p = w.soldierPos(s);
  w.event('died', `${s.rank} ${s.name} died of wounds at ${loc} ${how}.`, p.x, p.y, { refs: [R('soldier', s.id), ...(s.squad >= 0 ? [R('squad', s.squad)] : [])], imp: s.where === 'field' ? 1 : 2, faction: s.faction });
  if (s.where !== 'field') { s.where = 'grave'; }
}

// ------------------------------------------------------------------ mortars
export function stepMortars(w: World) {
  for (const m of w.sites) {
    if (m.kind !== 'mortar') continue;
    const f = m.faction; const sq = w.squads[m.squad]; const crew = w.fitMembers(sq);
    const overrun = w.places[m.place].owner === 1 - f;
    const ready = crew.length > 0 && !overrun && !crew.some((c) => c.act === 'cover');
    m.missions = m.missions.filter((mi) => w.t - mi.t < 50); if (w.tick % 10 === 0 && m.fix > 0) m.fix = Math.max(0, m.fix - 0.0025);
    // standing harassing-fire plan against the enemy's main crossing or forward key position
    m.harassT -= DT;
    if (m.harassT <= 0) {
      m.harassT = w.rng.range(150, 250);
      if (ready && !m.missions.length && m.inv.mortar >= 12) {
        let tx = 0, ty = 0, name = '', place = -1;
        const stone = w.crossings.find((c) => c.key === 'stone')!; const sp = w.pos(R('crossing', stone.id)); const own = w.ctlAt(sp.x, sp.y) * (f === 0 ? 1 : -1);
        if (own < -0.3 && Math.hypot(sp.x - m.x, sp.y - m.y) < MORTAR_RANGE) { tx = sp.x + w.rng.range(-26, 26); ty = sp.y; name = stone.name; place = stone.place; }
        else { let bd = 1e9; for (const L of w.map.landmarks) { if (w.places[L.id].owner !== 1 - f || L.sector !== 'town') continue; const d = Math.hypot(L.x - m.x, L.y - m.y); if (d < MORTAR_RANGE && d > MORTAR_MIN + 60 && d < bd) { bd = d; tx = L.x; ty = L.y; name = L.name; place = L.id; } } }
        if (name) { m.missions.push({ x: tx, y: ty, rounds: 2, by: -1, place, t: w.t, kind: 'harass' }); }
      }
    }
    if (m.mstate === 'waiting-ammo') {
      if (m.inv.mortar >= 1) { m.mstate = 'idle'; w.event('mortar-back', `${m.name} has rounds again after ${Math.max(1, Math.round(((w.t - m.dryT) * 6) / 60))} minutes of silence.`, m.x, m.y, { place: m.place, refs: [R('site', m.id), R('squad', sq.id)], imp: 2, faction: f }); m.dryT = -1; }
    } else if (m.inv.mortar < 1 && m.mstate === 'idle') {
      m.mstate = 'waiting-ammo'; m.dryT = w.t; const jobs = inboundJobs(w, m);
      w.event('mortar-dry', `${m.name} has fired its last round and fallen silent. ${jobs.length ? `${jobs[0].name} is carrying ${Math.round(jobs[0].job!.phase === 'toDest' ? jobs[0].cargo.mortar : jobs[0].job!.manifest.mortar)} rounds toward it.` : 'No delivery is on the road yet.'}`, m.x, m.y, { place: m.place, refs: [R('site', m.id), R('squad', sq.id), ...jobs.slice(0, 1).map((j) => R('vehicle', j.id))], imp: 2, faction: f });
    }
    if (m.mstate === 'idle' && ready && m.missions.length) {
      const mi = m.missions[0]; m.mstate = 'laying'; m.mtimer = 5;
      const L = w.map.landmarks[w.nearPlace(mi.x, mi.y)];
      if (mi.kind !== 'counter') w.event('mortar-fire', mi.kind === 'support' ? `${m.name} is firing on ${L.name} in support of ${w.squads[mi.by].name}.` : `${m.name} is dropping harassing fire on ${mi.place >= 0 && w.crossings.some((c) => c.place === mi.place && Math.hypot(w.pos(R('crossing', c.id)).x - mi.x, w.pos(R('crossing', c.id)).y - mi.y) < 40) ? 'the ' + w.crossings.find((c) => c.place === mi.place)!.name : L.name}.`, mi.x, mi.y, { place: L.id, refs: [R('site', m.id), ...(mi.by >= 0 ? [R('squad', mi.by)] : [])], imp: 1, faction: f });
    } else if (m.mstate === 'laying' || m.mstate === 'loading') {
      if (!ready) { m.mstate = 'idle'; }
      else {
        m.mtimer -= DT;
        if (m.mtimer <= 0) {
          if (m.mstate === 'laying') { m.mstate = 'loading'; m.mtimer = 3.2; }
          else {
            const mi = m.missions[0];
            if (!mi) m.mstate = 'idle';
            else if (m.inv.mortar < 1) m.mstate = 'idle';
            else {
              m.inv.mortar -= 1; w.consume(f, 'mortar', 1); m.fired++; m.lastFireT = w.t; w.stats.mortars[f]++; m.activity = w.t;
              const a = w.rng.range(0, 6.283), r = Math.abs(w.rng.range(-1, 1) + w.rng.range(-1, 1)) * 13 * (mi.kind === 'counter' ? 1.5 : 1) * (1 + (1 - w.weather.vis) * 1.3);
              const x1 = mi.x + Math.cos(a) * r, y1 = mi.y + Math.sin(a) * r; const d = Math.hypot(x1 - m.cx, y1 - m.cy);
              w.shells.push({ x0: m.cx, y0: m.cy, x1, y1, t0: w.t, t1: w.t + 3.2 + d / 170, faction: f, site: m.id, by: mi.by });
              w.pushFx({ type: 'launch', x: m.cx, y: m.cy, faction: f });
              // every round gives the other side's listening post a bearing on this pit
              m.fix = Math.min(1.2, m.fix + w.srng.range(0.05, 0.13) * (w.weather.kind === 'rain' ? 0.7 : 1));
              const em = w.sites.find((x) => x.kind === 'mortar' && x.faction === 1 - f);
              if (em && m.fix >= 1 && em.inv.mortar >= 9 && em.missions.length < 2 && Math.hypot(em.x - m.cx, em.y - m.cy) < MORTAR_RANGE && w.fitMembers(w.squads[em.squad]).length) {
                m.fix = 0.25; em.missions.unshift({ x: m.cx, y: m.cy, rounds: 3, by: -1, place: m.place, t: w.t, kind: 'counter' }); if (em.mstate === 'laying' || em.mstate === 'loading') em.missions.splice(1, 0, em.missions.shift()!);
                w.event('counter-battery', `${em.name} has fixed ${m.name} by the sound of its firing and is laying on to it.`, m.cx, m.cy, { place: m.place, refs: [R('site', em.id), R('site', m.id)], imp: 2, faction: (1 - f) as Faction });
                w.hist(R('site', m.id), `Located by the enemy's listening post. Expect incoming fire.`, [R('site', em.id)]);
              }
              mi.rounds--; if (mi.rounds <= 0) { m.missions.shift(); m.mstate = 'idle'; } else { m.mtimer = 4.2; }
            }
          }
        }
      }
    }
    for (const c of sq.members) { const s = w.soldiers[c]; if (s.status !== 'fit' || s.where !== 'field' || s.act === 'cover') continue; s.act = m.mstate === 'laying' || m.mstate === 'loading' ? 'crew' : m.mstate === 'waiting-ammo' ? 'wait' : 'watch'; if (m.missions[0]) s.face = Math.atan2(m.missions[0].y - s.y, m.missions[0].x - s.x); }
  }
  for (let i = w.shells.length - 1; i >= 0; i--) if (w.t >= w.shells[i].t1) { impact(w, w.shells[i]); w.shells.splice(i, 1); }
}

function impact(w: World, sh: Shell) {
  const { x1: x, y1: y } = sh; w.pushFx({ type: 'impact', x, y, faction: sh.faction }); shellOnLines(w, x, y);
  const gx = (x / 64) | 0, gy = (y / 64) | 0;
  for (let cy = Math.max(0, gy - 1); cy <= Math.min(w.GH - 1, gy + 1); cy++) for (let cx = Math.max(0, gx - 1); cx <= Math.min(w.GW - 1, gx + 1); cx++) for (const id of [...w.sgrid[cy * w.GW + cx]]) {
    const s = w.soldiers[id]; if (s.status !== 'fit' || s.where !== 'field') continue; const d = Math.hypot(s.x - x, s.y - y); if (d > 38) continue;
    s.supp = Math.min(1.5, s.supp + 0.95 * (1 - d / 40));
    if (s.squad >= 0) w.squads[s.squad].contactT = w.t;
    if (d < 15) { const cover = w.nav.coverAt(s.x, s.y, x, y); const dg = s.squad >= 0 && w.squads[s.squad].arrived ? w.squads[s.squad].dug : 0; const down = cover >= 0.45 && (s.act === 'cover' || dg >= 0.5) && d > 5 ? 0.25 : 1; if (w.rng.chance(down * (0.34 * (1 - d / 15) * (1 - cover * 0.6) + 0.04) * (1 - 0.45 * dg))) wound(w, s, null, 'mortar'); }
  }
  for (const v of w.vehicles) { if (v.state === 'disabled') continue; const d = Math.hypot(v.x - x, v.y - y); if (d < 13 && w.rng.chance(0.65)) disable(w, v, 'hit'); }
  for (const c of w.crossings) { if (c.kind !== 'bridge') continue; const p = w.pos(R('crossing', c.id)); if (Math.abs(p.y - y) < 9 && Math.abs(p.x - x) < 30 && w.rng.chance(0.3)) damageCrossing(w, c, 'mortar fire'); }
}

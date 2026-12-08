import { DT, type Faction, type Site, type Soldier } from './types';
import { R, type World } from './world';
import { dieOfWounds, moveAlong, setGoal } from './combat';

const litter = new WeakMap<World, Map<number, number>>(); // casualty id -> ccp id, so two teams never go for the same man
function litters(w: World) { let m = litter.get(w); if (!m) { m = new Map(); litter.set(w, m); } return m; }

export function stepMedical(w: World) {
  const lit = litters(w);
  for (const c of w.sites) {
    if (c.kind === 'ccp') stepCcp(w, c, lit);
    else if (c.kind === 'hospital') stepHospital(w, c);
  }
}

function stepCcp(w: World, c: Site, lit: Map<number, number>) {
  const overrun = w.places[c.place].owner === 1 - c.faction;
  // men lying at the aid post are looked after, but a bad wound still needs a hospital
  for (let i = c.waiting.length - 1; i >= 0; i--) { const s = w.soldiers[c.waiting[i]]; if (s.status === 'serious') { s.bleed -= DT * 0.3; if (s.bleed <= 0) { c.waiting.splice(i, 1); dieOfWounds(w, s, 'while waiting for an ambulance'); } } }
  for (let ti = 0; ti < c.teams.length; ti++) {
    const tm = c.teams[ti]; const a = w.soldiers[tm.a], b = w.soldiers[tm.b];
    const ok = a.status === 'fit' && b.status === 'fit' && a.where === 'field' && b.where === 'field';
    if (!ok) { if (tm.patient >= 0) { const p = w.soldiers[tm.patient]; if (p.act === 'carried') p.act = 'down'; lit.delete(tm.patient); tm.patient = -1; } tm.state = 'idle'; continue; }
    const post = (s: Soldier, k: number) => w.nav.nearestPassable(w.nav.tileOf(c.x + 6 + ti * 8, c.y + 6 + k * 6));
    if (tm.state === 'idle') {
      a.act = b.act = 'wait';
      if (overrun || (w.tick + c.id * 5 + ti) % 10 !== 0) continue;
      let best: Soldier | null = null, bd = 520;
      for (const s of w.soldiers) {
        if (s.faction !== c.faction || s.status !== 'serious' || s.where !== 'field' || s.act === 'carried' || lit.has(s.id)) continue;
        const d = Math.hypot(s.x - c.x, s.y - c.y) - (s.stabilised ? 40 : 0); if (d < bd) { bd = d; best = s; }
      }
      if (best) {
        tm.patient = best.id; tm.state = 'out'; lit.set(best.id, c.id);
        const g = w.nav.nearestPassable(w.nav.tileOf(best.x, best.y)); a.path = b.path = null; setGoal(w, a, g); setGoal(w, b, g); a.goalT = b.goalT = g;
        w.hist(R('soldier', best.id), `Stretcher bearers ${a.name} and ${b.name} set out from ${c.name} to fetch him.`, [R('soldier', a.id), R('soldier', b.id), R('site', c.id)]);
      }
    } else if (tm.state === 'out') {
      const p = w.soldiers[tm.patient];
      if (p.status !== 'serious' || p.where !== 'field') { lit.delete(tm.patient); tm.patient = -1; tm.state = 'return'; a.path = b.path = null; continue; }
      a.act = b.act = 'run'; const da = moveAlong(w, a, 13), db = moveAlong(w, b, 13);
      if ((da && db) || (Math.hypot(a.x - p.x, a.y - p.y) < 12 && Math.hypot(b.x - p.x, b.y - p.y) < 14)) {
        if (a.goalT < 0 && Math.hypot(a.x - p.x, a.y - p.y) > 30) { lit.delete(tm.patient); tm.patient = -1; tm.state = 'return'; continue; } // could not reach him
        p.act = 'carried'; tm.state = 'back'; const g = w.nav.nearestPassable(w.nav.tileOf(c.x, c.y + 4)); a.path = b.path = null; a.goalT = b.goalT = -1; setGoal(w, a, g);
      }
    } else if (tm.state === 'back') {
      const p = w.soldiers[tm.patient];
      if (p.status !== 'serious') { lit.delete(tm.patient); tm.patient = -1; tm.state = 'return'; continue; }
      a.act = b.act = 'carry'; const done = moveAlong(w, a, 7.5);
      const fx = Math.cos(a.face), fy = Math.sin(a.face); p.x = a.x - fx * 4; p.y = a.y - fy * 4; b.x = a.x - fx * 8; b.y = a.y - fy * 8; b.face = a.face; b.lastMove = w.t;
      if (done || Math.hypot(a.x - c.x, a.y - c.y) < 12) {
        p.where = 'ccp'; p.whereId = c.id; p.act = 'none'; c.waiting.push(p.id); lit.delete(p.id); tm.patient = -1; tm.state = 'return'; a.path = b.path = null; c.activity = w.t;
        w.hist(R('soldier', p.id), `Carried in to ${c.name} by ${a.name} and ${b.name}; waiting for an ambulance.`, [R('site', c.id)]);
        if (c.waiting.length >= 4) w.event('ccp-busy', `${c.waiting.length} casualties are now waiting at ${c.name}.`, c.x, c.y, { place: c.place, refs: [R('site', c.id)], imp: 2, faction: c.faction });
      }
    } else {
      a.act = b.act = 'move'; setGoal(w, a, post(a, 0)); setGoal(w, b, post(b, 1));
      const da = moveAlong(w, a, 8.5), db = moveAlong(w, b, 8.5); if (da && db) { tm.state = 'idle'; a.goalT = b.goalT = -1; }
    }
  }
}

function stepHospital(w: World, h: Site) {
  // intake: the worst cases go to a bed first
  for (let i = h.intake.length - 1; i >= 0; i--) { const s = w.soldiers[h.intake[i]]; if (s.status === 'serious') { s.bleed -= DT * 0.45; if (s.bleed <= 0) { h.intake.splice(i, 1); dieOfWounds(w, s, 'in the intake queue, before a bed came free'); } } }
  h.admitT -= DT;
  if (h.intake.length && h.wards.length < h.beds && h.admitT <= 0) {
    h.intake.sort((a, b) => (w.soldiers[a].status === 'serious' ? 0 : 1) - (w.soldiers[b].status === 'serious' ? 0 : 1));
    const id = h.intake.shift()!; const s = w.soldiers[id]; s.where = 'bed'; h.admitT = 2.6; h.activity = w.t;
    h.wards.push({ sid: id, prog: 0, need: s.status === 'serious' ? w.rng.range(120, 170) : w.rng.range(55, 85) });
    w.hist(R('soldier', id), `Given a bed at ${h.name}.`, [R('site', h.id)]);
    if (h.wards.length === h.beds) { h.fullT = w.t; h.strained = true; w.event('hosp-full', `${h.name} has taken its last free bed: all ${h.beds} are occupied${h.intake.length ? ` and ${h.intake.length} more are waiting` : ''}.`, h.x, h.y, { place: h.place, refs: [R('site', h.id), R('soldier', id)], imp: 2, faction: h.faction }); }
  }
  if (h.strained && h.beds - h.wards.length >= 3 && !h.intake.length) h.strained = false;
  const med = h.inv.medical >= 1;
  if (!med && h.wards.length && h.medAcc >= 0) { h.medAcc = -1; w.event('hosp-short', `${h.name} has run out of medical supplies. Treatment has slowed to a crawl.`, h.x, h.y, { place: h.place, refs: [R('site', h.id)], imp: 2, faction: h.faction }); }
  if (med && h.medAcc < 0) h.medAcc = 0;
  for (let i = h.wards.length - 1; i >= 0; i--) {
    const wd = h.wards[i]; const rate = (i < h.staff ? 1 : 0.3) * (med ? 1 : 0.2); wd.prog += rate * DT;
    if (med) { h.medAcc += rate * DT; if (h.medAcc >= 80) { h.medAcc -= 80; w.use(h, 'medical', 1, null, 'Used on the wards'); } }
    if (wd.prog >= wd.need) {
      h.wards.splice(i, 1); const s = w.soldiers[wd.sid];
      if (s.status === 'serious' && w.rng.chance(0.55)) {
        s.where = 'evacuated'; s.act = 'none';
        w.event('evacuated', `${s.rank} ${s.name} was sent down the line from ${h.name}; his campaign is over.`, h.x, h.y, { refs: [R('soldier', s.id), R('site', h.id)], imp: 1, faction: h.faction });
      } else {
        s.status = 'fit'; s.stabilised = false; s.where = 'pool'; s.whereId = h.id; h.pool.push(s.id); s.supp = 0;
        w.event('discharged', `${s.rank} ${s.name} was discharged fit from ${h.name} and is waiting for transport back to ${s.squad >= 0 ? w.squads[s.squad].name : 'a unit'}.`, h.x, h.y, { refs: [R('soldier', s.id), R('site', h.id)], imp: 1, faction: h.faction });
      }
    }
  }
}

/** Scenario helper: a convoy of casualties from a neighbouring sector arrives at a hospital's intake. */
export function surge(w: World, h: Site, n: number) {
  for (let i = 0; i < n; i++) {
    const s = w.addSoldier(h.faction as Faction, -1, 'rifle', h.x, h.y); s.ammo = 0; s.mag = 0;
    s.status = i % 3 === 0 ? 'serious' : 'light'; s.bleed = 400; s.stabilised = true; s.woundT = w.t; s.where = 'intake'; s.whereId = h.id; s.act = 'none'; h.intake.push(s.id);
    s.hist.push({ t: w.t, text: `Brought in to ${h.name} with a convoy of wounded from the neighbouring sector.`, refs: [R('site', h.id)] });
  }
  w.event('surge', `A convoy from the neighbouring sector has left ${n} wounded at ${h.name}.`, h.x, h.y, { place: h.place, refs: [R('site', h.id)], imp: 2, faction: h.faction });
}

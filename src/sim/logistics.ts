import { CARGO, CARGO_LABEL, CARGO_UNIT, CARGO_W, DT, emptyStock, stockWeight, type Cargo, type Faction, type Site, type Soldier, type Stock, type Train, type Vehicle } from './types';
import { R, clockStr, type World } from './world';
import { dock, freeBay, planRoute, restore, sendTo, sendToNode } from './vehicles';

const TRAIN_CAP = 460;
export const describe = (s: Stock): string => CARGO.filter((c) => s[c] > 0.5).map((c) => `${Math.round(s[c])} ${c === 'mortar' ? 'mortar rounds' : c === 'ammo' ? 'rds rifle ammunition' : `${CARGO_UNIT[c]} ${CARGO_LABEL[c]}`}`).join(', ') || 'nothing';

// ------------------------------------------------------------------ trains
function railhead(w: World, f: Faction): Site { return w.sites.find((s) => s.kind === 'railhead' && s.faction === f)!; }
function source(w: World, f: Faction): Site { return w.sites.find((s) => s.kind === 'source' && s.faction === f)!; }
function fieldHospitals(w: World, f: Faction): Site[] { return w.sites.filter((s) => s.kind === 'hospital' && s.faction === f); }

function loadTrain(w: World, tr: Train, frac = 1) {
  const f = tr.faction, rh = railhead(w, f), src = source(w, f);
  const want = emptyStock(); let wt = 0;
  for (const c of CARGO) { want[c] = Math.max(rh.want[c] * 0.25, rh.want[c] - rh.inv[c]) * frac; wt += want[c] * CARGO_W[c]; }
  const k = Math.min(1, (TRAIN_CAP * frac) / Math.max(1, wt));
  tr.wagons = [{ cargo: 'loco', load: 1, cap: 1 }];
  for (const c of CARGO) {
    const q = Math.floor(Math.min(want[c] * k, src.inv[c])); if (q <= 0) continue;
    w.move(c, q, R('site', src.id), R('train', tr.id), null, `Loaded aboard ${tr.name} at the rear depot`);
    const n = Math.max(1, Math.round((q * CARGO_W[c]) / 90)); for (let i = 0; i < n; i++) tr.wagons.push({ cargo: c, load: q / n, cap: q / n });
  }
  // replacements ride in the last coach if the faction is short of men
  let short = 0; for (const q of w.squads) if (q.faction === f && q.kind === 'rifle') short += Math.max(0, q.nominal - q.members.filter((id) => { const s = w.soldiers[id]; return s.status !== 'dead' && s.where !== 'evacuated'; }).length);
  const waiting = w.sites.reduce((a, s) => a + (s.faction === f ? s.pool.filter((id) => w.soldiers[id].squad < 0).length : 0), 0);
  const n = Math.max(0, Math.min(8, short - waiting));
  for (let i = 0; i < n; i++) { const s = w.addSoldier(f, -1, 'rifle', tr.x, tr.y); s.where = 'train'; s.whereId = tr.id; s.act = 'none'; s.ammo = 0; s.mag = 0; s.hist.push({ t: w.t, text: `Posted to the front as a replacement aboard ${tr.name}.`, refs: [R('train', tr.id)] }); tr.passengers.push(s.id); }
  if (n) tr.wagons.push({ cargo: 'troops', load: n, cap: n });
}
export function makeTrain(w: World, f: Faction, name: string, s0: number, state: Train['state']): Train {
  const line = w.map.rails[f];
  const tr: Train = { id: w.trains.length, name, faction: f, s: 0, speed: 0, x: 0, y: line.pts[0].y, px: 0, py: line.pts[0].y, state, cargo: emptyStock(), passengers: [], wagons: [], timer: 0, trip: 1, hist: [], unloadAcc: 0, bell: 0 };
  w.trains.push(tr);
  if (state === 'unloading') { tr.s = line.stopS; loadTrain(w, tr, 0.55); } else { tr.s = s0; tr.speed = 40; loadTrain(w, tr, 1); }
  tr.x = tr.px = line.pts[0].x + line.dir * tr.s;
  return tr;
}
export function stepTrains(w: World) {
  for (const tr of w.trains) {
    const line = w.map.rails[tr.faction], rh = railhead(w, tr.faction);
    switch (tr.state) {
      case 'offmap':
        tr.timer -= DT;
        if (tr.timer <= 0 && !w.dev.railHold[tr.faction]) { tr.trip++; tr.s = 0; tr.speed = 40; loadTrain(w, tr); tr.state = 'inbound'; w.pushFx({ type: 'whistle', x: line.pts[0].x + line.dir * 170, y: line.pts[0].y });
          w.event('train-in', `${tr.name} has left the rear depot for ${rh.name} with ${describe(tr.cargo)}${tr.passengers.length ? ` and ${tr.passengers.length} replacement${tr.passengers.length === 1 ? '' : 's'}` : ''}.`, rh.x, rh.y, { refs: [R('train', tr.id), R('site', rh.id)], imp: 1, faction: tr.faction }); }
        break;
      case 'inbound': case 'held': {
        const hold = w.dev.railHold[tr.faction] && tr.s <= line.signalS + 1;
        const target = hold ? line.signalS : line.stopS; const room = target - tr.s;
        const vmax = Math.min(46, Math.sqrt(Math.max(0, room) * 14) + 3);
        tr.speed = room <= 0.2 ? 0 : Math.min(vmax, tr.speed + 10 * DT); tr.s = Math.min(target, tr.s + tr.speed * DT);
        if (hold && room <= 0.2 && tr.state !== 'held') { tr.state = 'held'; w.event('train-held', `${tr.name} is held at the signal outside ${rh.name}. Nothing will reach the railhead until the line is cleared.`, tr.x, tr.y, { refs: [R('train', tr.id), R('site', rh.id)], imp: 2, faction: tr.faction }); }
        if (!hold && tr.state === 'held') { tr.state = 'inbound'; w.event('train-go', `${tr.name} has the signal and is moving up to ${rh.name}.`, tr.x, tr.y, { refs: [R('train', tr.id)], imp: 1, faction: tr.faction }); w.pushFx({ type: 'whistle', x: tr.x, y: tr.y }); }
        if (!hold && tr.s >= line.stopS - 0.2) {
          tr.state = 'unloading'; tr.speed = 0; tr.timer = 5;
          w.event('train-arrive', `${tr.name} has pulled in at ${rh.name} carrying ${describe(tr.cargo)}${tr.passengers.length ? ` and ${tr.passengers.length} replacements` : ''}.`, rh.x, rh.y, { place: rh.place, refs: [R('train', tr.id), R('site', rh.id)], imp: 2, faction: tr.faction });
        }
        break;
      }
      case 'unloading': {
        let rem = 0; for (const c of CARGO) rem += tr.cargo[c];
        if (rem > 0.001) {
          rh.activity = w.t; let budget = 13 * DT; // weight per tick
          for (const c of CARGO) { if (budget <= 0 || tr.cargo[c] <= 0) continue; const q = Math.min(tr.cargo[c], budget / CARGO_W[c]); w.move(c, q, R('train', tr.id), R('site', rh.id), R('train', tr.id), `Unloaded from ${tr.name}`, w.t, `tr${tr.id}-${tr.trip}-${c}`); budget -= q * CARGO_W[c]; for (const wg of tr.wagons) if (wg.cargo === c) wg.load = (tr.cargo[c] / Math.max(1, tr.wagons.filter((x) => x.cargo === c).length)); }
        } else if (tr.passengers.length) {
          tr.timer -= DT; if (tr.timer <= 3.5) { tr.timer = 4.2; const id = tr.passengers.shift()!; const s = w.soldiers[id]; s.where = 'pool'; s.whereId = rh.id; rh.pool.push(id); rh.activity = w.t; w.hist(R('soldier', id), `Arrived at ${rh.name}; waiting for transport to a unit.`, [R('site', rh.id)]); for (const wg of tr.wagons) if (wg.cargo === 'troops') wg.load = tr.passengers.length; }
        } else {
          tr.timer -= DT;
          if (tr.timer <= 0) {
            const got = emptyStock();
            for (const c of CARGO) { const tx = w.closeTx(`tr${tr.id}-${tr.trip}-${c}`); if (tx) { tr.cargo[c] = 0; got[c] = tx.qty; rh.receipts.push({ t: w.t, cargo: c, qty: Math.round(tx.qty), via: R('train', tr.id), from: source(w, tr.faction).id }); } }
            tr.state = 'outbound'; tr.speed = 0; w.pushFx({ type: 'whistle', x: tr.x, y: tr.y });
            w.event('train-out', `${tr.name} is unloaded at ${rh.name} (${describe(got)}) and is running back empty.`, rh.x, rh.y, { place: rh.place, refs: [R('train', tr.id), R('site', rh.id)], imp: 1, faction: tr.faction });
          }
        }
        break;
      }
      case 'outbound':
        tr.speed = Math.min(46, tr.speed + 8 * DT); tr.s -= tr.speed * DT;
        if (tr.s <= 0) { tr.s = 0; tr.state = 'offmap'; tr.timer = 150 + w.rng.range(0, 60); tr.wagons = [{ cargo: 'loco', load: 1, cap: 1 }]; }
        break;
    }
    tr.x = line.pts[0].x + line.dir * tr.s; tr.y = line.pts[0].y;
    if (tr.speed > 2 && w.tick % 6 === 0) w.pushFx({ type: 'engine', x: tr.x, y: tr.y, heavy: true });
  }
}

// ------------------------------------------------------------------ dispatch
/** Cargo already promised to a site and not yet delivered. */
export function inbound(w: World, site: Site, c: Cargo): number {
  let n = 0; for (const v of w.vehicles) { const j = v.job; if (j && j.type === 'deliver' && j.to === site.id && j.phase !== 'return') n += j.phase === 'toPickup' || j.phase === 'loading' ? j.manifest[c] : v.cargo[c]; }
  return n;
}
export function inboundJobs(w: World, site: Site): Vehicle[] { return w.vehicles.filter((v) => v.job && v.job.type === 'deliver' && v.job.to === site.id && v.job.phase !== 'return'); }
const usable = (v: Vehicle) => v.state !== 'disabled' && v.fuel >= 30;
const free = (v: Vehicle) => usable(v) && ((v.state === 'idle' && !v.job) || (!!v.job && v.job.type === 'return' && (v.state === 'driving' || v.state === 'manoeuvre' && v.mThen === 'driving')));
const enemyHeld = (w: World, s: Site) => s.place >= 0 && w.places[s.place].owner === (1 - s.faction);

export function stepDispatch(w: World) {
  for (const f of [0, 1] as const) { dispatchLorries(w, f); dispatchAmbulances(w, f); dispatchCarrier(w, f); dispatchRepairs(w, f); }
}

function dispatchLorries(w: World, f: Faction) {
  const rh = railhead(w, f);
  const needs: { site: Site; u: number }[] = [];
  for (const s of w.sites) {
    if (s.faction !== f || (s.kind !== 'dump' && s.kind !== 'hospital' && s.kind !== 'mortar')) continue;
    if (enemyHeld(w, s)) { s.shortNote = 'Position in enemy hands; deliveries suspended'; continue; }
    let u = 0;
    for (const c of CARGO) { if (s.want[c] <= 0) continue; const have = s.inv[c] + inbound(w, s, c); const def = s.want[c] - have; if (def >= s.want[c] * 0.45 || (have <= 0.5 && def > 0)) u = Math.max(u, def / s.want[c] + (s.inv[c] <= 0.5 ? 1 : 0) + (s.kind === 'mortar' && s.mstate === 'waiting-ammo' ? 1 : 0) + (c === 'medical' && s.inv[c] < 4 ? 0.5 : 0)); }
    if (u > 0) needs.push({ site: s, u }); else if (!inboundJobs(w, s).length) s.shortNote = '';
  }
  needs.sort((a, b) => b.u - a.u || a.site.id - b.site.id);
  let made = 0;
  for (const { site } of needs) {
    const man = emptyStock(); let cap = 60, any = false, lackAll = true;
    for (const c of CARGO) {
      if (site.want[c] <= 0) continue; const def = site.want[c] - site.inv[c] - inbound(w, site, c); if (def < site.want[c] * 0.2) continue;
      const avail = rh.inv[c] - rh.reserved[c]; if (avail >= 1) lackAll = false;
      const q = Math.floor(Math.min(def, avail, cap / CARGO_W[c])); if (q < 1) continue; man[c] = q; cap -= q * CARGO_W[c]; any = true;
    }
    if (!any) { if (lackAll) site.shortNote = `${rh.name} has none of what is needed in stock`; continue; }
    if (made >= 2) continue;
    const v = w.vehicles.find((x) => x.kind === 'lorry' && x.faction === f && x.state === 'idle' && !x.job && x.atSite === rh.id && usable(x));
    if (!v) { rh.noVehicleT = w.t; site.shortNote = `Stock is waiting at ${rh.name} but no lorry is free`; continue; }
    if (!planRoute(w, f, rh.node, site.node)) { site.shortNote = `No safe road from ${rh.name}`; continue; }
    for (const c of CARGO) rh.reserved[c] += man[c];
    v.job = { type: 'deliver', from: rh.id, to: site.id, manifest: man, phase: 'toPickup', target: -1, created: w.t, eta0: 0, note: '' };
    site.shortNote = ''; made++;
    w.event('assigned', `${v.name} assigned to carry ${describe(man)} from ${rh.name} to ${site.name}.`, rh.x, rh.y, { refs: [R('vehicle', v.id), R('site', site.id), R('site', rh.id)], imp: 1, faction: f });
  }
}

function dispatchAmbulances(w: World, f: Faction) {
  for (const ccp of w.sites) {
    if (ccp.kind !== 'ccp' || ccp.faction !== f || !ccp.waiting.length) continue;
    let cap = 0; for (const v of w.vehicles) if (v.kind === 'ambulance' && v.job?.type === 'evac' && v.job.from === ccp.id && (v.job.phase === 'toPickup' || v.job.phase === 'loading')) cap += v.seats - v.passengers.length;
    if (cap >= ccp.waiting.length) continue;
    let best: Vehicle | null = null, bt = Infinity;
    for (const v of w.vehicles) {
      if (v.kind !== 'ambulance' || v.faction !== f || !free(v) || v.fuel < 20) continue;
      const from = v.atSite >= 0 ? w.sites[v.atSite].node : v.route.length && v.ri < v.route.length ? (v.route[v.ri].d > 0 ? w.map.edges[v.route[v.ri].e].b : w.map.edges[v.route[v.ri].e].a) : -1; if (from < 0) continue;
      const p = planRoute(w, f, from, ccp.node, false, v); if (p && p.time < bt) { bt = p.time; best = v; }
    }
    if (!best) { ccp.noVehicleT = w.t; ccp.shortNote = 'Casualties waiting; no ambulance free or no safe road'; continue; }
    best.job = { type: 'evac', from: ccp.id, to: -1, manifest: emptyStock(), phase: 'toPickup', target: -1, created: w.t, eta0: 0, note: '' };
    if (!sendTo(w, best, ccp.id)) { best.job = null; continue; }
    best.job.eta0 = best.eta; ccp.shortNote = '';
    w.event('amb-call', `${best.name} called to ${ccp.name}: ${ccp.waiting.length} casualt${ccp.waiting.length === 1 ? 'y' : 'ies'} waiting.`, ccp.x, ccp.y, { place: ccp.place, refs: [R('vehicle', best.id), R('site', ccp.id)], imp: 1, faction: f });
  }
}

export function squadNeed(w: World, q: { nominal: number; members: number[] }): number { let n = 0; for (const id of q.members) { const s = w.soldiers[id]; if (s.status !== 'dead' && s.where !== 'evacuated') n++; } return q.nominal - n; }
/** Decide which unit a man waiting in a pool should go to. Recovered men go home; new men go where the gaps are. */
function assignPool(w: World, f: Faction, taken: Map<number, number>, s: Soldier): number {
  if (s.squad >= 0 && w.squads[s.squad].kind === 'rifle') return s.squad;
  let best = -1, bn = 0; for (const q of w.squads) { if (q.faction !== f || q.kind !== 'rifle') continue; const n = squadNeed(w, q) - (taken.get(q.id) ?? 0); if (n > bn) { bn = n; best = q.id; } }
  return best;
}
function dispatchCarrier(w: World, f: Faction) {
  const v = w.vehicles.find((x) => x.kind === 'carrier' && x.faction === f); if (!v || v.job || v.state !== 'idle' || !usable(v)) return;
  let bestSite: Site | null = null, bn = 0;
  for (const s of w.sites) { if (s.faction !== f || !s.pool.length) continue; const taken = new Map<number, number>(); let n = 0; for (const id of s.pool) { const q = assignPool(w, f, taken, w.soldiers[id]); if (q >= 0) { n++; taken.set(q, (taken.get(q) ?? 0) + 1); } } const oldest = s.pool.length ? w.t - (w.soldiers[s.pool[0]].hist.at(-1)?.t ?? w.t) : 0; if (n > bn && (n >= 3 || oldest > 45)) { bn = n; bestSite = s; } }
  if (!bestSite) return;
  v.job = { type: 'replace', from: bestSite.id, to: -1, manifest: emptyStock(), phase: 'toPickup', target: -1, created: w.t, eta0: 0, note: '' };
  if (bestSite.id === v.atSite) { v.job.phase = 'loading'; v.state = 'loading'; v.timer = 1; }
  else if (!sendTo(w, v, bestSite.id)) { v.job = null; return; }
  w.event('carrier', `${v.name} sent to collect ${bn} men waiting at ${bestSite.name}.`, bestSite.x, bestSite.y, { refs: [R('vehicle', v.id), R('site', bestSite.id)], imp: 1, faction: f });
}

function dispatchRepairs(w: World, f: Faction) {
  // a vehicle stuck on a bridge is holding up everyone behind it, so it is seen to first
  const down = w.vehicles.filter((d) => d.faction === f && d.state === 'disabled').sort((x, y) => (y.lock >= 0 ? 1 : 0) - (x.lock >= 0 ? 1 : 0) || x.waitSince - y.waitSince);
  for (const d of down) {
    if (w.t - d.waitSince < 16) continue;
    const helper = w.vehicles.find((x) => x.job?.type === 'recover' && x.job.target === d.id);
    // with no recovery truck at work on it, the driver and his mate get it going themselves, slowly
    if ((!helper || helper.state === 'disabled') && w.t - d.waitSince > (d.waitReason === 'hit' ? 430 : 250) + ((d.id * 37) % 120)) { restore(w, d, 'Its own crew, after a long roadside repair,'); continue; }
    if (helper) continue;
    const rv = w.vehicles.find((x) => x.kind === 'recovery' && x.faction === f && free(x)); if (!rv) continue;
    let ok = false;
    if (d.atSite >= 0 || !d.route.length || d.ri >= d.route.length) ok = sendToNode(w, rv, d.atSite >= 0 ? w.sites[d.atSite].node : d.destNode);
    else {
      const leg = d.route[d.ri], e = w.map.edges[leg.e]; const from = rv.atSite >= 0 ? w.sites[rv.atSite].node : -1;
      const pa = from >= 0 ? planRoute(w, f, from, e.a, true, rv) : null, pb = from >= 0 ? planRoute(w, f, from, e.b, true, rv) : null;
      const sa = leg.d > 0 ? d.s : e.len - d.s; // distance of the casualty from node a
      const ca = pa ? pa.time + sa / 20 : Infinity, cb = pb ? pb.time + (e.len - sa) / 20 : Infinity;
      if (isFinite(ca) || isFinite(cb)) ok = ca <= cb ? sendToNode(w, rv, e.a, { e: e.id, d: 1 }) : sendToNode(w, rv, e.b, { e: e.id, d: -1 });
      else ok = sendToNode(w, rv, e.a, { e: e.id, d: 1 }) || sendToNode(w, rv, e.b, { e: e.id, d: -1 });
    }
    if (!ok) continue;
    rv.job = { type: 'recover', from: rv.home, to: -1, manifest: emptyStock(), phase: 'toDest', target: d.id, created: w.t, eta0: rv.eta, note: '' };
    const c = d.lock >= 0 ? w.crossings[d.lock] : null;
    if (c && c.blockedBy === d.id) { c.crew = rv.id; c.estClear = rv.eta + 34 + 12; w.routeEpoch++; }
    w.event('recovery', `${rv.name} is on its way to ${d.name}${c ? ` on the ${c.name}` : ''}. Expected to reach it about ${clockStr(rv.eta)}.`, d.x, d.y, { refs: [R('vehicle', rv.id), R('vehicle', d.id), ...(c ? [R('crossing', c.id)] : [])], imp: 2, faction: f });
  }
  for (const c of w.crossings) {
    if (c.state !== 'damaged' || c.crew >= 0 || w.t < c.knownT) continue;
    const ev = w.vehicles.find((x) => x.kind === 'engineer' && x.faction === f && free(x)); if (!ev) continue;
    const e = w.map.edges[c.edge]; const from = ev.atSite >= 0 ? w.sites[ev.atSite].node : -1; if (from < 0) continue;
    const pa = planRoute(w, f, from, e.a, true, ev), pb = planRoute(w, f, from, e.b, true, ev); if (!pa && !pb) continue;
    const useA = (pa?.time ?? Infinity) <= (pb?.time ?? Infinity);
    if (!sendToNode(w, ev, useA ? e.a : e.b, { e: e.id, d: useA ? 1 : -1 })) continue;
    ev.job = { type: 'repair', from: ev.home, to: -1, manifest: emptyStock(), phase: 'toDest', target: c.id, created: w.t, eta0: ev.eta, note: '' };
    c.crew = ev.id; c.estClear = ev.eta + 50; w.routeEpoch++;
    const p = w.pos(R('crossing', c.id));
    w.event('engineers', `${ev.name} dispatched to repair the ${c.name}.`, p.x, p.y, { place: c.place, refs: [R('vehicle', ev.id), R('crossing', c.id)], imp: 2, faction: f });
  }
}

/** Pick a hospital for an ambulance's patients: nearest with room, else the shortest queue. */
function chooseHospital(w: World, v: Vehicle): Site | null {
  const from = w.sites[v.atSite]?.node ?? -1; let best: Site | null = null, bt = Infinity, nearest: Site | null = null, nt = Infinity, fallback: Site | null = null, fq = Infinity;
  for (const h of fieldHospitals(w, v.faction)) {
    if (enemyHeld(w, h)) continue; const p = planRoute(w, v.faction, from, h.node, false, v); if (!p) continue;
    let inb = 0; for (const o of w.vehicles) if (o !== v && o.job?.type === 'evac' && o.job.to === h.id) inb += o.passengers.length;
    const room = h.beds - h.wards.length - h.intake.length - inb;
    if (p.time < nt) { nt = p.time; nearest = h; }
    if (room >= v.passengers.length && p.time < bt) { bt = p.time; best = h; }
    const q = h.intake.length + inb - room + p.time / 100; if (q < fq) { fq = q; fallback = h; }
  }
  const pick = best ?? fallback;
  if (pick && nearest && pick !== nearest) w.event('diverted', `${v.name} diverted to ${pick.name}: ${nearest.name} has no free bed. The longer run keeps it off the road for other calls.`, v.x, v.y, { refs: [R('vehicle', v.id), R('site', pick.id), R('site', nearest.id)], imp: 2, faction: v.faction });
  return pick;
}

// ------------------------------------------------------------------ job state machine
/** Called when a vehicle reaches the end of its route. Returns false if it must wait on the road. */
export function arrived(w: World, v: Vehicle): boolean {
  const j = v.job; const site = v.destSite >= 0 ? w.sites[v.destSite] : null;
  if (j && (j.type === 'recover' || j.type === 'repair') && j.phase !== 'return') { v.state = 'working'; v.work = 0; v.route = []; return true; }
  if (!site) { v.state = 'idle'; v.route = []; return true; }
  const wantBay = !!j && j.type !== 'return';
  if (!wantBay) { v.route = []; dock(w, v, site, 2, 'idle'); return true; }
  if (!site.bayQueue.includes(v.id)) site.bayQueue.push(v.id);
  if (site.bayQueue[0] !== v.id || !site.bays.some((b) => b.occ < 0)) { const holder = site.bays[0] && site.bays[0].occ >= 0 ? w.vehicles[site.bays[0].occ] : null; v.waitReason = `Waiting for a bay at ${site.name}${holder ? ` (${holder.name} is in it)` : ''}`; v.waitRef = R('site', site.id); return false; }
  site.bayQueue.shift(); v.waitReason = ''; v.waitRef = null;
  const then = j!.phase === 'toPickup' ? 'loading' : 'unloading';
  dock(w, v, site, 1, then); j!.phase = then; v.timer = 1.2; site.activity = w.t;
  return true;
}

/** Everything a vehicle does while standing at a site or working on a repair. */
export function stepJob(w: World, v: Vehicle) {
  const j = v.job;
  if (v.state === 'working') return work(w, v);
  if (!j) return idleAtHome(w, v);
  const here = v.atSite >= 0 ? w.sites[v.atSite] : null;
  if (v.state === 'waiting' && here) { // stuck at a site for want of a road: try again when the picture changes
    if (w.tick % 30 === v.id % 30) { const to = j.phase === 'return' || j.type === 'return' ? v.home : j.phase === 'toPickup' ? j.from : j.to; if (to >= 0 && sendTo(w, v, to)) w.hist(R('vehicle', v.id), `Road open again; leaving for ${w.sites[to].name}.`); }
    return;
  }
  if (j.type === 'deliver') {
    if (j.phase === 'toPickup' && here && v.state === 'idle') {
      if (!here.bayQueue.includes(v.id)) here.bayQueue.push(v.id);
      if (here.bayQueue[0] === v.id && here.bays.some((b) => b.occ < 0)) { here.bayQueue.shift(); freeBay(w, v); dock(w, v, here, 1, 'loading'); j.phase = 'loading'; v.timer = 1; v.waitReason = ''; }
      else v.waitReason = `Waiting for a loading bay at ${here.name}`;
    } else if (v.state === 'loading' && here) {
      here.activity = w.t; let budget = 7 * DT, left = 0;
      for (const c of CARGO) {
        const rem = j.manifest[c] - v.cargo[c]; if (rem <= 0.0001) continue;
        const q = Math.min(rem, budget / CARGO_W[c], here.inv[c]);
        if (q <= 0) { if (here.inv[c] <= 0) { here.reserved[c] = Math.max(0, here.reserved[c] - rem); j.manifest[c] = v.cargo[c]; } left += Math.max(0, j.manifest[c] - v.cargo[c]); continue; }
        w.move(c, q, R('site', here.id), R('vehicle', v.id), R('vehicle', v.id), `Loaded at ${here.name} for ${w.sites[j.to].name}`, w.t, `ld${v.id}-${v.trips}-${c}`);
        here.reserved[c] = Math.max(0, here.reserved[c] - q); budget -= q * CARGO_W[c]; left += j.manifest[c] - v.cargo[c];
      }
      if (left <= 0.0001) {
        for (const c of CARGO) { const tx = w.closeTx(`ld${v.id}-${v.trips}-${c}`); if (tx) v.cargo[c] = Math.round(v.cargo[c] * 1000) / 1000; }
        j.phase = 'toDest';
        if (sendTo(w, v, j.to)) {
          j.eta0 = v.eta;
          const direct = planRoute(w, v.faction, here.node, w.sites[j.to].node, true, v);
          const avoid = w.crossings.find((c) => c.kind === 'bridge' && c.state !== 'open' && w.t >= c.knownT && !v.route.some((l) => l.e === c.edge) && !!direct && direct.route.some((l) => l.e === c.edge));
          w.event('depart', `${v.name} left ${here.name} with ${describe(v.cargo)} for ${w.sites[j.to].name}${avoid ? `, sent round by the long road because the ${avoid.name} is closed` : ''}. ETA ${clockStr(v.eta)}.`, v.x, v.y, { refs: [R('vehicle', v.id), R('site', j.to), ...(avoid ? [R('crossing', avoid.id)] : [])], imp: avoid ? 2 : 1, faction: v.faction });
        }
      }
    } else if (v.state === 'idle' && j.phase === 'toDest' && here) { if (sendTo(w, v, j.to)) j.eta0 = v.eta; }
    else if (v.state === 'unloading' && here) {
      here.activity = w.t; let budget = 8 * DT, left = 0;
      for (const c of CARGO) { if (v.cargo[c] <= 0.0001) continue; const q = Math.min(v.cargo[c], budget / CARGO_W[c]); w.move(c, q, R('vehicle', v.id), R('site', here.id), R('vehicle', v.id), `Delivered by ${v.name} from ${w.sites[j.from].name}`, w.t, `ul${v.id}-${v.trips}-${c}`); budget -= q * CARGO_W[c]; left += v.cargo[c]; }
      if (left <= 0.0001) {
        const got = emptyStock(); let first = false; const last = here.receipts.length ? here.receipts[here.receipts.length - 1].t : -1e9;
        for (const c of CARGO) { const tx = w.closeTx(`ul${v.id}-${v.trips}-${c}`); if (!tx) continue; v.cargo[c] = 0; const q = Math.round(tx.qty); tx.qty = q; here.inv[c] = Math.round(here.inv[c] * 1000) / 1000; got[c] = q; if (here.inv[c] - q < here.want[c] * 0.12) first = true; here.receipts.push({ t: w.t, cargo: c, qty: q, via: R('vehicle', v.id), from: j.from }); }
        if (here.receipts.length > 40) here.receipts.splice(0, here.receipts.length - 40);
        const late = v.eta > 0 && j.eta0 > 0 && w.t - j.eta0 > 25 ? ` It arrived ${Math.round(((w.t - j.eta0) * 6) / 60)} minutes later than first expected.` : '';
        const gap = last > -1e8 ? Math.round(((w.t - last) * 6) / 60) : 0;
        w.event('delivered', `${v.name} delivered ${describe(got)} to ${here.name} from ${w.sites[j.from].name}.${gap >= 6 ? ` First delivery there in ${gap} minutes.` : ''}${late}`, here.x, here.y, { place: here.place, refs: [R('vehicle', v.id), R('site', here.id), R('site', j.from)], imp: first || late ? 2 : 1, faction: v.faction });
        w.stats.delivered[v.faction]++; v.trips++; here.shortNote = '';
        v.job = { type: 'return', from: here.id, to: v.home, manifest: emptyStock(), phase: 'return', target: -1, created: w.t, eta0: 0, note: '' };
        if (!sendTo(w, v, v.home)) { /* waits, see above */ }
      }
    }
    return;
  }
  if (j.type === 'evac' && here) {
    if (v.state === 'loading') {
      v.timer -= DT; if (v.timer > 0) return;
      if (here.waiting.length && v.passengers.length < v.seats) {
        here.waiting.sort((a, b) => (w.soldiers[a].status === 'serious' ? 0 : 1) - (w.soldiers[b].status === 'serious' ? 0 : 1) || a - b);
        const id = here.waiting.shift()!; const s = w.soldiers[id]; s.where = 'vehicle'; s.whereId = v.id; s.act = 'none'; v.passengers.push(id); v.timer = 2.2; here.activity = w.t;
        w.hist(R('soldier', id), `Lifted into ${v.name} at ${here.name}.`, [R('vehicle', v.id), R('site', here.id)]);
      } else if (!v.passengers.length) { v.job = { type: 'return', from: here.id, to: v.home, manifest: emptyStock(), phase: 'return', target: -1, created: w.t, eta0: 0, note: '' }; sendTo(w, v, v.home); }
      else {
        const h = chooseHospital(w, v); if (!h) { v.timer = 4; v.waitReason = 'No hospital can be reached'; return; }
        j.to = h.id; j.phase = 'toDest';
        if (sendTo(w, v, h.id)) { j.eta0 = v.eta; w.event('amb-go', `${v.name} left ${here.name} with ${v.passengers.length} casualt${v.passengers.length === 1 ? 'y' : 'ies'} for ${h.name}.`, v.x, v.y, { refs: [R('vehicle', v.id), R('site', h.id), ...v.passengers.map((p) => R('soldier', p))], imp: 1, faction: v.faction }); }
      }
    } else if (v.state === 'idle' && j.phase === 'toDest') { sendTo(w, v, j.to); }
    else if (v.state === 'unloading') {
      v.timer -= DT; if (v.timer > 0) return;
      if (v.passengers.length) {
        const id = v.passengers.shift()!; const s = w.soldiers[id]; s.where = 'intake'; s.whereId = here.id; here.intake.push(id); v.timer = 1.8; here.activity = w.t;
        w.hist(R('soldier', id), `Carried from ${v.name} into the intake at ${here.name}.`, [R('site', here.id), R('vehicle', v.id)]);
      } else {
        v.trips++; w.event('amb-done', `${v.name} unloaded at ${here.name}.`, here.x, here.y, { refs: [R('vehicle', v.id), R('site', here.id)], imp: 1, faction: v.faction });
        v.job = { type: 'return', from: here.id, to: v.home, manifest: emptyStock(), phase: 'return', target: -1, created: w.t, eta0: 0, note: '' };
        if (here.id === v.home) { v.job = null; freeBay(w, v); dock(w, v, here, 2, 'idle'); } else sendTo(w, v, v.home);
      }
    }
    return;
  }
  if (j.type === 'replace' && here) {
    if (v.state === 'loading') {
      v.timer -= DT; if (v.timer > 0) return;
      if (j.to < 0) { // choose the stop with the most men bound for it
        const taken = new Map<number, number>(), groups = new Map<number, number>();
        for (const id of here.pool) { const q = assignPool(w, v.faction, taken, w.soldiers[id]); if (q < 0) continue; taken.set(q, (taken.get(q) ?? 0) + 1); const d = w.squads[q].dump; groups.set(d, (groups.get(d) ?? 0) + 1); }
        let bd = -1, bn = 0; for (const [d, n] of groups) if (n > bn && !enemyHeld(w, w.sites[d]) && planRoute(w, v.faction, here.node, w.sites[d].node)) { bn = n; bd = d; }
        if (bd < 0) { v.job = null; v.state = 'idle'; return; } j.to = bd;
      }
      const taken = new Map<number, number>(); for (const id of v.passengers) { const q = w.soldiers[id].squad; taken.set(q, (taken.get(q) ?? 0) + 1); }
      let boarded = false;
      if (v.passengers.length < v.seats) for (let i = 0; i < here.pool.length; i++) {
        const s = w.soldiers[here.pool[i]]; const q = assignPool(w, v.faction, taken, s); if (q < 0 || w.squads[q].dump !== j.to) continue;
        here.pool.splice(i, 1); if (s.squad < 0) { s.squad = q; s.homeSquad = q; w.squads[q].members.push(s.id); }
        s.where = 'vehicle'; s.whereId = v.id; v.passengers.push(s.id); v.timer = 0.9; boarded = true; here.activity = w.t;
        w.hist(R('soldier', s.id), `Boarded ${v.name} at ${here.name}, posted to ${w.squads[q].name}.`, [R('vehicle', v.id), R('squad', q)]); break;
      }
      if (!boarded) {
        if (!v.passengers.length) { v.job = null; v.state = 'idle'; return; }
        j.phase = 'toDest'; if (sendTo(w, v, j.to)) { j.eta0 = v.eta; w.event('replacements', `${v.name} left ${here.name} with ${v.passengers.length} men for ${w.sites[j.to].name}.`, v.x, v.y, { refs: [R('vehicle', v.id), R('site', j.to)], imp: 1, faction: v.faction }); }
      }
    } else if (v.state === 'idle' && j.phase === 'toDest') sendTo(w, v, j.to);
    else if (v.state === 'unloading') {
      v.timer -= DT; if (v.timer > 0) return;
      if (v.passengers.length) {
        const id = v.passengers.shift()!; const s = w.soldiers[id]; s.where = 'field'; s.whereId = -1; s.x = s.px = v.x + (id % 3 - 1) * 5; s.y = s.py = v.y + 7; s.status = 'fit'; s.act = 'move'; s.task = { type: 'join', id: s.squad, phase: 0 }; s.path = null; s.goalT = -1; v.timer = 0.7;
        w.hist(R('soldier', id), `Stepped down from ${v.name} at ${here.name}; walking up to rejoin ${w.squads[s.squad].name}.`, [R('squad', s.squad)]);
      } else {
        v.trips++; w.event('replacements-in', `${v.name} set down replacements at ${here.name}.`, here.x, here.y, { place: here.place, refs: [R('vehicle', v.id), R('site', here.id)], imp: 2, faction: v.faction });
        v.job = { type: 'return', from: here.id, to: v.home, manifest: emptyStock(), phase: 'return', target: -1, created: w.t, eta0: 0, note: '' }; sendTo(w, v, v.home);
      }
    }
    return;
  }
  if (j.type === 'return' && here && v.state === 'idle') { if (here.id === v.home) v.job = null; else if (w.tick % 20 === 0) sendTo(w, v, v.home); }
}

function work(w: World, v: Vehicle) {
  const j = v.job; if (!j) { v.state = 'idle'; return; }
  v.work += DT;
  if (j.type === 'recover') {
    const d = w.vehicles[j.target]; if (d.state !== 'disabled') { finish(w, v); return; }
    d.work = v.work / 34;
    if (w.tick % 12 === 0) w.pushFx({ type: 'clank', x: d.x, y: d.y });
    if (v.work >= 34) { d.work = 0; restore(w, d, v.name); finish(w, v); }
  } else if (j.type === 'repair') {
    const c = w.crossings[j.target]; if (c.state !== 'damaged') { finish(w, v); return; }
    c.work = v.work / 46; if (w.tick % 14 === 0) { const p = w.pos(R('crossing', c.id)); w.pushFx({ type: 'clank', x: p.x, y: p.y }); }
    if (v.work >= 46) {
      c.work = 0; c.crew = -1; const blocker = c.blockedBy >= 0 && w.vehicles[c.blockedBy].state === 'disabled';
      c.state = blocker ? 'blocked' : 'open'; w.routeEpoch++; const p = w.pos(R('crossing', c.id));
      w.event('reopened', `${v.name} has made the ${c.name} safe${blocker ? ', though a disabled vehicle still blocks it' : `. The crossing is open after ${Math.round(((w.t - c.since) * 6) / 60)} minutes`}.`, p.x, p.y, { place: c.place, refs: [R('crossing', c.id), R('vehicle', v.id)], imp: 3, faction: v.faction });
      finish(w, v);
    }
  }
}
function finish(w: World, v: Vehicle) {
  v.work = 0; v.job = { type: 'return', from: -1, to: v.home, manifest: emptyStock(), phase: 'return', target: -1, created: w.t, eta0: 0, note: '' };
  if (v.atSite >= 0) { v.state = 'idle'; if (v.atSite !== v.home) sendTo(w, v, v.home); else v.job = null; return; }
  v.state = 'driving'; if (!sendTo(w, v, v.home)) { v.state = 'waiting'; v.waitReason = 'No safe road home'; }
}

function idleAtHome(w: World, v: Vehicle) {
  const here = v.atSite >= 0 ? w.sites[v.atSite] : null; if (!here) { if (v.state === 'idle' && w.tick % 30 === 0) { v.job = { type: 'return', from: -1, to: v.home, manifest: emptyStock(), phase: 'return', target: -1, created: w.t, eta0: 0, note: '' }; sendTo(w, v, v.home); } return; }
  if (v.state === 'refuelling') { v.timer -= DT; if (v.timer <= 0) { const q = Math.min(Math.ceil((100 - v.fuel) / 4), Math.floor(here.inv.fuel)); if (q > 0) { w.use(here, 'fuel', q, R('vehicle', v.id), `Refuelled ${v.name}`); v.fuel = Math.min(100, v.fuel + q * 4); } v.state = 'idle'; } return; }
  if (v.state !== 'idle') return;
  if (v.fuel < 70 && here.inv.fuel >= 1) { v.state = 'refuelling'; v.timer = 3; here.activity = w.t; v.waitReason = ''; return; }
  if (v.fuel < 30) v.waitReason = `No fuel at ${here.name}`; else if (v.waitReason.startsWith('No fuel')) v.waitReason = '';
  if (v.cond < 0.95) v.cond = Math.min(1, v.cond + 0.004 * DT * 10);
}

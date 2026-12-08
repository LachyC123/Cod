import { DT, type Crossing, type Faction, type RoadEdge, type Site, type Vehicle } from './types';
import { R, type World } from './world';
import { arrived, stepJob } from './logistics';

type Leg = { e: number; d: 1 | -1 };
const KIND_SPEED: Record<string, number> = { lorry: 1, ambulance: 1.18, carrier: 0.95, recovery: 0.92, engineer: 0.92 };
export function edgeSpeed(w: World, e: RoadEdge, v?: Vehicle): number {
  const base = e.crossing >= 0 && w.crossings[e.crossing].kind === 'bridge' ? 15 : e.town ? 22 : 34;
  const W = w.weather; const ground = e.town || e.crossing >= 0 ? 1 - 0.1 * W.wet : 1 - 0.42 * W.wet; // farm roads turn to mud; cobbles only get slippery
  return base * ground * (0.8 + 0.2 * W.light) * (W.kind === 'fog' ? 0.85 : 1) * (v ? KIND_SPEED[v.kind] * (0.6 + 0.4 * v.cond) : 1);
}

/** A road is unsafe for a faction when the ground it crosses is firmly in enemy hands. */
export function refreshSafety(w: World, init: boolean) {
  let changed = false;
  for (const f of [0, 1] as const) {
    const sign = f === 0 ? 1 : -1;
    for (const e of w.map.edges) {
      let worst = 1;
      for (const k of [0.15, 0.5, 0.85]) { const p = pointAt(e, e.len * k, 1); const c = w.ctlAt(p.x, p.y) * sign; if (c < worst) worst = c; }
      const was = w.edgeSafe[f][e.id]; const safe = was ? (worst > -0.45 ? 1 : 0) : worst > -0.2 ? 1 : 0;
      if (safe !== was) { w.edgeSafe[f][e.id] = safe; changed = true; }
    }
  }
  if (changed && !init) w.routeEpoch++;
}

export function pointAt(e: RoadEdge, s: number, d: 1 | -1): { x: number; y: number; a: number } {
  let ss = d > 0 ? s : e.len - s; ss = Math.max(0, Math.min(e.len, ss));
  let i = 1; while (i < e.cum.length - 1 && e.cum[i] < ss) i++;
  const a = e.pts[i - 1], b = e.pts[i]; const seg = e.cum[i] - e.cum[i - 1] || 1; const k = (ss - e.cum[i - 1]) / seg;
  let ang = Math.atan2(b.y - a.y, b.x - a.x); if (d < 0) ang += Math.PI;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, a: ang };
}

/** What the dispatcher believes a crossing will cost right now, in seconds. */
function crossingPenalty(w: World, c: Crossing, forRepair: boolean): number {
  if (c.kind !== 'bridge' || forRepair) return 0;
  if ((c.state === 'blocked' || c.state === 'damaged') && w.t >= c.knownT) return Math.max(20, c.estClear - w.t) + c.queue.length * 8 + 15;
  return c.queue.length * 5;
}

/** Shortest safe route over the road graph (tiny graph: recomputed only when something relevant changes). */
export function planRoute(w: World, f: Faction, from: number, to: number, forRepair = false, kind?: Vehicle): { route: Leg[]; time: number } | null {
  const N = w.map.nodes.length; const dist = new Float64Array(N).fill(Infinity); const prev: (Leg | null)[] = new Array(N).fill(null); const pn = new Int32Array(N).fill(-1); const done = new Uint8Array(N);
  dist[from] = 0;
  for (;;) {
    let u = -1, bd = Infinity; for (let i = 0; i < N; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; u = i; }
    if (u < 0 || u === to) break; done[u] = 1;
    for (const ei of w.map.nodes[u].edges) {
      if (!w.edgeSafe[f][ei]) continue; const e = w.map.edges[ei]; const v = e.a === u ? e.b : e.a;
      let c = e.len / edgeSpeed(w, e, kind); if (e.crossing >= 0) c += crossingPenalty(w, w.crossings[e.crossing], forRepair);
      if (dist[u] + c < dist[v]) { dist[v] = dist[u] + c; prev[v] = { e: ei, d: e.a === u ? 1 : -1 }; pn[v] = u; }
    }
  }
  if (!isFinite(dist[to])) return null;
  const route: Leg[] = []; let c = to; while (c !== from) { route.push(prev[c]!); c = pn[c]; } route.reverse();
  return { route, time: dist[to] };
}

export function freeBay(w: World, v: Vehicle) {
  if (v.atSite >= 0 && v.bayKind) { const s = w.sites[v.atSite]; const b = (v.bayKind === 1 ? s.bays : s.parks)[v.bay]; if (b && b.occ === v.id) b.occ = -1; }
  v.bayKind = 0; v.bay = -1;
}
/** Take a bay (kind 1) or parking slot (kind 2) at a site and drive into it. */
export function dock(w: World, v: Vehicle, site: Site, kind: 1 | 2, then: Vehicle['state']): boolean {
  let arr = kind === 1 ? site.bays : site.parks; let k: 1 | 2 = kind; let i = arr.findIndex((b) => b.occ < 0);
  if (i < 0 && kind === 2) { arr = site.bays; k = 1; i = site.bays.length > 1 ? arr.findIndex((b, j) => j > 0 && b.occ < 0) : -1; }
  if (i < 0) {
    if (kind === 2) { v.atSite = site.id; v.bayKind = 0; v.state = then; return true; } // nowhere to park: stand by the gate
    return false;
  }
  arr[i].occ = v.id; v.atSite = site.id; v.bay = i; v.bayKind = k; v.state = 'manoeuvre'; v.mx = arr[i].x; v.my = arr[i].y; v.ma = arr[i].a; v.mThen = then; v.route = []; v.lock = releaseLock(w, v);
  return true;
}
function releaseLock(w: World, v: Vehicle): number { if (v.lock >= 0) { const c = w.crossings[v.lock]; if (c.holder === v.id) c.holder = -1; } return -1; }

/** Begin a road journey from a known node to a site. */
export function startJourney(w: World, v: Vehicle, fromNode: number, toSite: number, viaTarget?: { edge: number }): boolean {
  const dest = w.sites[toSite]; const forRepair = v.kind === 'recovery' || v.kind === 'engineer';
  const p = planRoute(w, v.faction, fromNode, dest.node, forRepair, v);
  if (!p) return false;
  v.route = p.route; v.ri = 0; v.s = 0; v.destNode = dest.node; v.destSite = toSite; v.state = 'driving'; v.epoch = w.routeEpoch; v.eta = w.t + p.time; v.waitReason = ''; v.waitRef = null; v.committed = -1;
  return true;
}
/** Send a vehicle to a site from wherever it is. Returns false (and explains why) if no safe route exists. */
export function sendTo(w: World, v: Vehicle, toSite: number): boolean {
  const dest = w.sites[toSite];
  if (v.atSite >= 0) {
    const here = w.sites[v.atSite]; const node = w.map.nodes[here.node];
    const forRepair = v.kind === 'recovery' || v.kind === 'engineer';
    const p = planRoute(w, v.faction, here.node, dest.node, forRepair, v);
    if (!p) { v.state = 'waiting'; v.waitReason = `Holding at ${here.name}: no safe route to ${dest.name}`; v.waitRef = R('site', toSite); return false; }
    freeBay(w, v); v.atSite = -1;
    v.route = p.route; v.ri = 0; v.s = 0; v.destNode = dest.node; v.destSite = toSite; v.epoch = w.routeEpoch; v.eta = w.t + p.time + 3; v.waitReason = ''; v.waitRef = null; v.committed = -1;
    v.state = 'manoeuvre'; v.mx = node.x; v.my = node.y; v.ma = NaN; v.mThen = 'driving';
    return true;
  }
  return retarget(w, v, dest.node, toSite);
}
/** Send a repair vehicle to a road node, optionally continuing along one more road towards its target. */
export function sendToNode(w: World, v: Vehicle, node: number, extra?: Leg): boolean {
  const from = v.atSite >= 0 ? w.sites[v.atSite].node : v.route.length && v.ri < v.route.length ? (v.route[v.ri].d > 0 ? w.map.edges[v.route[v.ri].e].b : w.map.edges[v.route[v.ri].e].a) : nearestNode(w, v.x, v.y);
  const p = planRoute(w, v.faction, from, node, true, v); if (!p) return false;
  const tail = extra ? [...p.route, extra] : p.route;
  if (v.atSite >= 0) { const n = w.map.nodes[from]; freeBay(w, v); v.atSite = -1; v.route = tail; v.ri = 0; v.s = 0; v.state = 'manoeuvre'; v.mx = n.x; v.my = n.y; v.ma = NaN; v.mThen = 'driving'; }
  else if (v.route.length && v.ri < v.route.length) { v.route = [v.route[v.ri], ...tail]; v.ri = 0; v.state = 'driving'; }
  else { v.route = tail; v.ri = 0; v.s = 0; v.state = 'driving'; }
  v.destNode = node; v.destSite = -1; v.epoch = w.routeEpoch; v.eta = w.t + p.time; v.waitReason = ''; v.waitRef = null;
  return true;
}
export function damageCrossing(w: World, c: Crossing, cause: string) {
  if (c.kind !== 'bridge' || c.state === 'damaged') return;
  const wasBlocked = c.state === 'blocked';
  c.state = 'damaged'; if (!wasBlocked) c.since = w.t; c.knownT = w.t + 15; c.estClear = w.t + 200; c.crew = -1; c.work = 0;
  const p = w.pos(R('crossing', c.id));
  w.event('damaged', `The ${c.name} has been damaged by ${cause}. No vehicle can cross until engineers make it safe.`, p.x, p.y, { place: c.place, refs: [R('crossing', c.id)], imp: 3 });
}
/** Re-plan for a vehicle that is on the road. May turn round on the spot if that is clearly better. */
function retarget(w: World, v: Vehicle, destNode: number, destSite: number, force = true): boolean {
  const forRepair = v.kind === 'recovery' || v.kind === 'engineer';
  if (!v.route.length || v.ri >= v.route.length) { const n = nearestNode(w, v.x, v.y); const p = planRoute(w, v.faction, n, destNode, forRepair, v); if (!p) return false; v.route = p.route; v.ri = 0; v.s = 0; v.destNode = destNode; v.destSite = destSite; v.state = 'driving'; v.epoch = w.routeEpoch; v.eta = w.t + p.time; return true; }
  const leg = v.route[v.ri]; const e = w.map.edges[leg.e]; const sp = edgeSpeed(w, e, v);
  const nextNode = leg.d > 0 ? e.b : e.a, prevNode = leg.d > 0 ? e.a : e.b;
  const onCrossing = e.crossing >= 0 && w.crossings[e.crossing].kind === 'bridge';
  const fwd = planRoute(w, v.faction, nextNode, destNode, forRepair, v);
  const back = onCrossing ? null : planRoute(w, v.faction, prevNode, destNode, forRepair, v);
  const cf = fwd ? fwd.time + (e.len - v.s) / sp : Infinity, cb = back ? back.time + v.s / sp + 8 : Infinity;
  if (!isFinite(cf) && !isFinite(cb)) return false;
  let cur = Infinity;
  if (!force && v.destNode === destNode) { cur = (e.len - v.s) / sp; for (let i = v.ri + 1; i < v.route.length; i++) { const ee = w.map.edges[v.route[i].e]; if (!w.edgeSafe[v.faction][ee.id]) { cur = Infinity; break; } cur += ee.len / edgeSpeed(w, ee, v) + (ee.crossing >= 0 ? crossingPenalty(w, w.crossings[ee.crossing], forRepair) : 0); } }
  const best = Math.min(cf, cb);
  if (!force && best > cur - 10) { v.epoch = w.routeEpoch; return true; }
  if (cf <= cb) v.route = [leg, ...fwd!.route];
  else { v.route = [{ e: leg.e, d: (leg.d > 0 ? -1 : 1) as 1 | -1 }, ...back!.route]; v.s = e.len - v.s; v.timer = 3; w.hist(R('vehicle', v.id), 'Turned round to take another road.'); }
  v.ri = 0; v.destNode = destNode; v.destSite = destSite; v.epoch = w.routeEpoch; v.eta = w.t + best; v.lock = releaseLock(w, v); v.committed = -1;
  if (v.state !== 'disabled') v.state = 'driving';
  return true;
}
export function nearestNode(w: World, x: number, y: number): number { let b = 0, bd = 1e12; for (const n of w.map.nodes) { const d = (n.x - x) ** 2 + (n.y - y) ** 2; if (d < bd) { bd = d; b = n.id; } } return b; }

export function remainingTime(w: World, v: Vehicle): number {
  if (!v.route.length || v.ri >= v.route.length) return 0;
  let tme = 0; for (let i = v.ri; i < v.route.length; i++) { const e = w.map.edges[v.route[i].e]; tme += (i === v.ri ? e.len - v.s : e.len) / edgeSpeed(w, e, v); if (e.crossing >= 0 && i > v.ri) { const c = w.crossings[e.crossing]; if (c.state === 'blocked' || c.state === 'damaged') tme += Math.max(15, c.estClear - w.t) + c.queue.indexOf(v.id) * 6; } }
  return tme;
}

/** A vehicle stops working: engine failure or shell damage. On a narrow bridge it closes the crossing. */
export function disable(w: World, v: Vehicle, cause: string) {
  if (v.state === 'disabled') return;
  const onRoad = v.atSite < 0 && v.route.length > 0 && v.ri < v.route.length;
  v.resume = v.state === 'manoeuvre' ? v.mThen : v.state; if (v.state === 'manoeuvre') { v.x = v.mx; v.y = v.my; }
  v.state = 'disabled'; v.speed = 0; v.work = 0; v.waitReason = cause; v.waitSince = w.t;
  const e = onRoad ? w.map.edges[v.route[v.ri].e] : null; const c = e && e.crossing >= 0 ? w.crossings[e.crossing] : null;
  if (c && c.kind === 'bridge') {
    c.state = 'blocked'; c.blockedBy = v.id; c.since = w.t; c.knownT = w.t + 18; c.estClear = w.t + 150; c.holder = v.id; v.lock = c.id;
    w.event('blocked', `${v.name} has ${cause === 'hit' ? 'been hit' : 'broken down'} on the ${c.name}. The crossing is blocked.`, v.x, v.y, { place: c.place, refs: [R('vehicle', v.id), R('crossing', c.id)], imp: 3, faction: v.faction });
  } else {
    w.event('breakdown', `${v.name} ${cause === 'hit' ? 'was hit and is disabled' : 'has broken down'} near ${w.map.landmarks[w.nearPlace(v.x, v.y)].name}.`, v.x, v.y, { refs: [R('vehicle', v.id)], imp: 2, faction: v.faction });
  }
  w.pushFx({ type: 'clank', x: v.x, y: v.y });
}
/** Put a disabled vehicle back on the road (called when a recovery crew finishes, or by the scenario panel). */
export function restore(w: World, v: Vehicle, by: string) {
  if (v.state !== 'disabled') return;
  v.cond = 0.8; v.wearLeft = 6000 + (v.id * 977) % 9000; v.waitReason = ''; v.state = v.atSite >= 0 ? (v.resume === 'queued' || v.resume === 'driving' ? 'idle' : v.resume) : 'driving';
  const c = v.lock >= 0 ? w.crossings[v.lock] : null;
  if (c && c.blockedBy === v.id) {
    c.state = 'open'; c.blockedBy = -1; c.crew = -1; w.routeEpoch++;
    w.event('reopened', `${by} has ${v.name} moving again. The ${c.name} is open after ${Math.round((w.t - c.since) * 6 / 60)} minutes.`, v.x, v.y, { place: c.place, refs: [R('crossing', c.id), R('vehicle', v.id)], imp: 3, faction: v.faction });
  } else w.event('repaired', `${by} has ${v.name} running again.`, v.x, v.y, { refs: [R('vehicle', v.id)], imp: 1, faction: v.faction });
}

export function stepCrossings(w: World) {
  for (const c of w.crossings) {
    if (c.kind === 'level') {
      const line = w.map.rails[c.rail]; const tr = w.trains.find((t) => t.faction === line.faction)!;
      const near = (tr.state === 'inbound' || tr.state === 'outbound' || tr.state === 'held') && tr.s > line.crossingS - 230 && tr.s < line.crossingS + 150;
      if (near && c.state === 'open') { c.state = 'closed'; c.since = w.t; }
      if (!near && c.state === 'closed') c.state = 'open';
      if (c.state === 'closed' && w.tick % 8 === 0) { const p = w.pos(R('crossing', c.id)); w.pushFx({ type: 'bell', x: p.x, y: p.y }); }
      continue;
    }
    if (c.state !== 'open' && !c.told && w.t >= c.knownT) { c.told = true; w.routeEpoch++; } else if (c.state === 'open') c.told = false;
    for (let i = c.queue.length - 1; i >= 0; i--) { const v = w.vehicles[c.queue[i]]; if (v.waitRef?.k !== 'crossing' || v.waitRef.id !== c.id || (v.state !== 'queued')) c.queue.splice(i, 1); }
    if (c.holder >= 0) { const h = w.vehicles[c.holder]; if (h.lock !== c.id) c.holder = -1; }
    if (c.state === 'open' && c.holder < 0 && c.queue.length) {
      let best = -1, bs = -1;
      for (const id of c.queue) { const v = w.vehicles[id]; if (!atStopLine(w, v)) continue; const sc = (w.t - v.waitSince) + (v.kind === 'ambulance' && v.passengers.length ? 25 : 0) + 0.001 * (1000 - id); if (sc > bs) { bs = sc; best = id; } }
      if (best >= 0) { c.holder = best; const v = w.vehicles[best]; v.lock = c.id; v.state = 'driving'; v.waitReason = ''; v.waitRef = null; v.committed = -1; c.queue.splice(c.queue.indexOf(best), 1); }
    }
  }
}
function atStopLine(w: World, v: Vehicle): boolean { if (v.ri >= v.route.length) return false; const e = w.map.edges[v.route[v.ri].e]; return v.s >= e.len - 9 || (e.crossing >= 0 && v.s <= 1); }

const laneKey = (l: Leg) => l.e * 2 + (l.d > 0 ? 1 : 0);

export function stepVehicles(w: World) {
  const lanes = new Map<number, Vehicle[]>();
  for (const v of w.vehicles) {
    if (v.atSite >= 0 || !v.route.length || v.ri >= v.route.length || v.state === 'manoeuvre') continue;
    const k = laneKey(v.route[v.ri]); let a = lanes.get(k); if (!a) lanes.set(k, (a = [])); a.push(v);
  }
  for (const v of w.vehicles) {
    if (v.crewOut && (v.state === 'driving' || v.state === 'manoeuvre')) continue; // nobody drives off while the crew is still on the ground
    switch (v.state) {
      case 'manoeuvre': {
        const dx = v.mx - v.x, dy = v.my - v.y, d = Math.hypot(dx, dy); const sp = 16 * DT;
        if (d <= sp) {
          v.x = v.mx; v.y = v.my; if (!isNaN(v.ma)) v.ang = v.ma; v.state = v.mThen; v.timer = 0;
          if (v.state === 'driving' && !v.route.length) drive(w, v, lanes);
        } else { v.x += (dx / d) * sp; v.y += (dy / d) * sp; v.ang = turn(v.ang, Math.atan2(dy, dx), 5 * DT); }
        break;
      }
      case 'driving': case 'queued': case 'waiting':
        if (v.atSite >= 0) stepJob(w, v); else drive(w, v, lanes);
        break;
      case 'disabled': break;
      default: stepJob(w, v);
    }
  }
}

function turn(a: number, b: number, max: number): number { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + Math.max(-max, Math.min(max, d)); }

function drive(w: World, v: Vehicle, lanes: Map<number, Vehicle[]>) {
  if (!v.route.length || v.ri >= v.route.length) { if (!arrived(w, v)) { v.state = 'waiting'; } return; }
  if (v.timer > 0) { v.timer -= DT; return; }
  if (v.ri === v.route.length - 1 && v.s >= w.map.edges[v.route[v.ri].e].len - 0.01 && v.state === 'waiting') {
    if (arrived(w, v)) v.lock = releaseLock(w, v);
    return;
  }
  // reconsider the route only when the dispatcher's picture has changed
  if (v.epoch !== w.routeEpoch) {
    if (v.committed >= 0 && w.t - v.waitSince < 150 && w.crossings[v.committed].state !== 'open') v.epoch = w.routeEpoch;
    else if (v.kind === 'recovery' || v.kind === 'engineer') v.epoch = w.routeEpoch;
    else {
      const before = v.route.map((l) => l.e).join(',');
      if (!retarget(w, v, v.destNode, v.destSite, false)) { v.state = 'waiting'; v.waitReason = `Halted: no safe route to ${w.sites[v.destSite]?.name ?? 'destination'}`; v.epoch = w.routeEpoch - 1; v.timer = 5; return; }
      if (v.route.map((l) => l.e).join(',') !== before) {
        const blocked = w.crossings.find((c) => c.kind === 'bridge' && c.state !== 'open');
        w.event('reroute', `${v.name} is taking another road${blocked ? ` to avoid the ${blocked.name}` : ''}. New ETA ${clock(w, v.eta)}.`, v.x, v.y, { refs: blocked ? [R('vehicle', v.id), R('crossing', blocked.id)] : [R('vehicle', v.id)], imp: blocked ? 2 : 1, faction: v.faction });
        if (v.waitRef?.k === 'crossing') { v.waitRef = null; v.waitReason = ''; }
      }
    }
  }
  const leg = v.route[v.ri]; const e = w.map.edges[leg.e]; const special = (v.kind === 'recovery' || v.kind === 'engineer') && !!v.job && (v.job.type === 'recover' || v.job.type === 'repair');
  let vmax = edgeSpeed(w, e, v); let limit = e.len; let why = ''; let whyRef: Vehicle['waitRef'] = null;
  // a crossing on the current edge that we do not hold (journey began on it)
  if (e.crossing >= 0 && w.crossings[e.crossing].kind === 'bridge' && v.lock !== e.crossing) {
    const c = w.crossings[e.crossing];
    if (c.holder < 0 && c.state === 'open' && !c.queue.length) { c.holder = v.id; v.lock = c.id; }
    else if (!special) { limit = v.s; why = c.state !== 'open' ? `Held at the ${c.name}: crossing closed` : `Waiting to cross the ${c.name} (single lane)`; whyRef = R('crossing', c.id); }
  }
  // stop line before a crossing
  const next = v.route[v.ri + 1];
  if (next) {
    const ne = w.map.edges[next.e];
    if (ne.crossing >= 0) {
      const c = w.crossings[ne.crossing];
      if (c.kind === 'level') { if (c.state === 'closed') { limit = e.len - 8; why = `Waiting at the ${c.name}: gates closed for a train`; whyRef = R('crossing', c.id); } }
      else if (v.lock !== c.id) {
        limit = e.len - 8;
        if (c.state !== 'open') { const b = c.blockedBy >= 0 ? w.vehicles[c.blockedBy] : null; why = b ? `Queued at the ${c.name} behind ${b.name} (disabled on the bridge)` : `Queued at the ${c.name}: span damaged, awaiting engineers`; }
        else why = `Waiting to cross the ${c.name} (single lane)`;
        whyRef = R('crossing', c.id);
      }
    }
  }
  // keep distance from the vehicle ahead in this lane
  if (!special) {
    const lane = lanes.get(laneKey(leg));
    if (lane) for (const o of lane) {
      if (o === v || o.s <= v.s || (o.state === 'disabled' && e.crossing < 0)) continue;
      if (o.s - 15 < limit) { limit = o.s - 15; if (o.state === 'queued' || o.state === 'disabled') { why = o.waitReason; whyRef = o.waitRef; if (o.state === 'disabled') { why = `Stopped behind ${o.name} (disabled)`; whyRef = R('vehicle', o.id); } } else if (o.state === 'waiting') { why = o.waitReason || `Waiting behind ${o.name}`; whyRef = o.waitRef; } else { why = ''; whyRef = null; } }
    }
    if (next && limit >= e.len - 0.01) { // room to enter the next road?
      const nl = lanes.get(laneKey(next)); if (nl) for (const o of nl) if (o !== v && o.s < 15 && !(o.state === 'disabled' && w.map.edges[next.e].crossing < 0)) { limit = e.len - 1; if (o.state === 'queued' || o.state === 'waiting') { why = o.waitReason; whyRef = o.waitRef; } }
    }
  }
  const advance = (): boolean => {
    if (v.ri + 1 < v.route.length) {
      const ne = w.map.edges[v.route[v.ri + 1].e];
      if (v.lock >= 0 && ne.crossing !== v.lock) v.lock = releaseLock(w, v);
      v.ri++; v.s = 0; return false;
    }
    v.s = e.len; place(w, v, e, leg);
    if (arrived(w, v)) { v.lock = releaseLock(w, v); return true; }
    v.state = 'waiting'; v.speed = 0; return false;
  };
  const room = limit - v.s;
  if (limit >= e.len - 0.001 && room <= 0.06 && (v.state === 'driving' || v.state === 'queued')) { v.state = 'driving'; if (advance()) return; }
  else if (room <= 0.05) {
    v.speed = 0;
    if (whyRef?.k === 'crossing') {
      const c = w.crossings[whyRef.id];
      if (v.state !== 'queued') { v.state = 'queued'; v.waitSince = w.t; if (c.state !== 'open' && w.t < c.knownT) v.committed = c.id; if (c.state !== 'open') w.hist(R('vehicle', v.id), why, [whyRef]); }
      if (c.kind === 'bridge' && !c.queue.includes(v.id)) c.queue.push(v.id);
      v.waitReason = why; v.waitRef = whyRef;
      if (special && (v.job!.type === 'repair' ? v.job!.target === c.id : c.blockedBy === v.job!.target)) { v.state = 'working'; v.work = 0; }
    } else if (why) { v.waitReason = why; v.waitRef = whyRef; if (v.state === 'driving') v.waitSince = w.t; v.state = 'waiting'; }
    if (w.tick % 10 === 0) v.eta = w.t + remainingTime(w, v);
  } else {
    if (v.state !== 'driving') { v.state = 'driving'; v.waitReason = ''; v.waitRef = null; }
    v.speed = Math.min(vmax, v.speed + 30 * DT, room / DT * 0.5 + 4);
    const step = Math.min(room, v.speed * DT); v.s += step; v.odo += step; v.fuel = Math.max(0, v.fuel - step * 0.012);
    const hump = e.crossing >= 0 && w.crossings[e.crossing].kind === 'bridge';
    v.wearLeft -= step * (hump ? 3 : 1) * (1.7 - v.cond) * (1 + 0.45 * w.weather.wet);
    if (special && v.job!.type === 'recover') { const tg = w.vehicles[v.job!.target]; if (Math.hypot(tg.x - v.x, tg.y - v.y) < 26) { v.state = 'working'; v.work = 0; v.speed = 0; } }
    if (v.wearLeft <= 0 && v.state === 'driving' && (!hump || Math.abs(v.s - e.len / 2) < 12)) { place(w, v, e, leg); disable(w, v, 'engine failure'); return; }
    if (v.s >= e.len - 0.01 && v.state === 'driving') { if (advance()) return; }
    if (w.tick % 10 === 0) v.eta = w.t + remainingTime(w, v);
  }
  if (v.atSite < 0 && v.ri < v.route.length) place(w, v, w.map.edges[v.route[v.ri].e], v.route[v.ri]);
}
function place(w: World, v: Vehicle, e: RoadEdge, leg: Leg) {
  const p = pointAt(e, v.s, leg.d); const off = e.crossing >= 0 && w.crossings[e.crossing].kind === 'bridge' ? 0 : (v.kind === 'recovery' || v.kind === 'engineer') && v.job && v.job.type !== 'return' ? -3.2 : 3.2;
  v.x = p.x - Math.sin(p.a) * off; v.y = p.y + Math.cos(p.a) * off; v.ang = turn(v.ang, p.a, 6 * DT);
}
function clock(w: World, t: number): string { const s = Math.floor(13 * 3600 + 40 * 60 + t * 6) % 86400; return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`; }

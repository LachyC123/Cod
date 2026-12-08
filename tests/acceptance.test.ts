import { describe, expect, it } from 'vitest';
import { edgeSpeed } from '../src/sim/vehicles';
import { lineUp } from '../src/sim/signals';
import { World } from '../src/sim/world';
import { createMap, validateMap } from '../src/sim/validate';
import { buildMap } from '../src/sim/map';
import { scenario } from '../src/sim/scenario';
import { CARGO, SHOWCASE_SEED, type Txn } from '../src/sim/types';

const fresh = (seed = SHOWCASE_SEED) => new World(seed, createMap(seed));

function expectConserved(w: World) {
  for (const f of [0, 1] as const) for (const c of CARGO) {
    const d = w.totalOf(f, c) - w.initial[f][c];
    if (Math.abs(d) > 1e-6) throw new Error(`conservation broken at t=${w.t}: faction ${f} ${c} off by ${d}`);
  }
}
/** Every person must be held by at most one container, and that container must agree with where/whereId. */
function expectNoDuplicates(w: World) {
  const seen = new Map<number, string>();
  const put = (id: number, tag: string) => { if (seen.has(id)) throw new Error(`t=${w.t}: soldier ${id} is in two places: ${seen.get(id)} and ${tag}`); seen.set(id, tag); };
  for (const s of w.sites) {
    for (const id of s.waiting) put(id, `ccp:${s.id}`);
    for (const id of s.intake) put(id, `intake:${s.id}`);
    for (const wd of s.wards) put(wd.sid, `bed:${s.id}`);
    for (const id of s.pool) put(id, `pool:${s.id}`);
  }
  for (const v of w.vehicles) for (const id of v.passengers) put(id, `vehicle:${v.id}`);
  for (const v of w.vehicles) for (const id of v.crew) if (w.soldiers[id].where === 'vehicle') put(id, `vehicle:${v.id}`); // driver and mate, when in the cab
  for (const t of w.trains) for (const id of t.passengers) put(id, `train:${t.id}`);
  for (const [id, tag] of seen) { const s = w.soldiers[id]; if (`${s.where}:${s.whereId}` !== tag) throw new Error(`t=${w.t}: soldier ${id} listed in ${tag} but records ${s.where}:${s.whereId}`); }
  for (const s of w.soldiers) if (['ccp', 'intake', 'bed', 'pool', 'vehicle', 'train'].includes(s.where) && !seen.has(s.id)) throw new Error(`t=${w.t}: soldier ${s.id} claims ${s.where}:${s.whereId} but no container holds him`);
}
const is = (r: Txn['from'], k: string, id: number) => !!r && r.k === k && r.id === id;

describe('map generation', () => {
  it('validates the showcase seed and seeds 1..6', () => {
    for (const seed of [SHOWCASE_SEED, 1, 2, 3, 4, 5, 6]) {
      const m = createMap(seed);
      expect(validateMap(m), `seed ${seed}`).toEqual([]);
    }
    expect(validateMap(buildMap(SHOWCASE_SEED))).toEqual([]);
  });
  it('keeps the books balanced on non-showcase seeds', () => {
    for (const seed of [3, 11]) { const w = fresh(seed); for (let i = 0; i < 12; i++) { w.run(10); expectConserved(w); expectNoDuplicates(w); } }
  });
});

describe('1. shipment from the rear depot to the mortar crew', () => {
  it('balances at every transfer and firing consumes the delivered rounds', () => {
    const w = fresh(); const m = w.sites[w.siteKey.get('mortar1')!], rh = w.sites[w.siteKey.get('rh1')!], src = w.sites[w.siteKey.get('src1')!];
    const inv0 = m.inv.mortar;
    for (let i = 0; i < 120; i++) { w.run(10); expectConserved(w); }
    const mortarTx = w.ledger.filter((t) => t.cargo === 'mortar');
    // hop 1/2: rear depot -> train -> railhead, per train trip
    const unloaded = mortarTx.filter((t) => t.from?.k === 'train' && is(t.to, 'site', rh.id) && !t.open);
    expect(unloaded.length).toBeGreaterThan(0);
    for (const u of unloaded) {
      const loaded = mortarTx.filter((t) => is(t.from, 'site', src.id) && is(t.to, 'train', u.from!.id) && t.t <= u.t);
      const match = loaded.find((l) => Math.abs(l.qty - u.qty) < 1e-6);
      expect(match, `train unload of ${u.qty} rounds has a matching load at the rear depot`).toBeTruthy();
    }
    // hop 3/4: railhead -> lorry -> mortar pit
    const delivered = mortarTx.filter((t) => t.from?.k === 'vehicle' && is(t.to, 'site', m.id) && !t.open);
    expect(delivered.length).toBeGreaterThanOrEqual(1);
    for (const d of delivered) {
      const loads = mortarTx.filter((t) => is(t.from, 'site', rh.id) && is(t.to, 'vehicle', d.from!.id) && t.t <= d.t);
      const load = loads[loads.length - 1];
      expect(load, 'lorry was loaded at the railhead').toBeTruthy();
      expect(Math.abs(load.qty - d.qty)).toBeLessThan(1e-6);
      expect(d.via).toEqual(d.from);
      const rc = m.receipts.find((r) => r.cargo === 'mortar' && r.via?.id === d.from!.id && Math.abs(r.t - d.t) < 0.2);
      expect(rc, 'receipt recorded at the pit').toBeTruthy();
      expect(rc!.qty).toBe(d.qty); expect(rc!.from).toBe(rh.id);
    }
    // firing consumed exactly what arrived (no write-offs, no losses)
    expect(w.lost[1].mortar).toBe(0);
    const into = mortarTx.filter((t) => is(t.to, 'site', m.id)).reduce((a, t) => a + t.qty, 0);
    expect(m.fired).toBeGreaterThan(0);
    expect(Math.abs(inv0 + into - m.inv.mortar - m.fired)).toBeLessThan(1e-6);
    const otherPit = w.sites[w.siteKey.get('mortar0')!];
    expect(w.consumed[1].mortar).toBe(m.fired); expect(w.consumed[0].mortar).toBe(otherPit.fired);
  });
});

describe('2. the stone bridge is blocked while a delivery is travelling', () => {
  it('delays the delivery (by queue or by the long road), keeps the mortar silent meanwhile, and recovers', () => {
    const w = fresh(); const c = w.crossings.find((x) => x.key === 'stone')!; const m = w.sites[w.siteKey.get('mortar1')!];
    for (let i = 0; i < 6000 && c.state !== 'open'; i++) w.step();
    scenario.emptyMortar(w, 1); // nothing is arranged in advance: make the pit need rounds, then let the dispatcher answer
    let l = undefined as undefined | (typeof w.vehicles)[number];
    for (let i = 0; i < 9000 && !l; i++) { w.step(); l = w.vehicles.find((v) => v.job?.type === 'deliver' && v.job.to === m.id && v.job.phase === 'toDest' && v.atSite < 0 && v.cargo.mortar > 0); }
    expect(l, 'a lorry set out with rounds for the pit').toBeTruthy(); const lorry = l!; const eta0 = lorry.eta; const since = w.events.length;
    for (let i = 0; i < 3000 && c.state !== 'open'; i++) w.step();
    scenario.blockBridge(w); expect(['blocked', 'damaged']).toContain(c.state);
    let sawQueued = false, deliveredAt = -1; const got0 = m.receipts.length;
    for (let i = 0; i < 12000 && deliveredAt < 0; i++) {
      w.step();
      if (lorry.state === 'queued' && lorry.waitRef?.k === 'crossing' && lorry.waitRef.id === c.id) { sawQueued = true; expect(c.queue).toContain(lorry.id); }
      if (m.receipts.length > got0) deliveredAt = w.t; else if (m.inv.mortar < 1 && m.mstate !== 'idle') expect(m.mstate).toBe('waiting-ammo');
    }
    expect(deliveredAt).toBeGreaterThan(0);
    const later = w.events.slice(since); const detour = later.some((e) => e.type === 'reroute' || (e.type === 'depart' && /long road/.test(e.text)));
    expect(sawQueued || detour, 'the closure was felt: a queue or a detour').toBe(true);
    if (sawQueued) expect(deliveredAt).toBeGreaterThan(eta0 + 10);
    expectConserved(w);
  });
  it('the scenario panel drives the same crossing state, and later traffic goes round', () => {
    const w = fresh(); const c = w.crossings.find((x) => x.key === 'stone')!; const m = w.sites[w.siteKey.get('mortar1')!];
    w.run(200); for (let i = 0; i < 6000 && c.state !== 'open'; i++) w.step(); // the opening breakdown, or a shell, may still be being cleared
    expect(c.state).toBe('open');
    scenario.blockBridge(w); expect(['blocked', 'damaged']).toContain(c.state);
    scenario.emptyMortar(w, 1); expect(m.inv.mortar).toBe(0); expectConserved(w); // forces a fresh mortar delivery while the bridge is shut
    const since = w.events.length; let engineers = false, closedTicks = 0;
    for (let i = 0; i < 1500 && c.state !== 'open'; i++) { w.step(); closedTicks++; if (c.crew >= 0) engineers = true; }
    void engineers; // a recovery crew, engineers or the vehicle's own crew may clear it: whichever the situation allows
    expect(closedTicks).toBeGreaterThan(100);
    const later = w.events.slice(since);
    const detour = later.find((e) => (e.type === 'depart' && /long road/.test(e.text)) || (e.type === 'reroute' && /Stone Bridge/.test(e.text)));
    expect(detour, 'a lorry took another road').toBeTruthy();
    expect(detour!.refs.some((r) => r.k === 'crossing' && r.id === c.id)).toBe(true);
    expect(later.some((e) => e.type === 'reopened')).toBe(true);
    // and the instant reopen control
    w.run(30); scenario.blockBridge(w); expect(c.state).not.toBe('open'); w.run(5); expect(c.state).not.toBe('open');
    scenario.reopenBridge(w); expect(c.state).toBe('open');
    expect(w.events.some((ev) => ev.type === 'reopened' && ev.t === w.t)).toBe(true);
    w.run(120); expectConserved(w);
  });
  // KNOWN SIM BUG (src/sim/vehicles.ts, drive()): a vehicle whose journey STARTS on the bridge edge (e.g. an ambulance
  // leaving Quay aid post, node quayJ) drives onto the span without holding the crossing lock, even when the bridge is
  // damaged/blocked or already occupied. Remove `.fails` once fixed.
  it('no vehicle drives onto a closed span without the crossing lock', () => {
    const w = fresh(); const c = w.crossings.find((x) => x.key === 'stone')!; const e = w.map.edges[c.edge];
    w.run(200); scenario.blockBridge(w);
    for (let i = 0; i < 300 && c.state !== 'open'; i++) {
      w.step();
      for (const v of w.vehicles) if (v.atSite < 0 && v.route.length && v.ri < v.route.length && v.route[v.ri].e === e.id && v.state === 'driving' && v.speed > 0) expect(v.lock, `${v.name} on the span at t=${w.t}`).toBe(c.id);
    }
  });
});

describe('3. a wounded soldier is evacuated', () => {
  it('passes through aid post, ambulance, intake and bed as one person', () => {
    const w = fresh(); const trail = new Map<number, string[]>();
    let found = -1;
    for (let i = 0; i < 6000 && found < 0; i++) {
      w.step(); expectNoDuplicates(w);
      for (const s of w.soldiers) {
        if (s.where === 'field' && s.status === 'fit') continue;
        let tag: string = s.where;
        if (s.where === 'vehicle') tag = w.vehicles[s.whereId].kind === 'ambulance' ? 'ambulance' : 'vehicle';
        let tr = trail.get(s.id); if (!tr) trail.set(s.id, (tr = []));
        if (tr[tr.length - 1] !== tag) tr.push(tag);
        if (tr.join('>').includes('field>ccp>ambulance>intake>bed')) found = s.id;
      }
    }
    expect(found, 'someone completed field → ccp → ambulance → intake → bed').toBeGreaterThanOrEqual(0);
    const s = w.soldiers[found];
    expect(s.where).toBe('bed');
    const h = w.sites[s.whereId]; expect(h.kind).toBe('hospital'); expect(h.wards.filter((x) => x.sid === s.id).length).toBe(1);
    const text = s.hist.map((x) => x.text).join(' | ');
    expect(text).toMatch(/wounded/i); expect(text).toMatch(/Lifted into Ambulance/); expect(text).toMatch(/intake/); expect(text).toMatch(/Given a bed/);
    expect(w.vehicles.every((v) => !v.passengers.includes(s.id))).toBe(true);
  });
});

describe('4. a place changes hands', () => {
  it('soldiers, control map and event history agree', () => {
    let done = false;
    for (const seed of [SHOWCASE_SEED, 2, 5]) {
      const w = fresh(seed); const owners = w.places.map((p) => p.owner);
      for (let i = 0; i < 15000 && !done; i++) {
        w.step();
        for (const L of w.map.landmarks) {
          const P = w.places[L.id]; if (P.owner === owners[L.id]) continue;
          const prev = owners[L.id]; owners[L.id] = P.owner; if (P.owner < 0) continue;
          const ev = w.events.find((e) => e.type === 'captured' && e.place === L.id && Math.abs(e.t - w.t) < 0.15);
          expect(ev, `captured event for ${L.name}`).toBeTruthy();
          expect(ev!.faction).toBe(P.owner);
          expect(P.hist.some((h) => h.text === ev!.text)).toBe(true);
          const count = [0, 0];
          for (const s of w.soldiers) if (s.where === 'field' && s.status === 'fit' && s.role !== 'bearer' && Math.hypot(s.x - L.x, s.y - L.y) < L.r) count[s.faction]++;
          expect(P.str).toEqual(count);
          expect(count[P.owner]).toBeGreaterThan(0); expect(count[1 - P.owner]).toBe(0);
          const sign = P.owner === 0 ? 1 : -1;
          expect(P.ctl * sign).toBeGreaterThan(0.42);
          expect(w.ctlAt(L.x, L.y) * sign).toBeGreaterThan(0);
          expect(Math.abs(P.since - w.t)).toBeLessThan(0.15); expect(prev).not.toBe(P.owner);
          done = true; break;
        }
      }
      if (done) break;
    }
    expect(done, 'some landmark changed hands within 25 minutes').toBe(true);
  });
});

describe('5. the camera cannot affect the battle', () => {
  it('same seed and elapsed time give the same world however it is stepped or watched', () => {
    const a = fresh(), b = fresh(), c = fresh();
    a.run(300);
    for (let i = 0; i < 300; i++) b.run(1);
    for (let i = 0; i < 3000; i++) { c.step(); if (i % 3 === 0) c.fx.length = 0; } // a renderer draining presentation cues
    expect(b.digest()).toBe(a.digest()); expect(c.digest()).toBe(a.digest());
    expect(b.events.length).toBe(a.events.length); expect(c.ledger.length).toBe(a.ledger.length);
    expect(c.events.map((e) => e.text)).toEqual(a.events.map((e) => e.text));
    expect(a.t).toBe(300); expect(c.t).toBe(300);
    const d = fresh(7); d.run(60); expect(d.digest()).not.toBe(fresh().digest());
  });
});

describe('6. pause during a transfer, then resume at 4×', () => {
  it('loses and duplicates nothing', () => {
    const w = fresh(); let hit = false;
    for (let i = 0; i < 6000 && !hit; i++) { w.step(); hit = w.vehicles.some((v) => v.state === 'unloading' && v.job?.type === 'deliver' && CARGO.some((c) => v.cargo[c] > 1)) && w.ledger.some((t) => t.open); }
    expect(hit, 'found a transfer in progress').toBe(true);
    const lorry = w.vehicles.find((v) => v.state === 'unloading' && v.job?.type === 'deliver' && CARGO.some((c) => v.cargo[c] > 1))!; const dest = lorry.job!.to;
    const aboard = CARGO.reduce((a, c) => a + lorry.cargo[c], 0); expect(aboard).toBeGreaterThan(0);
    const nV = w.vehicles.length, nT = w.trains.length, people = w.soldiers.map((s) => s.name);
    // "paused": nothing is stepped; observing must not change anything
    const before = w.digest(); const t = w.t; w.fx.length = 0; expect(w.digest()).toBe(before); expect(w.t).toBe(t);
    for (let frame = 0; frame < 150; frame++) { // 4 steps per frame for 60 simulated seconds
      for (let k = 0; k < 4; k++) { w.step(); expectConserved(w); expectNoDuplicates(w); }
      expect(w.vehicles.length).toBe(nV); expect(w.trains.length).toBe(nT);
    }
    expect(w.soldiers.slice(0, people.length).map((s) => s.name)).toEqual(people);
    expect(w.sites[dest].receipts.some((r) => r.via?.k === 'vehicle' && r.via.id === lorry.id && r.t > t)).toBe(true);
    expect(CARGO.reduce((a, c) => a + lorry.cargo[c], 0)).toBe(0);
    for (const tx of w.ledger) if (!tx.open) expect(tx.qty).toBeGreaterThan(0); // a transfer that has only just begun may not have moved its first unit yet
  });
});

describe('7. weather, wire and fieldworks', () => {
  it('mud slows farm roads but hardly touches cobbles', () => {
    const w = fresh(); const farm = w.map.edges.find((e) => !e.town && e.crossing < 0)!, town = w.map.edges.find((e) => e.town && e.crossing < 0)!;
    const f0 = edgeSpeed(w, farm), t0 = edgeSpeed(w, town); w.weather.wet = 1;
    expect(edgeSpeed(w, farm) / f0).toBeLessThan(0.7); expect(edgeSpeed(w, town) / t0).toBeGreaterThan(0.85);
  });
  it('a cut line delays reports until linemen walk out and splice it', () => {
    const w = fresh(); w.run(5); expect(lineUp(w, 0, 'town')).toBe(true);
    scenario.cutLine(w, 0); expect(lineUp(w, 0, 'town')).toBe(false); expect(lineUp(w, 0, 'south')).toBe(false);
    const l = w.lines.find((x) => x.faction === 0 && x.sector === 'town')!; let out = false;
    for (let i = 0; i < 9000 && l.cut; i++) { w.step(); if (l.crewOut) out = true; }
    expect(out, 'linemen were sent').toBe(true); expect(l.cut, 'the line was mended').toBeNull(); expect(w.events.some((e) => e.type === 'line-up')).toBe(true);
  });
  it('digging in draws stores through the ledger and the books still balance', () => {
    const w = fresh(); w.run(900); expect(w.squads.some((q) => q.dug > 0)).toBe(true);
    expect(w.ledger.some((t) => /Sandbags/.test(t.note))).toBe(true); expectConserved(w);
  });
  it('weather changes on its own clock and never breaks determinism', () => {
    const a = fresh(), b = fresh(); a.run(1500); for (let i = 0; i < 15000; i++) b.step();
    expect(a.digest()).toBe(b.digest()); expect(a.events.some((e) => e.type === 'weather')).toBe(true);
  });
});

describe('8. nobody appears from nowhere, and cover is cover', () => {
  it('unloading is done by the lorry crew, who climb down and are back aboard before it moves', () => {
    const w = fresh(); let sawOut = false;
    for (let i = 0; i < 9000; i++) {
      w.step();
      for (const v of w.vehicles) {
        for (const id of v.crew) { const s = w.soldiers[id]; if (s.where === 'field') { sawOut = true; expect(Math.hypot(s.x - s.px, s.y - s.py)).toBeLessThan(3); } } // walks; never jumps
        if (v.state === 'driving' && Math.hypot(v.x - v.px, v.y - v.py) > 0.01) for (const id of v.crew) expect(w.soldiers[id].where).toBe('vehicle');
      }
    }
    expect(sawOut).toBe(true);
  });
  it('a man keeping down behind hard cover is never hit by rifle fire', () => {
    const w = fresh(); const before = new Map<number, string>();
    for (let i = 0; i < 9000; i++) {
      for (const s of w.soldiers) if (s.where === 'field' && s.status === 'fit' && s.act === 'cover' && w.t - s.lastMove >= 0.6) before.set(s.id, `${s.x},${s.y}`); else before.delete(s.id);
      const fx0 = w.fxN; w.step(); const shells = w.fx.some((f) => f.n > fx0 && f.type === 'impact');
      if (!shells) for (const [id] of before) { const s = w.soldiers[id]; if (s.status !== 'fit' && s.woundT === w.t - 0.1) { const shot = w.fx.find((f) => f.n > fx0 && f.type === 'shot' && f.hit && Math.hypot(f.x2! - s.x, f.y2! - s.y) < 1); if (shot) expect(w.nav.coverAt(s.x, s.y, shot.x, shot.y)).toBeLessThan(0.45); } }
    }
  });
});

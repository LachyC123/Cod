import type { Faction } from './types';
import { R, type World } from './world';
import { damageCrossing, disable, restore } from './vehicles';
import { surge } from './medical';
import { setWeather } from './weather';
import { cutLine } from './signals';
import type { WeatherKind } from './types';

/**
 * Development interventions. Each one acts through the same inventories, crossings, signals and
 * hospital queues the simulation uses for itself, so the consequences play out by the ordinary rules.
 */
export const scenario = {
  /** Hold (or release) a faction's supply train at the signal outside its railhead. */
  holdRail(w: World, f: Faction, hold: boolean) { w.dev.railHold[f] = hold; },
  /** Close the stone bridge: disable a vehicle that is on it, otherwise damage the span. */
  blockBridge(w: World, key = 'stone') {
    const c = w.crossings.find((x) => x.key === key)!; if (c.state !== 'open') return;
    const on = w.vehicles.find((v) => v.lock === c.id && v.state !== 'disabled' && v.atSite < 0 && v.route[v.ri]?.e === c.edge && v.s > 4);
    if (on) disable(w, on, 'engine failure'); else damageCrossing(w, c, 'a demolition charge');
  },
  /** Reopen it at once: finish whatever repair is outstanding. */
  reopenBridge(w: World, key = 'stone') {
    const c = w.crossings.find((x) => x.key === key)!;
    if (c.blockedBy >= 0 && w.vehicles[c.blockedBy].state === 'disabled') restore(w, w.vehicles[c.blockedBy], 'A passing work party');
    if (c.state === 'damaged') { c.state = 'open'; c.crew = -1; c.work = 0; w.routeEpoch++; const p = w.pos(R('crossing', c.id)); w.event('reopened', `The ${c.name} has been made safe and is open again.`, p.x, p.y, { place: c.place, refs: [R('crossing', c.id)], imp: 3 }); }
    if (c.state === 'blocked') { c.state = 'open'; c.blockedBy = -1; w.routeEpoch++; }
  },
  /** Write off a mortar pit's ready rounds (damp charges condemned). */
  emptyMortar(w: World, f: Faction) {
    const m = w.sites.find((s) => s.kind === 'mortar' && s.faction === f)!; const n = m.inv.mortar; if (n <= 0) return;
    m.inv.mortar = 0; w.lose(f, 'mortar', n);
    w.ledger.push({ id: w.ledger.length, t: w.t, cargo: 'mortar', qty: n, from: R('site', m.id), to: null, via: null, note: 'Condemned as unsafe (scenario panel)', open: false });
    w.hist(R('site', m.id), `${n} rounds condemned as unsafe and written off.`);
  },
  /** Change the weather now; the usual weather clock carries on from there. */
  weather(w: World, kind: WeatherKind) { setWeather(w, kind); },
  /** Break a faction's telephone line (by default its trunk line to the town) at its midpoint. */
  cutLine(w: World, f: Faction, sector = 'town') { const l = w.lines.find((x) => x.faction === f && x.sector === sector); if (l) cutLine(w, l, l.pts[1].x, l.pts[1].y, 'a break (scenario panel)'); },
  /** Deliver a convoy of extra wounded to a faction's forward hospital. */
  patientSurge(w: World, f: Faction, n = 8) { const h = w.sites.find((s) => s.kind === 'hospital' && s.faction === f && s.key.length === 5)!; surge(w, h, n); },
};

import { FACTION_SHORT, type Faction, type Squad } from './types';
import { R, type World } from './world';
import { setOrder } from './combat';
import { lineUp } from './signals';

interface Report { at: number; t: number; place: number; squad: number; fit: number; owner: -1 | Faction; contested: boolean; seen: Map<number, number>; impractical: string }
export interface Commander {
  faction: Faction; inbox: Report[]; nextT: number;
  /** what headquarters believes about each place, and how old that belief is */
  known: { owner: -1 | Faction; enemy: number; t: number }[];
  lastAttack: Record<string, number>; aggression: number; log: { t: number; text: string }[];
}

export function newCommander(w: World, f: Faction): Commander {
  return { faction: f, inbox: [], nextT: 10 + f * 7, known: w.places.map((p) => ({ owner: p.owner, enemy: 0, t: 0 })), lastAttack: {}, aggression: w.wrng.range(0.45, 0.75), log: [] };
}

/** A squad's runner carries a situation report back. It arrives late and describes only what the squad could see. */
export function sendReport(w: World, q: Squad, fit: number) {
  const seen = new Map<number, number>(); for (const k of q.known) { const p = w.placeAt(k.x, k.y); if (p >= 0) seen.set(p, (seen.get(p) ?? 0) + 1); }
  const P = w.places[q.at];
  w.cmd[q.faction].inbox.push({ at: w.t + (lineUp(w, q.faction, q.sector) ? w.rng.range(3, 7) : w.rng.range(16, 30)), t: w.t, place: q.at, squad: q.id, fit, owner: P.owner, contested: P.contested, seen, impractical: q.impractical });
}

const age = (w: World, t: number) => { const m = Math.round(((w.t - t) * 6) / 60); return m <= 1 ? 'a minute ago' : `${m} minutes ago`; };

export function stepCommand(w: World) {
  for (const c of w.cmd) {
    for (let i = c.inbox.length - 1; i >= 0; i--) {
      const r = c.inbox[i]; if (r.at > w.t) continue; c.inbox.splice(i, 1);
      const k = c.known[r.place]; if (r.t >= k.t) { k.owner = r.owner; k.t = r.t; k.enemy = r.seen.get(r.place) ?? 0; }
      for (const [p, n] of r.seen) if (p !== r.place) { const kk = c.known[p]; if (r.t >= kk.t) { kk.enemy = n; kk.t = r.t; if (kk.owner === c.faction) kk.owner = -1; } }
    }
    if (w.t < c.nextT) continue; c.nextT = w.t + 30;
    decide(w, c);
  }
}

function decide(w: World, c: Commander) {
  const f = c.faction, LM = w.map.landmarks; const enemy = (1 - f) as Faction;
  const squads = w.squads.filter((q) => q.faction === f && q.kind === 'rifle');
  const info = new Map<number, { fit: number; exhausted: boolean; strong: boolean; locked: boolean }>();
  for (const q of squads) {
    const fit = w.fitMembers(q).length; const minDur = q.order.type === 'attack' ? 110 : 60;
    info.set(q.id, { fit, exhausted: fit > 0 && (fit <= q.nominal * 0.5 || q.fatigue > 0.78 || q.cohesion < 0.42), strong: fit >= 6 && q.cohesion > 0.62 && q.fatigue < 0.62, locked: w.t - q.order.t < minDur && !q.impractical });
  }
  const believes = (p: number) => c.known[p].owner;
  const holders = (p: number) => squads.filter((q) => q.order.place === p && (q.order.type === 'hold' || q.order.type === 'relieve') && info.get(q.id)!.fit > 0);
  const reserves = () => squads.filter((q) => q.order.type === 'reserve' && info.get(q.id)!.strong && !info.get(q.id)!.locked);
  const nearest = (list: Squad[], p: number, maxD = 1100) => { let b: Squad | null = null, bd = maxD; for (const q of list) { const d = Math.hypot(q.cx - LM[p].x, q.cy - LM[p].y); if (d < bd) { bd = d; b = q; } } return b; };
  const say = (text: string) => { c.log.push({ t: w.t, text }); if (c.log.length > 30) c.log.shift(); };

  // 1. orders that have run their course or become impractical
  for (const q of squads) {
    const i = info.get(q.id)!; if (!i.fit) continue;
    if (q.order.type === 'attack') {
      const P = w.places[q.order.place];
      if (q.arrived && P.owner === f && !P.contested) { setOrder(w, q, 'hold', q.order.place, `${cap(LM[q.order.place].name)} taken; dig in and hold it.`); c.known[q.order.place] = { owner: f, enemy: 0, t: w.t }; }
      else if (q.impractical) {
        const back = w.places[q.at].owner === enemy ? LM[q.at].rear[f] : q.at; const why = q.impractical;
        setOrder(w, q, 'hold', back >= 0 ? back : q.at, `Attack called off. ${why}`); say(`Called off ${q.name}'s attack: ${why}`);
      } else if (w.t - q.order.t > 260 && !q.arrived) { setOrder(w, q, 'hold', q.at, `Attack on ${LM[q.order.place].name} made no ground in ${Math.round((w.t - q.order.t) / 10)} minutes; called off.`); }
    }
  }
  // 2. every position that borders the enemy needs a garrison
  for (const L of LM) {
    if (believes(L.id) !== f) continue; const front = L.adj.some((a) => believes(a) !== f); if (!front) continue;
    if (holders(L.id).length || squads.some((q) => q.order.place === L.id && q.order.type === 'attack')) continue;
    const r = nearest(reserves(), L.id) ?? nearest(squads.filter((q) => q.order.type === 'reserve' && info.get(q.id)!.fit >= 4 && !info.get(q.id)!.locked), L.id);
    if (r) { const border = L.adj.find((a) => believes(a) !== f)!; setOrder(w, r, 'hold', L.id, `${cap(L.name)} borders ${LM[border].name} and has no garrison.`); say(`Sent ${r.name} to garrison ${L.name}.`); }
  }
  // 3. relief of worn-out garrisons
  for (const q of squads) {
    const i = info.get(q.id)!; if (q.order.type !== 'hold' || !i.exhausted || i.locked) continue;
    if (squads.some((o) => o.order.type === 'relieve' && o.order.other === q.id)) continue;
    const r = nearest(reserves(), q.order.place, 900);
    if (r) { setOrder(w, r, 'relieve', q.order.place, `${q.name} is worn down (${i.fit} of ${q.nominal} fit${q.fatigue > 0.78 ? ', exhausted' : ''}); take over its positions.`, q.id, 2); say(`Ordered ${r.name} to relieve ${q.name} at ${LM[q.order.place].name}.`); }
    else if (i.fit <= 2 && holders(q.order.place).length === 1) {
      const rear = LM[q.order.place].rear[f];
      if (rear >= 0 && w.places[rear].owner !== enemy) { setOrder(w, q, 'withdraw', rear, `Too weak to hold ${LM[q.order.place].name} (${i.fit} fit) and no relief is available; fall back to ${LM[rear].name}.`, -1, 2); say(`Pulled ${q.name} back: no relief available.`); }
    }
  }
  // 4. reinforce a garrison under heavy pressure
  for (const L of LM) {
    if (believes(L.id) !== f || c.known[L.id].enemy < 4 || w.t - c.known[L.id].t > 90) continue;
    const hs = holders(L.id); const fit = hs.reduce((a, q) => a + info.get(q.id)!.fit, 0); if (fit > 6 || hs.length >= 2) continue;
    const r = nearest(reserves(), L.id, 800); if (r) { setOrder(w, r, 'hold', L.id, `Reports from ${age(w, c.known[L.id].t)} put about ${c.known[L.id].enemy} enemy pressing ${L.name}; reinforce it.`); say(`Reinforced ${L.name} with ${r.name}.`); }
  }
  // 5. opportunity: one attack per sector at a time
  for (const sector of ['town', 'south', 'north']) {
    if (squads.some((q) => q.order.type === 'attack' && LM[q.order.place].sector === sector)) continue;
    if (w.t - (c.lastAttack[sector] ?? -999) < 100) continue;
    let best: { target: number; from: Squad; sc: number; backfill: Squad | null } | null = null;
    for (const L of LM) {
      if (L.sector !== sector || believes(L.id) === f) continue;
      for (const a of L.adj) {
        if (believes(a) !== f) continue;
        const cands = squads.filter((q) => q.order.place === a && info.get(q.id)!.strong && !info.get(q.id)!.locked && q.arrived);
        for (const q of cands) {
          const alone = q.order.type === 'hold' && holders(a).length <= 1; const backfill = alone ? nearest(reserves().filter((r) => r !== q), a, 700) : null;
          if (alone && !backfill) continue;
          const k = c.known[L.id]; const sc = (L.key_ ? 2 : 1) + (k.owner === -1 ? 1.2 : 0) - k.enemy * 0.3 + (q.order.type === 'reserve' ? 0.4 : 0) + w.rng.range(0, 0.8) + c.aggression - (sector === 'north' ? 0.9 : 0);
          if (!best || sc > best.sc) best = { target: L.id, from: q, sc, backfill };
        }
      }
    }
    if (best && best.sc > 2.2) {
      const L = LM[best.target], k = c.known[best.target]; const seen = k.t <= 0 ? 'there are no recent reports from it' : `reports from ${age(w, k.t)} show it ${k.enemy === 0 ? (k.owner === -1 ? 'unheld' : 'quiet') : `held by about ${k.enemy} ${k.enemy === 1 ? "man" : "men"}`}`;
      if (best.backfill) setOrder(w, best.backfill, 'hold', best.from.order.place, `Take over ${LM[best.from.order.place].name} while ${best.from.name} attacks ${L.name}.`);
      setOrder(w, best.from, 'attack', best.target, `Seize ${L.name}: ${seen}.`, -1, 2); c.lastAttack[sector] = w.t; say(`Ordered ${best.from.name} to attack ${L.name}.`);
    }
  }
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const commanderName = (f: Faction) => `${FACTION_SHORT[f]} sector headquarters`;

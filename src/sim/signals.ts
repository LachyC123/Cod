import { DT, FACTION_SHORT, type Faction, type Mission, type PhoneLine, type Site, type Squad } from './types';
import { R, clockStr, type World } from './world';
import { moveAlong, setGoal } from './combat';

/**
 * Field telephone. Each army runs wire from its railhead exchange to its forward dumps and its mortar pit.
 * While a line is whole, reports and calls for fire pass in seconds. Shellfire and sodden ground break lines;
 * then word goes by runner and arrives late, until a pair of linemen walks out, finds the break and splices it.
 */
export function initSignals(w: World) {
  for (const f of [0, 1] as const) {
    const ex = w.sites.find((s) => s.kind === 'railhead' && s.faction === f)!;
    const town = w.sites.find((s) => s.key === `dump${f}`)!;
    const mk = (name: string, sector: string, a: { x: number; y: number }, b: { x: number; y: number }, bend: number) => {
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 + bend;
      w.lines.push({ id: w.lines.length, faction: f, name, sector, pts: [{ x: a.x, y: a.y - 14 }, { x: mx, y: my }, { x: b.x, y: b.y - 12 }], cut: null, crewOut: false, work: 0, note: '', cuts: 0, hist: [] });
    };
    mk(`${FACTION_SHORT[f]} town line`, 'town', ex, town, -34);
    const s = w.sites.find((x) => x.key === `dump${f}s`), n = w.sites.find((x) => x.key === `dump${f}n`), m = w.sites.find((x) => x.kind === 'mortar' && x.faction === f);
    if (s) mk(`${FACTION_SHORT[f]} south line`, 'south', town, s, f === 0 ? -30 : 30);
    if (n) mk(`${FACTION_SHORT[f]} north line`, 'north', town, n, f === 0 ? -24 : 24);
    if (m) mk(`${FACTION_SHORT[f]} fire-control line`, 'mortar', town, m, 0);
    const sq = w.addSquad(`Signals Section, ${FACTION_SHORT[f]}`, f, 'signals', town.place, town.id, w.squads.find((q) => q.faction === f && q.sector === 'town' && q.ccp >= 0)?.ccp ?? -1, 'town', 2);
    sq.order = { type: 'hold', place: town.place, reason: 'Keep the telephone lines working.', t: 0, other: -1 };
    for (let i = 0; i < 2; i++) { const p = w.nav.nearestPassable(w.nav.tileOf(town.x - 14 + i * 6, town.y + 16)); w.addSoldier(f, sq.id, 'signaller', w.nav.cx(p), w.nav.cy(p)).act = 'wait'; }
  }
}

/** Is word passing by wire between this sector and headquarters? The north and south lines hang off the town line. */
export function lineUp(w: World, f: Faction, sector: string): boolean {
  const L = (s: string) => w.lines.find((l) => l.faction === f && l.sector === s);
  const town = L('town'); if (town?.cut) return false;
  if (sector === 'town' || sector === 'rear') return true;
  return !L(sector)?.cut;
}

function nearestOnLine(l: PhoneLine, x: number, y: number) {
  let best = { x: 0, y: 0, d: 1e9 };
  for (let i = 0; i < l.pts.length - 1; i++) { const a = l.pts[i], b = l.pts[i + 1]; const dx = b.x - a.x, dy = b.y - a.y; const k = Math.max(0.04, Math.min(0.96, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy))); const px = a.x + dx * k, py = a.y + dy * k; const d = Math.hypot(px - x, py - y); if (d < best.d) best = { x: px, y: py, d }; }
  return best;
}

export function cutLine(w: World, l: PhoneLine, x: number, y: number, cause: string) {
  if (l.cut) return; const p = nearestOnLine(l, x, y); l.cut = { x: p.x, y: p.y, t: w.t, cause }; l.cuts++; l.work = 0; l.note = '';
  const what = l.sector === 'mortar' ? 'Calls for mortar fire must now go by runner.' : l.sector === 'town' ? 'Every forward report now reaches headquarters by runner, minutes late.' : `Reports from the ${l.sector} sector now go by runner.`;
  const text = `The ${l.name} has been cut by ${cause}. ${what}`;
  w.event('line-cut', text, p.x, p.y, { refs: [R('line', l.id)], imp: 2, faction: l.faction }); w.cmd[l.faction].log.push({ t: w.t, text: `Lost the ${l.name}. Linemen warned.` });
}

/** A shell has landed: any wire within a few yards may be broken. */
export function shellOnLines(w: World, x: number, y: number) {
  for (const l of w.lines) { if (l.cut) continue; const p = nearestOnLine(l, x, y); if (p.d < 13 && w.srng.chance(0.6)) { cutLine(w, l, x, y, 'shellfire'); break; } }
}

/** A section asks for mortar fire. By wire it is immediate; with a line down, a runner has to carry it. */
export function requestFire(w: World, q: Squad, m: Site, mi: Mission) {
  if (lineUp(w, q.faction, q.sector) && lineUp(w, q.faction, 'mortar')) { m.missions.push(mi); return true; }
  const at = w.t + w.srng.range(22, 34); w.fireQueue.push({ at, site: m.id, mission: mi, by: q.id });
  w.hist(R('squad', q.id), `The telephone is dead: a runner has been sent to ${m.name} with the fire request. He should arrive about ${clockStr(at)}.`, [R('site', m.id)]);
  return false;
}

export function stepSignals(w: World) {
  for (let i = w.fireQueue.length - 1; i >= 0; i--) { const r = w.fireQueue[i]; if (w.t < r.at) continue; w.fireQueue.splice(i, 1); const m = w.sites[r.site]; if (m.missions.length < 2 && w.fitMembers(w.squads[r.by]).length) { r.mission.t = w.t; m.missions.push(r.mission); w.hist(R('site', m.id), `A runner from ${w.squads[r.by].name} arrived with a fire request, ${Math.round(((w.t - (r.at - 28)) * 6) / 60)} minutes old.`, [R('squad', r.by)]); } }
  // linemen walk every tick; what they do is decided once a second below
  for (const sq of w.squads) {
    if (sq.kind !== 'signals' || sq.posture !== 'moving') continue; let all = true;
    for (const id of sq.members) { const m = w.soldiers[id]; if (m.status !== 'fit' || m.where !== 'field') continue; if (m.supp > 0.8) { m.act = 'cover'; all = false; continue; } setGoal(w, m, w.nav.nearestPassable(w.nav.tileOf(sq.tx, sq.ty))); m.act = 'run'; if (!moveAlong(w, m, 12.5)) all = false; }
    if (all) { sq.arrived = true; sq.posture = 'holding'; }
  }
  if (w.tick % 10 !== 4) return;
  // sodden ground and old cable: faults in wet weather
  if (w.weather.wet > 0.45) for (const l of w.lines) if (!l.cut && w.srng.chance(0.0005 * w.weather.wet)) { const k = w.srng.range(0.2, 0.8); const a = l.pts[0], b = l.pts[l.pts.length - 1]; cutLine(w, l, a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, 'a fault in the wet'); }
  for (const f of [0, 1] as const) {
    const sq = w.squads.find((q) => q.kind === 'signals' && q.faction === f); if (!sq) continue;
    const men = sq.members.map((id) => w.soldiers[id]).filter((s) => s.status === 'fit' && s.where === 'field'); const base = w.sites[sq.dump];
    const job = w.lines.find((l) => l.faction === f && l.cut && l.crewOut);
    const walk = (x: number, y: number) => { if (sq.tx !== x || sq.ty !== y || sq.posture !== 'moving') { sq.tx = x; sq.ty = y; sq.arrived = false; sq.posture = 'moving'; } };
    if (job) {
      const c = job.cut!;
      if (!men.length) { job.crewOut = false; job.note = 'The linemen sent to mend it became casualties.'; continue; }
      const there = men.filter((s) => Math.hypot(s.x - c.x, s.y - c.y) < 30);
      if (!there.length) { if (sq.tx === c.x && sq.ty === c.y && sq.arrived) there.push(...men.filter((m) => Math.hypot(m.x - c.x, m.y - c.y) < 90)); else walk(c.x, c.y); }
      if (there.length) {
        for (const s of there) { s.act = 'crew'; s.face = Math.atan2(c.y - s.y, c.x - s.x); }
        if (there.some((s) => s.supp > 0.6)) job.note = 'The linemen are pinned at the break and cannot work.'; else { job.work += (there.length / 2) / 22; job.note = 'Linemen are splicing the break.'; }
        if (job.work >= 1) {
          const mins = Math.max(1, Math.round(((w.t - c.t) * 6) / 60)); const text = `${sq.name} has mended the ${job.name}. It was dead for ${mins} minutes.`;
          sq.tx = -1; job.cut = null; job.crewOut = false; job.work = 0; job.note = ''; w.event('line-up', text, c.x, c.y, { refs: [R('line', job.id), R('squad', sq.id)], imp: 1, faction: f });
        }
      }
      continue;
    }
    // idle: pick the most important break that can be reached, otherwise walk home
    const order = ['town', 'mortar', 'south', 'north'];
    const next = w.lines.filter((l) => l.faction === f && l.cut).sort((a, b) => order.indexOf(a.sector) - order.indexOf(b.sector))[0];
    if (next && men.length) {
      const c = next.cut!; const own = w.ctlAt(c.x, c.y) * (f === 0 ? 1 : -1);
      if (own < -0.35) next.note = 'The break is on ground the enemy holds. Nobody can reach it.';
      else if (w.t - c.t > 8) { next.crewOut = true; next.note = 'Linemen are walking out along the wire to find the break.'; w.hist(R('squad', sq.id), `Sent out to find the break in the ${next.name}.`, [R('line', next.id)]); }
    } else if (next) next.note = 'No linemen are fit to go out.';
    else if (men.length) { const hx = base.x - 10, hy = base.y + 16; if (sq.tx !== hx || sq.ty !== hy) walk(hx, hy); else if (sq.arrived) for (const m of men) if (m.act !== 'cover') m.act = 'wait'; }
  }
  void DT;
}

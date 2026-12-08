import { CARGO, CARGO_LABEL, CARGO_UNIT, FACTION_NAME, FACTION_SHORT, stockTotal, type Cargo, type Hist, type Ref, type Site, type Soldier, type Vehicle } from '../sim/types';
import { clockStr, R, type World } from '../sim/world';
import { describe, inbound, inboundJobs } from '../sim/logistics';
import { commanderName } from '../sim/command';
import { weatherLine } from '../sim/weather';
import { lineUp } from '../sim/signals';

/** The inspector can also show a headquarters, which is not a map entity. */
export type Sel = Ref | { k: 'hq'; id: number };

const esc = (s: string) => s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
export const link = (w: World, r: Ref | null, label?: string) => (r ? `<a class="ref" data-k="${r.k}" data-id="${r.id}">${esc(label ?? w.name(r))}</a>` : '—');
const hq = (f: number) => `<a class="ref" data-k="hq" data-id="${f}">${commanderName(f as 0 | 1)}</a>`;
const fac = (f: number) => `<span class="fac f${f}">${FACTION_SHORT[f]}</span>`;
const row = (k: string, v: string) => `<div class="row"><span>${k}</span><b>${v}</b></div>`;
const sec = (t: string) => `<h4>${t}</h4>`;
const bar = (k: number, cls = '') => `<span class="bar ${cls}"><i style="width:${Math.round(Math.max(0, Math.min(1, k)) * 100)}%"></i></span>`;
const ago = (w: World, t: number) => { const m = Math.round(((w.t - t) * 6) / 60); return m <= 0 ? 'just now' : m === 1 ? 'a minute ago' : `${m} min ago`; };
const cargoName = (c: Cargo, n: number) => (c === 'ammo' ? `${n} rds rifle ammunition` : c === 'mortar' ? `${n} mortar round${n === 1 ? '' : 's'}` : `${n} ${CARGO_UNIT[c]} ${CARGO_LABEL[c]}`);

function history(w: World, h: Hist[], n = 9) {
  if (!h.length) return '';
  return sec('Record') + '<ul class="hist">' + h.slice(-n).reverse().map((e) => `<li><time>${clockStr(e.t)}</time> ${esc(e.text)}${(e.refs ?? []).map((r) => ' ' + link(w, r, '→ ' + w.name(r))).join('')}</li>`).join('') + '</ul>';
}

const STATUS: Record<string, string> = { fit: 'Fit for duty', light: 'Lightly wounded', serious: 'Seriously wounded', dead: 'Killed' };
const ACT: Record<string, string> = { watch: 'watching his arc', move: 'moving up', run: 'running between cover', aim: 'aiming', fire: 'firing', cover: 'keeping his head down', reload: 'reloading', aid: 'giving first aid', rest: 'resting', down: 'lying where he fell', walkwounded: 'walking back to the aid post', carry: 'carrying a stretcher', carried: 'being carried on a stretcher', runner: 'fetching ammunition', crew: 'serving the mortar', wait: 'waiting', withdraw: 'falling back', none: '—' };

function whereText(w: World, s: Soldier): string {
  switch (s.where) {
    case 'field': { const p = w.nearPlace(s.x, s.y); return `In the field${p >= 0 ? ' near ' + link(w, R('place', p)) : ''}`; }
    case 'vehicle': return `Aboard ${link(w, R('vehicle', s.whereId))}`;
    case 'ccp': return `Waiting at ${link(w, R('site', s.whereId))}`;
    case 'intake': return `Waiting for a bed at ${link(w, R('site', s.whereId))}`;
    case 'bed': return `In a bed at ${link(w, R('site', s.whereId))}`;
    case 'pool': return `In the replacement pool at ${link(w, R('site', s.whereId))}`;
    case 'train': return `Aboard ${link(w, R('train', s.whereId))}`;
    case 'evacuated': return 'Evacuated down the line by train';
    case 'grave': return 'Buried by his section';
  }
}

function soldier(w: World, s: Soldier) {
  let h = `<h3>${esc(s.rank)} ${esc(s.name)}</h3><div class="sub">${fac(s.faction)} · ${s.role === 'nco' ? 'section leader' : s.role === 'lmg' ? 'light machine-gunner' : s.role === 'bearer' ? 'stretcher bearer' : s.role === 'mortar' ? 'mortar crew' : s.role === 'medic' ? 'medic' : s.role === 'signaller' ? 'lineman' : s.role === 'driver' ? 'vehicle crew' : s.role === 'porter' ? 'railhead porter' : s.role === 'orderly' ? 'medical orderly' : 'rifleman'}</div>`;
  h += row('Condition', STATUS[s.status] + (s.status === 'serious' ? (s.stabilised ? ', stabilised' : ', not yet treated') : ''));
  h += row('Where', whereText(w, s));
  if (s.where === 'field' && s.status !== 'dead') h += row('Doing', s.squad < 0 ? (s.act === 'carry' ? 'carrying a load' : s.act === 'run' || s.act === 'move' ? 'walking' : s.act === 'aid' ? 'at work' : 'standing by') : ACT[s.act] ?? s.act);
  if (s.squad >= 0) h += row('Section', link(w, R('squad', s.squad)));
  if (s.homeSquad >= 0 && s.homeSquad !== s.squad) h += row('Parent section', link(w, R('squad', s.homeSquad)));
  if (s.where === 'field' && s.status === 'fit' && (s.role === 'rifle' || s.role === 'nco' || s.role === 'lmg')) { h += row('Ammunition', `${s.ammo} rds`); h += row('Under fire', bar(s.supp, 'warn')); }
  if (s.where === 'bed') { const hs = w.sites[s.whereId]; const wd = hs.wards.find((x) => x.sid === s.id); if (wd) h += row('Recovery', bar(wd.prog / wd.need)); }
  return h + history(w, s.hist, 14);
}

function squad(w: World, id: number) {
  const q = w.squads[id]; const fit = w.fitMembers(q).length; const L = R('place', q.order.place);
  const verb = { hold: 'Hold', attack: 'Attack', withdraw: 'Fall back to', reserve: 'In reserve at', relieve: 'Relieve the garrison of' }[q.order.type];
  let h = `<h3>${esc(q.name)}</h3><div class="sub">${fac(q.faction)} · ${q.kind === 'rifle' ? 'rifle section' : q.kind === 'mortar' ? 'mortar detachment' : q.kind === 'signals' ? 'linemen' : 'stretcher bearers'} · ${q.sector}</div>`;
  h += row('Strength', `${fit} fit of ${q.nominal}`);
  h += `<div class="order"><b>${verb} ${link(w, L)}</b><br><span>${esc(q.order.reason)}</span><br><em>Order received ${clockStr(q.order.t)} from ${hq(q.faction)}</em></div>`;
  if (q.impractical) h += `<div class="alert">Reported impractical: ${esc(q.impractical)}</div>`;
  if (q.note) h += `<div class="note">${esc(q.note)}</div>`;
  if (q.kind === 'rifle') {
    h += row('Posture', q.posture); h += row('Cohesion', bar(q.cohesion, q.cohesion < 0.4 ? 'bad' : '')); h += row('Fatigue', bar(q.fatigue, 'warn'));
    const carried = q.members.reduce((a, m) => a + (w.soldiers[m].where === 'field' && w.soldiers[m].status === 'fit' ? w.soldiers[m].ammo : 0), 0);
    h += row('Ammunition', `${carried} rds carried, ${Math.round(q.reserveAmmo)} in the section reserve`);
    if (q.dump >= 0) h += row('Draws from', link(w, R('site', q.dump))); if (q.ccp >= 0) h += row('Wounded go to', link(w, R('site', q.ccp)));
    if (q.known.length) h += row('Enemy in sight', `${q.known.length}`);
    h += row('Fieldworks', q.dug < 0.05 ? 'none — in the open or behind what cover there is' : (q.dug >= 1 ? 'fully dug in ' : q.dug >= 0.5 ? 'weapon pits and sandbags ' : 'scrapes begun ') + bar(q.dug));
    h += row('Word to HQ', lineUp(w, q.faction, q.sector) ? 'by telephone' : '<b class="warn">by runner — the line is dead</b>');
  }
  if (q.mortarSite >= 0) h += row('Serves', link(w, R('site', q.mortarSite)));
  h += sec('Men') + '<ul class="men">' + q.members.map((m) => { const s = w.soldiers[m]; return `<li class="st-${s.status}">${link(w, R('soldier', m))}<span>${s.status === 'fit' ? (s.where === 'field' ? ACT[s.act] ?? '' : whereShort(s)) : STATUS[s.status].toLowerCase() + (s.status !== 'dead' && s.where !== 'field' ? ', ' + whereShort(s) : '')}</span></li>`; }).join('') + '</ul>';
  return h + history(w, q.hist);
}
const whereShort = (s: Soldier) => ({ field: 'in the field', vehicle: 'in transit', ccp: 'at the aid post', intake: 'awaiting a bed', bed: 'in hospital', pool: 'replacement pool', train: 'on the train', evacuated: 'evacuated', grave: '' }[s.where]);

const VSTATE: Record<string, string> = { idle: 'Standing by', driving: 'Driving', manoeuvre: 'Manoeuvring', loading: 'Loading', unloading: 'Unloading', queued: 'Queued', waiting: 'Waiting', disabled: 'Broken down', working: 'Crew at work', refuelling: 'Refuelling' };
function jobText(w: World, v: Vehicle): string {
  const j = v.job; if (!j) return v.atSite >= 0 ? `No job. Parked at ${link(w, R('site', v.atSite))}.` : 'No job.';
  const from = j.from >= 0 ? link(w, R('site', j.from)) : '—', to = j.to >= 0 ? link(w, R('site', j.to)) : '—';
  switch (j.type) {
    case 'deliver': return j.phase === 'return' ? `Returning empty to ${from} after delivering to ${to}.` : `Carry ${describe(j.manifest)} from ${from} to ${to}.`;
    case 'evac': return j.phase === 'return' ? 'Returning to its post.' : `Collect wounded at ${from} and take them to ${to}.`;
    case 'replace': return `Take replacements from ${from} forward to ${to}.`;
    case 'recover': return `Recover ${link(w, R('vehicle', j.target))}.`;
    case 'repair': return `Repair the ${link(w, R('crossing', j.target))}.`;
    case 'return': return `Return to ${to}.`;
  }
}
function vehicle(w: World, v: Vehicle) {
  const kind = { lorry: 'supply lorry', ambulance: 'ambulance', carrier: 'troop carrier', recovery: 'recovery truck', engineer: 'engineer section' }[v.kind];
  let h = `<h3>${esc(v.name)}</h3><div class="sub">${fac(v.faction)} · ${kind} · based at ${link(w, R('site', v.home))}</div>`;
  let st = VSTATE[v.state]; if (v.state === 'driving' && v.destSite >= 0) st += ` to ${link(w, R('site', v.destSite))}`; if ((v.state === 'loading' || v.state === 'unloading') && v.atSite >= 0) st += ` at ${link(w, R('site', v.atSite))}`;
  h += row('Now', st);
  if (v.waitReason && (v.state === 'queued' || v.state === 'waiting' || v.state === 'disabled')) h += `<div class="alert">${esc(v.waitReason)}${v.waitRef ? ' — ' + link(w, v.waitRef) : ''}<br><em>since ${clockStr(v.waitSince)}</em></div>`;
  h += `<div class="order"><b>Job</b><br><span>${jobText(w, v)}</span>${v.job?.note ? `<br><em>${esc(v.job.note)}</em>` : ''}</div>`;
  if (v.state === 'driving' && v.eta > w.t) h += row('Expected', clockStr(v.eta));
  if (v.kind === 'lorry' || stockTotal(v.cargo) > 0) h += row('Aboard', describe(v.cargo));
  if (v.passengers.length) h += row('Passengers', v.passengers.map((p) => link(w, R('soldier', p))).join(', '));
  h += row('Fuel', bar(v.fuel / 100, v.fuel < 20 ? 'bad' : '')); h += row('Condition', bar(v.cond, v.cond < 0.4 ? 'bad' : ''));
  h += row('Service', `${v.trips} trip${v.trips === 1 ? '' : 's'}, ${(v.odo / 1000).toFixed(1)} km`);
  return h + history(w, v.hist);
}

function train(w: World, id: number) {
  const t = w.trains[id]; const rh = w.sites.find((s) => s.kind === 'railhead' && s.faction === t.faction)!;
  let h = `<h3>${esc(t.name)}</h3><div class="sub">${fac(t.faction)} · supply train serving ${link(w, R('site', rh.id))}</div>`;
  h += row('Now', { offmap: 'Away down the line, loading at the base depot', inbound: 'Running in to the railhead', held: 'Held at the signal outside the railhead', unloading: 'At the platform, unloading', outbound: 'Pulling out, empty' }[t.state]);
  if (w.dev.railHold[t.faction]) h += '<div class="alert">The signal is set against this train.</div>';
  if (t.state !== 'offmap') { h += sec('Wagons') + '<ul class="men">' + t.wagons.filter((x) => x.cargo !== 'loco').map((x) => `<li><span>${x.cargo === 'troops' ? `Troop coach — ${t.passengers.length} replacements aboard` : `${CARGO_LABEL[x.cargo as Cargo]} — ${cargoName(x.cargo as Cargo, Math.round(x.load))} of ${Math.round(x.cap)}`}</span></li>`).join('') + '</ul>'; }
  return h + history(w, t.hist);
}

function stockTable(w: World, s: Site) {
  const cs = CARGO.filter((c) => s.want[c] > 0 || s.inv[c] > 0.5); if (!cs.length) return '';
  return sec('Stock') + '<table class="stock"><tr><th></th><th>held</th><th>promised</th><th>on the road</th><th>wanted</th></tr>' + cs.map((c) => { const k = s.want[c] > 0 ? s.inv[c] / s.want[c] : 1; return `<tr class="${k < 0.2 ? 'low' : ''}"><td>${CARGO_LABEL[c]}</td><td>${Math.round(s.inv[c])}</td><td>${Math.round(s.reserved[c]) || '·'}</td><td>${Math.round(inbound(w, s, c)) || '·'}</td><td>${Math.round(s.want[c]) || '·'}</td></tr>`; }).join('') + '</table>';
}
function inboundList(w: World, s: Site) {
  const vs = inboundJobs(w, s); if (!vs.length) return s.kind === 'railhead' ? '' : sec('Coming here') + '<p class="dim">Nothing is on its way.</p>';
  return sec('Coming here') + '<ul class="men">' + vs.map((v) => `<li>${link(w, R('vehicle', v.id))}<span>${describe(v.job!.manifest)} — ${v.state === 'queued' || v.state === 'waiting' || v.state === 'disabled' ? `<b class="warn">${esc(v.waitReason || VSTATE[v.state])}</b>${v.waitRef ? ' ' + link(w, v.waitRef) : ''}` : v.job!.phase === 'toPickup' || v.job!.phase === 'loading' ? `still loading at ${link(w, R('site', v.job!.from))}` : `on the road, expected ${clockStr(v.eta)}`}</span></li>`).join('') + '</ul>';
}
function receipts(w: World, s: Site) {
  if (!s.receipts.length) return '';
  return sec('Receipts') + '<ul class="hist">' + s.receipts.slice(-6).reverse().map((r) => `<li>${cargoName(r.cargo, Math.round(r.qty))} received at ${clockStr(r.t)} from ${link(w, r.via)}${r.from >= 0 ? ', ' + link(w, R('site', r.from)) : ''}</li>`).join('') + '</ul>';
}
function site(w: World, s: Site) {
  const kind = { source: 'base depot', railhead: 'railhead', dump: 'forward dump', hospital: 'field hospital', mortar: 'mortar pit', ccp: 'casualty collection point', motorpool: 'motor pool' }[s.kind];
  let h = `<h3>${esc(s.name)}</h3><div class="sub">${fac(s.faction)} · ${kind}${s.place >= 0 ? ' · ' + link(w, R('place', s.place)) : ''}</div>`;
  if (s.shortNote) h += `<div class="alert">${esc(s.shortNote)}</div>`;
  if (s.kind === 'mortar') {
    const ms = { idle: 'Standing by — no fire mission', laying: 'Laying on to a target', loading: 'Firing', 'waiting-ammo': 'Silent: waiting for rounds' }[s.mstate];
    h += row('Tube', s.mstate === 'waiting-ammo' ? `<b class="warn">${ms}</b>` : ms); h += row('Rounds ready', `${Math.round(s.inv.mortar)}`); h += row('Fired today', `${s.fired}`);
    if (s.mstate === 'waiting-ammo' && s.dryT >= 0) h += row('Dry since', clockStr(s.dryT));
    h += row('Located by the enemy', bar(s.fix, s.fix > 0.7 ? 'bad' : 'warn'));
    { const fl = w.lines.find((l) => l.faction === s.faction && l.sector === 'mortar'); if (fl) h += row('Fire-control line', link(w, R('line', fl.id)) + (fl.cut ? ' — <b class="warn">dead</b>' : ' — working')); }
    if (s.squad >= 0) h += row('Crew', link(w, R('squad', s.squad)));
    if (s.missions.length) h += sec('Fire missions') + '<ul class="men">' + s.missions.map((m) => `<li><span>${m.rounds} rounds on ${m.place >= 0 ? link(w, R('place', m.place)) : 'a map reference'} — ${m.kind === 'counter' ? 'counter-battery fire' : m.kind === 'harass' ? 'harassing fire on the crossing' : m.by >= 0 ? 'called by ' + link(w, R('squad', m.by)) : ''}</span></li>`).join('') + '</ul>';
    h += inboundList(w, s) + receipts(w, s);
  } else if (s.kind === 'hospital') {
    h += row('Beds', `${s.wards.length} of ${s.beds} occupied`) + row('Waiting for a bed', `${s.intake.length}`) + row('Staff', `${s.staff}`);
    if (s.strained) h += '<div class="alert">Short of medical supplies — treatment is slow.</div>';
    h += stockTable(w, s);
    if (s.wards.length) h += sec('Wards') + '<ul class="men">' + s.wards.map((wd) => `<li>${link(w, R('soldier', wd.sid))}${bar(wd.prog / wd.need)}</li>`).join('') + '</ul>';
    if (s.intake.length) h += sec('Intake') + '<ul class="men">' + s.intake.map((i) => `<li>${link(w, R('soldier', i))}<span>${STATUS[w.soldiers[i].status].toLowerCase()}</span></li>`).join('') + '</ul>';
    if (s.pool.length) h += sec('Replacement pool') + `<p>${s.pool.map((i) => link(w, R('soldier', i))).join(', ')}</p>`;
    h += inboundList(w, s) + receipts(w, s);
  } else if (s.kind === 'ccp') {
    h += row('Waiting for the ambulance', `${s.waiting.length}`);
    if (s.waiting.length) h += '<ul class="men">' + s.waiting.map((i) => `<li>${link(w, R('soldier', i))}<span>${STATUS[w.soldiers[i].status].toLowerCase()}</span></li>`).join('') + '</ul>';
    h += sec('Stretcher teams') + '<ul class="men">' + s.teams.map((t) => `<li>${link(w, R('soldier', t.a))} &amp; ${link(w, R('soldier', t.b))}<span>${{ idle: 'standing by', out: 'going out', back: 'carrying in ' + (t.patient >= 0 ? link(w, R('soldier', t.patient)) : ''), return: 'returning' }[t.state]}</span></li>`).join('') + '</ul>';
    const amb = w.vehicles.filter((v) => v.kind === 'ambulance' && v.job?.type === 'evac' && v.job.from === s.id && v.job.phase !== 'return');
    h += sec('Ambulance') + (amb.length ? '<ul class="men">' + amb.map((v) => `<li>${link(w, R('vehicle', v.id))}<span>${VSTATE[v.state].toLowerCase()}${v.state === 'driving' ? ', expected ' + clockStr(v.eta) : ''}</span></li>`).join('') + '</ul>' : '<p class="dim">None assigned.</p>');
  } else {
    h += stockTable(w, s);
    if (s.kind === 'railhead') {
      const tr = w.trains.find((t) => t.faction === s.faction)!; h += row('Train', link(w, R('train', tr.id)) + ' — ' + { offmap: 'away down the line', inbound: 'running in', held: 'held at the signal', unloading: 'unloading at the platform', outbound: 'pulling out' }[tr.state]);
      const here = w.vehicles.filter((v) => v.atSite === s.id); const idle = here.filter((v) => v.kind === 'lorry' && !v.job).length;
      h += row('Lorries here', `${here.filter((v) => v.kind === 'lorry').length} (${idle} without a job)`);
      if (w.t - s.noVehicleT < 30) h += '<div class="alert">Stock is waiting on the platform, but no lorry is free to carry it.</div>';
      h += sec('Vehicles in the yard') + '<ul class="men">' + here.map((v) => `<li>${link(w, R('vehicle', v.id))}<span>${VSTATE[v.state].toLowerCase()}</span></li>`).join('') + '</ul>';
    }
    if (s.kind === 'dump') { const us = w.squads.filter((q) => q.dump === s.id && q.kind === 'rifle'); if (us.length) h += row('Supplies', us.map((q) => link(w, R('squad', q.id))).join(', ')); }
    if (s.kind !== 'railhead') h += inboundList(w, s);
    h += receipts(w, s);
  }
  return h + history(w, s.hist, 7);
}

function place(w: World, id: number) {
  const L = w.map.landmarks[id], P = w.places[id];
  let h = `<h3>${esc(L.name.replace(/^the /, 'The '))}</h3><div class="sub">${L.sector === 'rear' ? 'rear area' : L.sector + ' sector'}${L.key_ ? ' · key ground' : ''}</div>`;
  h += row('Held by', P.owner < 0 ? 'no one' : fac(P.owner) + ` since ${clockStr(P.since)}`);
  if (P.contested) h += '<div class="alert">Being fought over now.</div>';
  h += row('Present', `${fac(0)} ${Math.round(P.str[0])} · ${fac(1)} ${Math.round(P.str[1])}`);
  const here = w.squads.filter((q) => q.kind === 'rifle' && w.fitMembers(q).length && (q.at === id || q.order.place === id));
  if (here.length) h += sec('Sections') + '<ul class="men">' + here.map((q) => `<li>${link(w, R('squad', q.id))}<span>${fac(q.faction)} ${q.order.place === id ? q.order.type : 'passing'} — ${w.fitMembers(q).length} fit</span></li>`).join('') + '</ul>';
  const st = w.sites.filter((s) => s.place === id && s.kind !== 'source'); if (st.length) h += sec('Installations') + `<p>${st.map((s) => link(w, R('site', s.id))).join(', ')}</p>`;
  h += sec('What headquarters believes');
  for (const f of [0, 1]) { const k = w.cmd[f].known[id]; h += `<p class="dim">${hq(f)}: held by ${k.owner < 0 ? 'no one' : FACTION_SHORT[k.owner as 0 | 1]}${k.enemy ? `, about ${k.enemy} enemy seen` : ''} — ${k.t <= 0 ? 'as of the morning briefing' : 'reported ' + ago(w, k.t)}</p>`; }
  return h + history(w, P.hist, 10).replace('Record', 'The last few minutes here');
}

function crossing(w: World, id: number) {
  const c = w.crossings[id];
  let h = `<h3>${esc(c.name)}</h3><div class="sub">${c.kind === 'bridge' ? 'single-lane bridge — one vehicle at a time' : 'level crossing — gates close for trains'}</div>`;
  h += row('State', { open: 'Open', blocked: '<b class="warn">Blocked</b>', damaged: '<b class="warn">Damaged — closed to vehicles</b>', closed: 'Gates closed for a train' }[c.state]);
  if (c.state === 'blocked' || c.state === 'damaged') { h += row('Since', clockStr(c.since)); if (c.blockedBy >= 0) h += row('Blocked by', link(w, R('vehicle', c.blockedBy))); h += row('Help', c.crew >= 0 ? `${link(w, R('vehicle', c.crew))}${c.work > 0 ? ' at work ' + bar(c.work) : ' on the way'}` : 'not yet sent for'); if (c.crew >= 0) h += row('Expected clear', 'about ' + clockStr(c.estClear)); h += row('Dispatchers', w.t >= c.knownT ? 'know, and are routing round it' : 'have not heard yet'); }
  if (c.holder >= 0) h += row('Crossing now', link(w, R('vehicle', c.holder)));
  h += sec('Queue') + (c.queue.length ? '<ol class="men">' + c.queue.map((v) => `<li>${link(w, R('vehicle', v))}<span>waiting since ${clockStr(w.vehicles[v].waitSince)}${w.vehicles[v].kind === 'ambulance' ? ' — priority' : ''}</span></li>`).join('') + '</ol>' : '<p class="dim">No one is waiting.</p>');
  return h + history(w, c.hist);
}

function headquarters(w: World, f: number) {
  const c = w.cmd[f];
  let h = `<h3>${commanderName(f as 0 | 1)}</h3><div class="sub">${FACTION_NAME[f]} · works from runners' reports, which arrive late</div>`;
  h += row('Weather', weatherLine(w.weather)) + row('Seeing distance', `${Math.round(w.weather.vis * 100)}% of a clear day`);
  h += sec('Telephone lines') + '<ul class="men">' + w.lines.filter((l) => l.faction === f).map((l) => `<li>${link(w, R('line', l.id))}<span>${l.cut ? `<b class="warn">dead since ${clockStr(l.cut.t)}</b>` : 'working'}</span></li>`).join('') + '</ul>';
  h += row('Reports on the way', `${c.inbox.length}`); h += row('Next orders group', clockStr(c.nextT));
  h += sec('Standing orders') + '<ul class="men">' + w.squads.filter((q) => q.faction === f && q.kind === 'rifle' && w.fitMembers(q).length).map((q) => `<li>${link(w, R('squad', q.id))}<span>${q.order.type} ${link(w, R('place', q.order.place))}${q.impractical ? ' — <b class="warn">reported impractical</b>' : ''}</span></li>`).join('') + '</ul>';
  h += sec('Decisions') + (c.log.length ? '<ul class="hist">' + c.log.slice(-12).reverse().map((e) => `<li><time>${clockStr(e.t)}</time> ${esc(e.text)}</li>`).join('') + '</ul>' : '<p class="dim">No new orders yet.</p>');
  return h;
}

function phoneLine(w: World, id: number) {
  const l = w.lines[id]; const sq = w.squads.find((q) => q.kind === 'signals' && q.faction === l.faction);
  let h = `<h3>${esc(l.name)}</h3><div class="sub">${fac(l.faction)} · field telephone line${l.sector === 'mortar' ? ' to the mortar pit' : l.sector === 'town' ? ' from the railhead exchange to the town' : ` to the ${l.sector} sector`}</div>`;
  h += row('State', l.cut ? `<b class="warn">Dead since ${clockStr(l.cut.t)}</b>` : 'Working');
  if (l.cut) { h += row('Cause', esc(l.cut.cause)); if (l.note) h += `<div class="alert">${esc(l.note)}</div>`; if (l.crewOut && l.work > 0) h += row('Splice', bar(l.work)); }
  h += row('While it works', l.sector === 'mortar' ? 'calls for fire reach the pit at once' : 'reports reach headquarters in under a minute');
  h += row('While it is dead', l.sector === 'mortar' ? 'a runner carries each fire request, about three minutes' : 'runners carry reports, two to three minutes late');
  if (sq) h += row('Linemen', link(w, R('squad', sq.id))); h += row('Breaks today', `${l.cuts}`);
  return h + history(w, l.hist);
}

export function inspect(w: World, s: Sel): string {
  switch (s.k) {
    case 'soldier': return soldier(w, w.soldiers[s.id]);
    case 'squad': return squad(w, s.id);
    case 'vehicle': return vehicle(w, w.vehicles[s.id]);
    case 'train': return train(w, s.id);
    case 'site': return site(w, w.sites[s.id]);
    case 'place': return place(w, s.id);
    case 'crossing': return crossing(w, s.id);
    case 'hq': return headquarters(w, s.id);
    case 'line': return phoneLine(w, s.id);
  }
}

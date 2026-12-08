import { World, clockStr } from '../src/sim/world';
import { createMap } from '../src/sim/validate';
import { CARGO, SHOWCASE_SEED } from '../src/sim/types';
const t0 = Date.now();
const w = new World(SHOWCASE_SEED, createMap(SHOWCASE_SEED));
console.log('init ms', Date.now() - t0, 'soldiers', w.soldiers.length, 'vehicles', w.vehicles.length);
let shown = 0;
const secs = Number(process.argv[2] ?? 300);
for (let i = 0; i < secs; i++) {
  w.run(1);
  while (shown < w.events.length) { const e = w.events[shown++]; if (e.imp >= Number(process.argv[3] ?? 2)) console.log(clockStr(e.t), `[${e.t.toFixed(0)}s]`, e.imp === 3 ? '!!' : '', e.text); }
}
console.log('ms', Date.now() - t0, 'stats', JSON.stringify(w.stats));
for (const f of [0, 1] as const) console.log('audit', f, CARGO.map((c) => `${c}:${(w.totalOf(f, c) - w.initial[f][c]).toFixed(3)}`).join(' '));
console.log(w.vehicles.map((v) => `${v.name}:${v.state}${v.job ? '/' + v.job.type + '/' + v.job.phase : ''}${v.waitReason ? ' (' + v.waitReason + ')' : ''}`).join('\n'));
console.log(w.squads.filter(q=>q.kind==='rifle').map((q) => `${q.faction} ${q.name}: ${q.order.type}@${w.map.landmarks[q.order.place].key} fit ${w.fitMembers(q).length} coh ${q.cohesion.toFixed(2)} ${q.posture} res ${q.reserveAmmo}`).join('\n'));
console.log(w.places.map((p, i) => `${w.map.landmarks[i].key}:${p.owner}${p.contested ? '*' : ''}(${p.ctl.toFixed(2)})`).join(' '));
console.log(w.sites.filter(s=>s.kind==='hospital').map(h=>`${h.name}: beds ${h.wards.length}/${h.beds} intake ${h.intake.length} pool ${h.pool.length} med ${h.inv.medical}`).join('\n'));

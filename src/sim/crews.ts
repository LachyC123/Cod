import { DT, type Soldier, type Vehicle } from './types';
import { R, type World } from './world';

/**
 * The people who do the lifting. Every vehicle has a driver and a mate who ride in the cab and climb down to load,
 * unload, mend their own engine or (in recovery and engineer vehicles) work on someone else's. Every railhead has a
 * gang of porters and every hospital two orderlies. They are ordinary persistent people: nobody appears for a job and
 * vanishes afterwards, and a vehicle does not move off until its crew is back aboard.
 */
export function initCrews(w: World) {
  for (const v of w.vehicles) {
    for (let i = 0; i < 2; i++) { const s = w.addSoldier(v.faction, -1, 'driver', v.x, v.y); s.rank = i === 0 ? 'Dvr' : 'Pte'; s.where = 'vehicle'; s.whereId = v.id; s.act = 'none'; s.hist.push({ t: 0, text: `${i === 0 ? 'Driver' : "Driver's mate"} of ${v.name}.`, refs: [R('vehicle', v.id)] }); v.crew.push(s.id); }
  }
  for (const site of w.sites) {
    const n = site.kind === 'railhead' ? 4 : site.kind === 'hospital' ? 2 : 0; if (!n) continue; const ids: number[] = [];
    for (let k = 0; k < n; k++) { const r = rest(site, k); const s = w.addSoldier(site.faction, -1, site.kind === 'railhead' ? 'porter' : 'orderly', r.x, r.y); s.act = 'rest'; s.hist.push({ t: 0, text: `${site.kind === 'railhead' ? 'Porter' : 'Medical orderly'} at ${site.name}.`, refs: [R('site', site.id)] }); ids.push(s.id); }
    w.service.push({ site: site.id, ids });
  }
}
const rest = (site: { kind: string; x: number; y: number }, k: number) => (site.kind === 'railhead' ? { x: site.x + 10 + k * 7, y: site.y + 2 } : { x: site.x - 4 + k * 8, y: site.y + 9 });

function goTo(s: Soldier, x: number, y: number, speed: number): boolean {
  const dx = x - s.x, dy = y - s.y, d = Math.hypot(dx, dy); if (d < 1.2) { s.x = x; s.y = y; return true; }
  const st = Math.min(d, speed * DT); s.x += (dx / d) * st; s.y += (dy / d) * st; s.face = Math.atan2(dy, dx); return false;
}
/** Walk back and forth between A and B, carrying in one direction. `boundLeft` holds which way he is heading. */
function shuttle(w: World, s: Soldier, ax: number, ay: number, bx: number, by: number, carryToB: boolean) {
  if (s.supp > 0.8) { s.act = 'cover'; return; }
  const toB = s.boundLeft === 0; if (goTo(s, toB ? bx : ax, toB ? by : ay, 13)) { s.boundLeft = toB ? 1 : 0; s.pauseT = w.t + 0.5; }
  s.act = w.t < s.pauseT ? 'crew' : toB === carryToB ? 'carry' : 'run';
}

function vehicleWork(w: World, v: Vehicle): null | { ax: number; ay: number; bx: number; by: number; carryToB: boolean; stand?: { x: number; y: number } } {
  const tail = { x: v.x - Math.cos(v.ang) * 11, y: v.y - Math.sin(v.ang) * 11 };
  if ((v.state === 'loading' || v.state === 'unloading') && v.atSite >= 0) {
    const s = w.sites[v.atSite]; const b = s.kind === 'mortar' ? { x: s.cx + 14, y: s.cy + 2 } : s.kind === 'railhead' ? { x: v.x, y: v.y - 22 } : s.kind === 'hospital' || s.kind === 'ccp' ? { x: s.x + 2, y: s.y + 7 } : { x: s.x, y: s.y + 5 };
    return { ax: tail.x, ay: tail.y, bx: b.x, by: b.y, carryToB: v.state === 'unloading' };
  }
  if (v.state === 'working' && v.job?.type === 'recover') { const d = w.vehicles[v.job.target]; const nose = { x: d.x + Math.cos(d.ang) * 10, y: d.y + Math.sin(d.ang) * 10 + 4 }; return { ax: v.x, ay: v.y + 6, bx: d.x, by: d.y + 6, carryToB: true, stand: nose }; }
  if (v.state === 'working' && v.job?.type === 'repair') { const p = w.pos(R('crossing', v.job.target)); return { ax: v.x, ay: v.y + 5, bx: p.x, by: p.y + 2, carryToB: true }; }
  if (v.state === 'disabled' && w.t - v.waitSince > 5) { const nose = { x: v.x + Math.cos(v.ang) * 10, y: v.y + Math.sin(v.ang) * 10 + 4 }; return { ax: nose.x - 4, ay: nose.y + 3, bx: nose.x - 4, by: nose.y + 3, carryToB: false, stand: nose }; }
  return null;
}

export function stepCrews(w: World) {
  for (const v of w.vehicles) {
    const job = vehicleWork(w, v); const door = { x: v.x - Math.sin(v.ang) * 6, y: v.y + Math.cos(v.ang) * 6 };
    if (job) {
      if (!v.crewOut) { v.crewOut = true; v.crew.forEach((id, i) => { const s = w.soldiers[id]; s.where = 'field'; s.whereId = -1; s.x = s.px = door.x + i * 2; s.y = s.py = door.y + i; s.boundLeft = i; s.pauseT = 0; }); }
      v.crew.forEach((id, i) => { const s = w.soldiers[id];
        if (job.stand && i === 0) { if (goTo(s, job.stand.x, job.stand.y, 13)) { s.act = 'crew'; s.face = Math.atan2(v.y - s.y, v.x - s.x); } else s.act = 'run'; }
        else if (job.ax === job.bx && job.ay === job.by) { if (goTo(s, job.ax, job.ay, 13)) s.act = 'wait'; else s.act = 'run'; }
        else shuttle(w, s, job.ax + i * 3, job.ay + i * 2, job.bx + i * 4, job.by + i * 3, job.carryToB); });
    } else if (v.crewOut) {
      let all = true; for (const id of v.crew) { const s = w.soldiers[id]; if (s.where !== 'field') continue; s.act = 'run'; if (goTo(s, door.x, door.y, 20)) { s.where = 'vehicle'; s.whereId = v.id; s.act = 'none'; } else all = false; }
      if (all) v.crewOut = false;
    }
  }
  for (const sv of w.service) {
    const site = w.sites[sv.site];
    if (site.kind === 'railhead') {
      const tr = w.trains.find((t) => t.faction === site.faction)!; const dir = w.map.rails[site.faction].dir; const busy = tr.state === 'unloading';
      sv.ids.forEach((id, k) => { const s = w.soldiers[id]; if (busy) shuttle(w, s, tr.x - dir * (50 + k * 30), tr.y + 9, site.x + 8 + k * 8, site.y - 8 + k * 4, true); else { const r = rest(site, k); s.boundLeft = 1; s.act = goTo(s, r.x, r.y, 11) ? (k % 2 ? 'rest' : 'wait') : 'run'; } });
    } else {
      const amb = w.vehicles.find((v) => v.atSite === site.id && v.kind === 'ambulance' && (v.state === 'loading' || v.state === 'unloading'));
      sv.ids.forEach((id, k) => { const s = w.soldiers[id]; if (amb) shuttle(w, s, amb.x - Math.cos(amb.ang) * 11 + k * 3, amb.y - Math.sin(amb.ang) * 11 + 3, site.x + k * 4, site.y + 7, amb.state === 'unloading'); else { const r = rest(site, k); s.boundLeft = 1; s.act = goTo(s, r.x, r.y, 11) ? 'wait' : 'run'; } });
    }
  }
}

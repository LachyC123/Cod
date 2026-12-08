import { CARGO, FACTION_NAME, T, TILE, type Faction } from './types';
import { R, type World } from './world';
import { describe } from './logistics';

const CELL = 32;

export function initControl(w: World) {
  const m = w.map; w.CW = Math.ceil((m.W * TILE) / CELL); w.CH = Math.ceil((m.H * TILE) / CELL);
  const n = w.CW * w.CH; w.ctl = new Float32Array(n); w.contest = new Float32Array(n); w.ctlWater = new Uint8Array(n);
  for (let cy = 0; cy < w.CH; cy++) for (let cx = 0; cx < w.CW; cx++) {
    const x = cx * CELL + CELL / 2, y = cy * CELL + CELL / 2; const i = cy * w.CW + cx;
    let water = 0; for (let ty = cy * 4; ty < cy * 4 + 4; ty++) for (let tx = cx * 4; tx < cx * 4 + 4; tx++) if (m.terrain[ty * m.W + tx] === T.WATER) water++;
    w.ctlWater[i] = water >= 8 ? 1 : 0;
    if (x > m.riverX(Math.floor(y / TILE)) * TILE) { w.ctl[i] = -1; continue; }
    let best = -1, bd = 1e9; for (const L of m.landmarks) { const d = Math.hypot(L.x - x, L.y - y) - L.r * 0.8; if (d < bd) { bd = d; best = L.id; } }
    const o = m.landmarks[best].owner0; w.ctl[i] = o < 0 ? 0 : o === 0 ? 0.95 : -0.95;
  }
  for (let k = 0; k < 3; k++) blur(w, 0.5);
}
function blur(w: World, k: number) {
  const { CW, CH, ctl } = w; const src = ctl.slice();
  for (let cy = 0; cy < CH; cy++) for (let cx = 0; cx < CW; cx++) {
    const i = cy * CW + cx; if (w.ctlWater[i]) continue; let s = 0, n = 0;
    if (cx > 0 && !w.ctlWater[i - 1]) { s += src[i - 1]; n++; } if (cx < CW - 1 && !w.ctlWater[i + 1]) { s += src[i + 1]; n++; }
    if (cy > 0 && !w.ctlWater[i - CW]) { s += src[i - CW]; n++; } if (cy < CH - 1 && !w.ctlWater[i + CW]) { s += src[i + CW]; n++; }
    if (n) ctl[i] = src[i] + (s / n - src[i]) * k;
  }
}

/** Once a second: presence pushes control, sustained presence flips it, and named places report who holds them. */
export function stepControl(w: World) {
  const { CW, CH } = w; const n = CW * CH; const p0 = new Float32Array(n), p1 = new Float32Array(n);
  for (const s of w.soldiers) {
    if (s.where !== 'field' || s.status !== 'fit' || s.squad < 0 || s.role === 'bearer' || s.task?.type === 'join') continue;
    const q = w.squads[s.squad]; const wgt = (s.role === 'mortar' ? 0.5 : 1) * (0.5 + 0.5 * q.cohesion) * (q.order.type === 'withdraw' ? 0.4 : 1);
    const cx = Math.max(0, Math.min(CW - 1, (s.x / CELL) | 0)), cy = Math.max(0, Math.min(CH - 1, (s.y / CELL) | 0)); const arr = s.faction === 0 ? p0 : p1;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= CW || y >= CH) continue; const d = Math.max(Math.abs(dx), Math.abs(dy)); arr[y * CW + x] += wgt * (d === 0 ? 1 : d === 1 ? 0.55 : 0.2); }
  }
  for (let i = 0; i < n; i++) {
    if (w.ctlWater[i]) { w.ctl[i] = 0; continue; }
    const net = p0[i] - p1[i]; const mag = Math.min(1, (Math.abs(net) / 3) ** 2);
    if (mag > 0) w.ctl[i] = Math.max(-1, Math.min(1, w.ctl[i] + Math.sign(net) * 0.034 * mag));
    w.contest[i] = w.contest[i] * 0.92 + (Math.min(p0[i], p1[i]) > 0.35 ? 0.08 : 0);
  }
  blur(w, 0.012);

  for (const L of w.map.landmarks) {
    const P = w.places[L.id]; let sum = 0, k = 0;
    for (const [dx, dy] of [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [0.35, 0.35], [-0.35, 0.35], [0.35, -0.35], [-0.35, -0.35]]) { sum += w.ctlAt(L.x + dx * L.r, L.y + dy * L.r); k++; }
    P.ctl = sum / k; P.str = [0, 0];
    for (const s of w.soldiers) if (s.where === 'field' && s.status === 'fit' && s.role !== 'bearer' && Math.hypot(s.x - L.x, s.y - L.y) < L.r) P.str[s.faction]++;
    P.contested = P.str[0] > 0 && P.str[1] > 0;
    let owner: -1 | Faction = P.owner;
    if (P.ctl > 0.42 && P.str[1] === 0 && P.str[0] > 0) owner = 0; else if (P.ctl < -0.42 && P.str[0] === 0 && P.str[1] > 0) owner = 1;
    else if (P.owner >= 0 && ((P.owner === 0 && P.ctl < -0.1) || (P.owner === 1 && P.ctl > 0.1))) owner = -1;
    if (owner !== P.owner) {
      const prev = P.owner; const was: Faction = (prev as number) === 1 ? 1 : 0; P.owner = owner; P.since = w.t; P.flips++;
      if (owner >= 0) {
        const recent = P.hist.filter((h) => w.t - h.t < 200); const cas = recent.filter((h) => /wounded|killed/.test(h.text)).length; const wd = recent.filter((h) => /withdrew/.test(h.text)).length; const mort = recent.filter((h) => /mortar|firing on/.test(h.text)).length;
        const why = [wd ? `${wd} defending squad${wd > 1 ? 's' : ''} withdrew` : '', cas ? `${cas} ${cas === 1 ? "man was" : "men were"} hit there in the last twenty minutes` : '', mort ? 'it was under mortar fire' : ''].filter(Boolean).join('; ');
        const holders = w.squads.filter((q) => q.faction === owner && q.kind === 'rifle' && Math.hypot(q.cx - L.x, q.cy - L.y) < L.r * 1.3).map((q) => R('squad', q.id));
        w.event('captured', `${cap(L.name)} ${prev === 1 - owner || P.flips > 1 ? 'has fallen to' : 'is now held by'} the ${FACTION_NAME[owner as Faction]}.${why ? ` Before it changed hands: ${why}.` : ''}`, L.x, L.y, { place: L.id, refs: [R('place', L.id), ...holders], imp: L.key_ ? 3 : 2, faction: owner });
        for (const s of w.sites) if (s.place === L.id && s.faction === 1 - owner && (s.kind === 'dump' || s.kind === 'mortar')) {
          let any = false; const lost = { ...s.inv }; for (const c of CARGO) if (s.inv[c] > 0) { w.lose(s.faction, c, s.inv[c]); s.inv[c] = 0; any = true; }
          if (any) w.event('overrun', `${s.name} was overrun; ${describe(lost)} lost.`, s.x, s.y, { place: L.id, refs: [R('site', s.id)], imp: 2, faction: s.faction });
        }
      } else w.event('contested', `${cap(L.name)} is no longer securely held by the ${FACTION_NAME[was]}.`, L.x, L.y, { place: L.id, refs: [R('place', L.id)], imp: 2, faction: prev });
      w.routeEpoch++;
    }
  }
  // campaign outcome: every key position in the town held without interruption
  if (!w.outcome) for (const f of [0, 1] as const) {
    const all = w.map.landmarks.every((L) => !L.key_ || (w.places[L.id].owner === f && !w.places[L.id].contested));
    w.keyHeld[f] = all ? w.keyHeld[f] + 1 : 0;
    let fitMen = 0, total = 0; for (const q of w.squads) if (q.faction === 1 - f && q.kind === 'rifle') { total += q.nominal; fitMen += w.fitMembers(q).length; }
    if (w.keyHeld[f] >= 120 || fitMen < total * 0.12) {
      const text = w.keyHeld[f] >= 120 ? `Veldmoor has fallen. The ${FACTION_NAME[f]} holds the station, the goods yard, the market square and the bridge quay.` : `The ${FACTION_NAME[(1 - f) as Faction]} can no longer hold a line; the ${FACTION_NAME[f]} has the field.`;
      w.outcome = { winner: f, t: w.t, text }; const L = w.map.landmarks[w.placeKey.get('market')!];
      w.event('outcome', text, L.x, L.y, { place: L.id, imp: 3, faction: f });
    }
  }
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

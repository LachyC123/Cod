import { buildMap } from './map';
import { Nav } from './nav';
import type { GameMap } from './types';

/** A generated region is playable when every site is on the road net, every hospital can be reached and the front is walkable. */
export function validateMap(m: GameMap): string[] {
  const errs: string[] = []; const nav = new Nav(m);
  const nk = new Map(m.nodes.map((n) => [n.key, n.id]));
  const reach = (from: number) => { const seen = new Set([from]); const q = [from]; while (q.length) { const c = q.pop()!; for (const ei of m.nodes[c].edges) { const e = m.edges[ei]; const o = e.a === c ? e.b : e.a; if (!seen.has(o)) { seen.add(o); q.push(o); } } } return seen; };
  for (const f of [0, 1]) {
    const rh = m.setup.sites.find((s) => s.kind === 'railhead' && s.faction === f)!; const seen = reach(nk.get(rh.node)!);
    for (const s of m.setup.sites) if (s.faction === f && s.node && !seen.has(nk.get(s.node)!)) errs.push(`${s.name} is not connected to ${rh.name}`);
    if (!m.setup.sites.some((s) => s.kind === 'hospital' && s.faction === f)) errs.push(`faction ${f} has no hospital`);
  }
  for (const L of m.landmarks) for (const a of L.adj) { if (a < L.id) continue; const A = m.landmarks[a]; const p = nav.findPath(nav.nearestPassable(nav.tileOf(L.x, L.y)), nav.nearestPassable(nav.tileOf(A.x, A.y)), 90000); if (!p) errs.push(`no walking route ${L.name} -> ${A.name}`); }
  for (const s of m.setup.sites) for (const b of [...(s.bays ?? []), ...(s.parks ?? [])]) { const i = nav.tileOf(b[0] * 8, b[1] * 8); if (!nav.passable(i)) errs.push(`${s.name} has a bay inside an obstacle`); }
  if (!m.landmarks.some((L) => L.owner0 < 0)) errs.push('no contested location');
  return errs;
}
export function createMap(seed: number): GameMap {
  let last: string[] = [];
  for (let a = 0; a < 6; a++) { const m = buildMap(seed, a); last = validateMap(m); if (!last.length) return m; }
  throw new Error('could not generate a valid region: ' + last.join('; '));
}

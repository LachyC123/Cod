import { RNG, hash2, vnoise } from './rng';
import {
  T, TILE, SHOWCASE_SEED, type GameMap, type Building, type Prop, type Landmark, type RoadNode, type RoadEdge,
  type SiteDef, type SquadDef, type VehicleDef, type Faction, type RailLine,
} from './types';

export const MAP_W = 384, MAP_H = 240;

/**
 * Builds the region. The showcase seed uses the authored proportions exactly; any other seed jitters
 * the river, the town's position, crossing points, woods, fields and starting stocks.
 */
export function buildMap(seed: number, attempt = 0): GameMap {
  const showcase = seed === SHOWCASE_SEED;
  const r = new RNG(seed * 7919 + attempt * 104729 + 13);
  const j = (a: number) => (showcase ? 0 : Math.round(r.range(-a, a)));
  const W = MAP_W, H = MAP_H;
  const terrain = new Uint8Array(W * H), variant = new Uint8Array(W * H);
  const buildings: Building[] = [], props: Prop[] = [];
  const RY = 78 + j(4), SY = Math.max(RY + 30, 110 + j(6)), SB = 196 + j(6), WY = 30 + j(3);
  const rc = 212 + j(6), ph1 = showcase ? 0.6 : r.range(0, 6.28), ph2 = showcase ? 2.2 : r.range(0, 6.28);
  const a1 = showcase ? 5 : r.range(3, 7), a2 = showcase ? 3 : r.range(1.5, 3.5);
  const rx = (y: number) => Math.round(rc + a1 * Math.sin(y / 30 + ph1) + a2 * Math.sin(y / 13 + ph2));
  const B = rx(SY), rxS = rx(SB), rxW = rx(WY);
  const nseed = seed * 31 + 7;

  const I = (x: number, y: number) => y * W + x;
  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
  const get = (x: number, y: number) => (inb(x, y) ? terrain[I(x, y)] : T.WATER);
  const set = (x: number, y: number, t: T, v = 0) => { if (inb(x, y)) { terrain[I(x, y)] = t; variant[I(x, y)] = v; } };
  const rect = (x: number, y: number, w: number, h: number, t: T, v = 0) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) set(xx, yy, t, v); };
  const soft = (t: number) => t === T.GRASS || t === T.MEADOW || t === T.FIELD || t === T.CROP || t === T.FOREST || t === T.HEDGE || t === T.MARSH;
  const areaSoft = (x: number, y: number, w: number, h: number) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (!soft(get(xx, yy))) return false; return true; };

  // ---- countryside: field parcels, hedges, woods
  const townBox = { x0: B - 100, x1: B + 58, y0: RY - 16, y1: SY + 44 };
  for (let gy = 0; gy < H;) {
    const ph = 14 + Math.floor(hash2(gy, 3, nseed) * 10);
    for (let gx = 0; gx < W;) {
      const pw = 16 + Math.floor(hash2(gx, gy, nseed) * 14);
      const k = hash2(gx + 5, gy + 9, nseed);
      const t = k < 0.26 ? T.FIELD : k < 0.5 ? T.CROP : k < 0.74 ? T.MEADOW : T.GRASS;
      rect(gx, gy, pw, ph, t, Math.floor(hash2(gx, gy + 1, nseed) * 4));
      if (hash2(gx, gy, nseed + 1) < 0.55) { const gap = gx + 2 + Math.floor(hash2(gx, gy, nseed + 2) * (pw - 5)); for (let x = gx; x < gx + pw; x++) if (x < gap || x > gap + 2) set(x, gy + ph - 1, T.HEDGE); }
      if (hash2(gx, gy, nseed + 3) < 0.45) { const gap = gy + 2 + Math.floor(hash2(gx, gy, nseed + 4) * (ph - 5)); for (let y = gy; y < gy + ph; y++) if (y < gap || y > gap + 2) set(gx + pw - 1, y, T.HEDGE); }
      gx += pw;
    }
    gy += ph;
  }
  const wood = (cx: number, cy: number, rxx: number, ryy: number) => {
    for (let y = cy - ryy - 3; y <= cy + ryy + 3; y++) for (let x = cx - rxx - 3; x <= cx + rxx + 3; x++) {
      const d = ((x - cx) / rxx) ** 2 + ((y - cy) / ryy) ** 2 + (vnoise(x / 5, y / 5, nseed) - 0.5) * 0.7;
      if (d < 1) set(x, y, T.FOREST, Math.floor(hash2(x, y, nseed) * 4));
    }
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const n = vnoise(x / 26, y / 26, nseed) * 0.65 + vnoise(x / 9, y / 9, nseed + 5) * 0.35;
    const inTown = x > townBox.x0 && x < townBox.x1 && y > townBox.y0 && y < townBox.y1;
    if (n > 0.64 && !inTown) set(x, y, T.FOREST, Math.floor(hash2(x, y, nseed) * 4));
  }
  wood(B - 62, SY + 54, 12, 9);   // Hangman's Wood, between the town and Harrow Farm
  wood(B - 44, WY + 22, 10, 7);   // Thistle Copse
  wood(B + 60, SY + 50, 11, 9);

  // ---- river
  for (let y = 0; y < H; y++) {
    const c = rx(y);
    for (let x = c - 2; x <= c + 2; x++) set(x, y, T.WATER);
    const inTown = y > RY - 8 && y < SY + 40;
    for (const sx of [c - 3, c + 3, c - 4, c + 4]) if (!inTown && hash2(sx, y, nseed + 8) < (Math.abs(sx - c) === 3 ? 0.55 : 0.2) && soft(get(sx, y))) set(sx, y, T.MARSH);
    for (const sx of [c - 3, c + 3]) if (inTown && soft(get(sx, y))) set(sx, y, T.GRASS);
  }

  // ---- railway (two tiles deep). The river span is down.
  for (let x = 0; x < W; x++) for (const y of [RY, RY + 1]) {
    if (get(x, y) === T.WATER) { if (Math.abs(x - rx(y)) >= 1) set(x, y, T.RAILBRIDGE); } else set(x, y, T.RAIL);
  }

  // ---- road network
  const nodes: RoadNode[] = [], edges: RoadEdge[] = [];
  const nodeKey = new Map<string, number>();
  const N = (key: string, x: number, y: number) => { nodeKey.set(key, nodes.length); nodes.push({ id: nodes.length, key, x: x * TILE, y: y * TILE, edges: [] }); };
  const crossingDefs: GameMap['crossingDefs'] = [];
  const carve = (x0: number, y0: number, x1: number, y1: number, kind: 'road' | 'street' | 'wood' | 'path') => {
    let x = x0, y = y0; const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1; let err = dx - dy;
    for (;;) {
      const cells = kind === 'path' ? [[x, y]] : [[x - 1, y - 1], [x, y - 1], [x - 1, y], [x, y]];
      for (const [cx, cy] of cells) {
        const t = get(cx, cy);
        if (t === T.RAIL) variant[I(cx, cy)] = 9;
        else if (t === T.WATER || t === T.BRIDGE || t === T.WOODBRIDGE || t === T.FOOTBRIDGE) set(cx, cy, kind === 'path' ? T.FOOTBRIDGE : kind === 'wood' ? T.WOODBRIDGE : T.BRIDGE);
        else if (t === T.ROAD || t === T.STREET) { /* keep */ }
        else if (kind === 'path') { if (t !== T.BUILDING && t !== T.PLATFORM) set(cx, cy, T.PATH); }
        else set(cx, cy, kind === 'street' ? T.STREET : T.ROAD);
      }
      if (x === x1 && y === y1) break;
      const e2 = 2 * err; if (e2 > -dy) { err -= dy; x += sx; } if (e2 < dx) { err += dx; y += sy; }
    }
  };
  const road = (a: string, b: string, via: [number, number][] = [], kind: 'road' | 'street' | 'wood' = 'road') => {
    const na = nodes[nodeKey.get(a)!], nb = nodes[nodeKey.get(b)!];
    const tp: [number, number][] = [[na.x / TILE, na.y / TILE], ...via, [nb.x / TILE, nb.y / TILE]];
    for (let i = 0; i < tp.length - 1; i++) carve(tp[i][0], tp[i][1], tp[i + 1][0], tp[i + 1][1], kind);
    const pts = tp.map(([x, y]) => ({ x: x * TILE, y: y * TILE }));
    const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    const e: RoadEdge = { id: edges.length, a: na.id, b: nb.id, pts, cum, len: cum[cum.length - 1], crossing: -1, town: kind === 'street' };
    edges.push(e); na.edges.push(e.id); nb.edges.push(e.id);
    return e.id;
  };
  const M = SY + 2; // main-road row outside the town
  // west
  N('wEdge', 0, M); N('wJ28', 28, M); N('dunX', 50, M); N('dunYard', 50, RY + 18); N('dunInf', 70, M); N('sJ', 100, M);
  N('wXingS', 28, RY + 5); N('wXingN', 28, RY - 3); N('nw', 28, 36); N('nJ', B - 62, 36); N('thistle', rxW - 22, WY + 4);
  N('wGate', B - 92, SY); N('schoolJ', B - 70, SY); N('schoolGate', B - 70, SY - 11); N('stationJ', B - 48, SY); N('tramJ', B - 48, SY - 22);
  N('backJ', B - 70, SY - 22); N('coalJ', B - 70, RY + 12); N('dumpW', B - 62, RY + 12); N('forecourt', B - 48, RY + 12);
  N('churchJ', B - 40, SY); N('sGate', B - 40, SY + 24); N('sqE', B - 22, SY); N('quayJ', B - 7, SY);
  N('yardGate', B - 22, RY + 14); N('quayN', rx(RY + 14) - 7, RY + 14);
  const tanY = SY + 30, tanX = rx(tanY) - 8;
  N('tannery', tanX, tanY); N('innJ', rxS - 9, SB); N('harrowJ', rxS - 44, SB);
  // east
  N('eBr', B + 7, SY); N('eGate', B + 14, SY); N('eMP', B + 14, SY + 8); N('prioryJ', B + 28, SY); N('priory', B + 28, SY - 9); N('eOut', B + 46, SY);
  N('e1', 290, M); N('kInf', 312, M); N('karskX', 334, M); N('karskYard', 334, RY + 18); N('eJ358', 358, M); N('eEdge', 383, M);
  N('eXingS', 358, RY + 5); N('eXingN', 358, RY - 3); N('ne', 358, 36); N('eN', B + 28, 36); N('weirMill', rxW + 14, WY + 4);
  N('sallow', rxS + 10, SB); N('sallowE', rxS + 34, SB);

  road('wEdge', 'wJ28'); road('wJ28', 'dunX'); road('dunX', 'dunYard'); road('dunX', 'dunInf'); road('dunInf', 'sJ');
  road('wJ28', 'wXingS');
  const wx = road('wXingS', 'wXingN'); road('wXingN', 'nw'); road('nw', 'nJ'); road('nJ', 'thistle', [[rxW - 30, 36]]);
  road('sJ', 'wGate', [[B - 96, M]]); road('wGate', 'schoolJ', [], 'street'); road('schoolJ', 'stationJ', [], 'street'); road('stationJ', 'churchJ', [], 'street');
  road('churchJ', 'sqE', [], 'street'); road('sqE', 'quayJ', [], 'street');
  road('schoolJ', 'schoolGate', [], 'street'); road('schoolGate', 'backJ', [], 'street'); road('backJ', 'coalJ', [], 'street'); road('coalJ', 'dumpW', [], 'street');
  road('dumpW', 'forecourt', [], 'street'); road('forecourt', 'tramJ', [], 'street'); road('tramJ', 'stationJ', [], 'street'); road('backJ', 'tramJ', [], 'street');
  road('dumpW', 'nJ', [[B - 62, RY - 6]]);
  road('churchJ', 'sGate', [], 'street'); road('sGate', 'harrowJ', [[B - 40, SY + 40], [rxS - 44, SB - 20]]);
  road('sJ', 'harrowJ', [[104, SY + 40], [130, SB]]);
  road('sqE', 'yardGate', [], 'street'); road('yardGate', 'quayN', [], 'street');
  { const via: [number, number][] = []; for (let y = RY + 18; y < SY - 2; y += 4) via.push([rx(y) - 7, y]); road('quayN', 'quayJ', via, 'street'); }
  { const via: [number, number][] = []; for (let y = SY + 5; y < tanY - 2; y += 5) via.push([rx(y) - 7, y]); road('quayJ', 'tannery', via, 'street'); }
  { const via: [number, number][] = []; for (let y = tanY + 5; y < SB - 4; y += 6) via.push([rx(y) - 8, y]); road('tannery', 'innJ', via); }
  road('harrowJ', 'innJ');
  const sb = road('quayJ', 'eBr', [], 'street');
  road('eBr', 'eGate', [], 'street'); road('eGate', 'prioryJ', [], 'street'); road('prioryJ', 'eOut', [], 'street'); road('prioryJ', 'priory', [], 'street');
  road('eGate', 'eMP', [], 'street');
  { const via: [number, number][] = []; for (let y = SY + 14; y < SB - 6; y += 6) via.push([rx(y) + 9, y]); road('eMP', 'sallow', via); }
  road('eOut', 'e1', [[B + 52, M]]); road('e1', 'kInf'); road('kInf', 'karskX'); road('karskX', 'karskYard'); road('karskX', 'eJ358'); road('eJ358', 'eEdge');
  road('eJ358', 'eXingS'); const ex = road('eXingS', 'eXingN'); road('eXingN', 'ne'); road('ne', 'eN'); road('eN', 'weirMill', [[rxW + 22, 36]]);
  road('priory', 'eN', [[B + 28, RY + 6]]);
  const ssb = road('innJ', 'sallow', [], 'wood'); road('sallow', 'sallowE'); road('sallowE', 'e1', [[286, SB - 26]]);
  crossingDefs.push({ key: 'stone', name: 'Stone Bridge', edge: sb, kind: 'bridge', place: 'quay', rail: -1 });
  crossingDefs.push({ key: 'south', name: 'Sallow Bridge', edge: ssb, kind: 'bridge', place: 'inn', rail: -1 });
  crossingDefs.push({ key: 'wx', name: 'Dunmere level crossing', edge: wx, kind: 'level', place: 'dunmere', rail: 0 });
  crossingDefs.push({ key: 'ex', name: 'Karsk level crossing', edge: ex, kind: 'level', place: 'karsk', rail: 1 });
  // footpaths: the weir footbridge and a few lanes for men on foot
  carve(rxW - 22, WY + 4, rxW - 6, WY, 'path'); carve(rxW - 6, WY, rxW + 6, WY, 'path'); carve(rxW + 6, WY, rxW + 14, WY + 4, 'path');
  carve(B - 22, SY + 1, B - 22, SY + 7, 'path');

  // ---- helpers for structures
  const bld = (x: number, y: number, w: number, h: number, kind: string, name?: string) => {
    rect(x, y, w, h, T.BUILDING); buildings.push({ id: buildings.length, x, y, w, h, kind, name, v: Math.floor(hash2(x, y, nseed) * 8) });
  };
  const wallH = (x0: number, x1: number, y: number, gaps: number[] = [], t: T = T.WALL) => { for (let x = x0; x <= x1; x++) if (!gaps.includes(x)) { const g = get(x, y); if (g !== T.BUILDING && g !== T.STREET && g !== T.ROAD && g !== T.RAIL && g !== T.WATER) set(x, y, t); } };
  const wallV = (x: number, y0: number, y1: number, gaps: number[] = [], t: T = T.WALL) => { for (let y = y0; y <= y1; y++) if (!gaps.includes(y)) { const g = get(x, y); if (g !== T.BUILDING && g !== T.STREET && g !== T.ROAD && g !== T.RAIL && g !== T.WATER) set(x, y, t); } };
  const yard = (x: number, y: number, w: number, h: number) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) { const g = get(xx, yy); if (soft(g)) set(xx, yy, T.YARD); } };
  const ruin = (x: number, y: number, w: number, h: number, name: string) => {
    rect(x, y, w, h, T.RUBBLE);
    for (let xx = x; xx < x + w; xx++) for (const yy of [y, y + h - 1]) { const k = hash2(xx, yy, nseed + 20); set(xx, yy, k < 0.2 ? T.RUBBLE : k < 0.6 ? T.WALL : T.RUIN); }
    for (let yy = y; yy < y + h; yy++) for (const xx of [x, x + w - 1]) { const k = hash2(xx, yy, nseed + 21); set(xx, yy, k < 0.2 ? T.RUBBLE : k < 0.6 ? T.WALL : T.RUIN); }
    set(x + (w >> 1), y, T.RUBBLE); set(x + (w >> 1), y + h - 1, T.RUBBLE); set(x, y + (h >> 1), T.RUBBLE); set(x + w - 1, y + (h >> 1), T.RUBBLE);
    for (let i = 0; i < w * h / 14; i++) { const xx = x + 2 + Math.floor(hash2(i, x, nseed + 22) * (w - 4)), yy = y + 2 + Math.floor(hash2(i, y, nseed + 23) * (h - 4)); set(xx, yy, T.WALL); }
    buildings.push({ id: buildings.length, x, y, w, h, kind: 'ruin', name, v: 0 });
  };
  const crates = (x: number, y: number, w = 2, h = 1) => { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (get(xx, yy) === T.YARD || soft(get(xx, yy)) || get(xx, yy) === T.STREET) set(xx, yy, T.CRATES, Math.floor(hash2(xx, yy, nseed) * 4)); };
  const P = (kind: string, x: number, y: number, a = 0) => props.push({ kind, x: x * TILE, y: y * TILE, a });

  // ---- railheads
  const railheadYard = (x0: number, f: Faction, mirror: boolean) => {
    yard(x0, RY + 2, 32, 18);
    rect(x0 + 2, RY + 2, 28, 1, T.PLATFORM);
    const sx = (dx: number, w = 0) => (mirror ? x0 + 31 - dx - (w ? w - 1 : 0) : x0 + dx);
    bld(sx(2, 9), RY + 4, 9, 4, 'depot', 'Stores shed'); bld(sx(13, 9), RY + 4, 9, 4, 'depot', 'Ammunition shed');
    crates(sx(24, 2), RY + 4, 2, 2); crates(sx(27, 2), RY + 5, 2, 1); crates(sx(24, 3), RY + 7, 3, 1);
    P('watertower', sx(29) + 0.5, RY + 9); P('flag' + f, sx(22) + 0.5, RY + 9.5);
    for (let i = 0; i < 5; i++) P('fueldrum', sx(26 + (i % 3)) + 0.5, RY + 11.5 + (i > 2 ? 1 : 0));
  };
  railheadYard(34, 0, false); railheadYard(318, 1, true);
  P('signal', 14, RY - 1); P('signal', 372, RY - 1); P('gate', 28, RY - 1.5); P('gate', 28, RY + 3.5); P('gate', 358, RY - 1.5); P('gate', 358, RY + 3.5);
  // rear infirmaries and camps
  bld(62, SY - 8, 13, 7, 'hospital', 'Dunmere Infirmary'); yard(62, SY - 1, 16, 2);
  bld(300, SY - 8, 13, 7, 'hospital', 'Karsk Infirmary'); yard(298, SY - 1, 16, 2);
  for (const [cx, cy] of [[58, SY + 8], [306, SY + 8]] as const) {
    yard(cx, cy, 14, 9);
    for (let i = 0; i < 6; i++) { const tx = cx + 1 + (i % 3) * 4, ty = cy + 1 + Math.floor(i / 3) * 4; rect(tx, ty, 3, 3, T.BUILDING); buildings.push({ id: buildings.length, x: tx, y: ty, w: 3, h: 3, kind: 'tent', v: i }); }
    wallH(cx - 1, cx + 14, cy + 9, [cx + 6, cx + 7], T.SANDBAG);
  }

  // ---- the market town, west bank
  // station
  rect(B - 60, RY + 2, 25, 1, T.PLATFORM);
  bld(B - 58, RY + 3, 20, 5, 'station', 'Veldmoor Station');
  for (let y = RY + 8; y <= RY + 13; y++) for (let x = B - 58; x <= B - 37; x++) if (soft(get(x, y))) set(x, y, T.STREET);
  wallV(B - 36, RY + 3, RY + 13, [RY + 9, RY + 10]); wallH(B - 36, B - 33, RY + 13, [B - 34]);
  crates(B - 44, RY + 9, 2, 1); crates(B - 54, RY + 9, 2, 1); wallH(B - 47, B - 44, RY + 14, [], T.SANDBAG); wallH(B - 56, B - 52, RY + 14, [], T.SANDBAG);
  P('watertower', B - 61.5, RY + 5); P('signal', B - 34, RY - 1); P('lamp', B - 50, RY + 9); P('clock', B - 48, RY + 8);
  // west dump compound (coal yard)
  yard(B - 69, RY + 4, 8, 7); wallH(B - 69, B - 62, RY + 3); wallV(B - 69, RY + 4, RY + 9); crates(B - 68, RY + 5, 2, 2);
  // goods yard: sidings, shed, office
  yard(B - 34, RY - 9, 28, 9); yard(B - 34, RY + 2, 28, 12);
  for (const sy of [RY - 3, RY - 6]) for (let x = B - 33; x <= B - 9; x++) set(x, sy, T.RAIL, 1);
  ruin(B - 31, RY + 4, 11, 7, 'Goods Shed');
  bld(B - 14, RY + 3, 6, 5, 'office', 'Yard office');
  crates(B - 18, RY + 4, 2, 2); crates(B - 19, RY + 9, 3, 1); crates(B - 12, RY + 10, 2, 2); crates(B - 26, RY - 5, 3, 1); crates(B - 16, RY - 8, 2, 2); crates(B - 30, RY - 8, 2, 1);
  for (const [wxx, wy] of [[B - 24, RY - 3], [B - 15, RY - 6], [B - 20, RY - 6]] as const) { rect(wxx, wy, 4, 1, T.CRATES, 8); P('wagon', wxx + 2, wy + 0.5); }
  wallV(B - 35, RY + 2, RY + 13, [RY + 11, RY + 12]); wallH(B - 35, B - 24, RY + 14, [B - 29, B - 28]); wallH(B - 19, B - 8, RY + 14, [B - 13]);
  P('crane', B - 20.5, RY + 2.5); P('lamp', B - 21, RY + 12); P('flag1', B - 10.5, RY + 2);
  // market square and town hall
  for (let y = SY - 10; y <= SY + 1; y++) for (let x = B - 35; x <= B - 23; x++) set(x, y, T.STREET, 2);
  bld(B - 35, SY - 17, 13, 6, 'hall', 'Town Hall');
  rect(B - 30, SY - 6, 2, 2, T.WALL, 5); P('fountain', B - 29, SY - 5);
  crates(B - 34, SY - 8, 2, 1); crates(B - 26, SY - 9, 2, 1); crates(B - 33, SY - 3, 1, 2); crates(B - 25, SY - 4, 2, 1);
  P('stall', B - 33, SY - 7.5); P('stall', B - 25, SY - 8.5); P('lamp', B - 35.5, SY - 2); P('lamp', B - 22.5, SY - 9);
  // tram stop
  bld(B - 53, SY - 25, 3, 2, 'shelter', 'Tram stop'); rect(B - 52, SY - 20, 2, 5, T.CRATES, 9); P('tramcar', B - 51, SY - 17.5);
  wallH(B - 56, B - 51, SY - 14, [B - 54]); wallV(B - 45, SY - 27, SY - 24); wallH(B - 45, B - 42, SY - 20, [], T.SANDBAG); P('lamp', B - 49.5, SY - 24.5); P('tramsign', B - 50, SY - 22.5);
  // school and schoolyard (field hospital)
  bld(B - 88, SY - 22, 13, 7, 'school', 'Veldmoor School');
  yard(B - 88, SY - 15, 17, 8);
  wallH(B - 89, B - 71, SY - 7, [B - 80, B - 79]); wallV(B - 89, SY - 22, SY - 7); wallV(B - 71, SY - 22, SY - 7, [SY - 12, SY - 11, SY - 10]); wallH(B - 75, B - 71, SY - 23);
  P('redcross', B - 82, SY - 18.5); P('tree', B - 86, SY - 9); P('tree', B - 74, SY - 20); P('bench', B - 84, SY - 13.5);
  // church and churchyard, west mortar pit
  bld(B - 57, SY + 6, 6, 11, 'church', "St Brannoc's");
  wallH(B - 61, B - 43, SY + 4, [B - 50, B - 49]); wallV(B - 61, SY + 4, SY + 19); wallV(B - 43, SY + 4, SY + 19, [SY + 11, SY + 12]); wallH(B - 61, B - 43, SY + 19, [B - 47]);
  for (let i = 0; i < 9; i++) P('grave', B - 49 + (i % 3) * 2, SY + 7 + Math.floor(i / 3) * 3);
  P('tree', B - 59, SY + 6); P('tree', B - 46, SY + 17);
  yard(B - 50, SY + 21, 7, 6); wallH(B - 51, B - 45, SY + 21, [B - 48], T.SANDBAG); wallV(B - 51, SY + 22, SY + 26, [], T.SANDBAG); wallH(B - 51, B - 45, SY + 27, [], T.SANDBAG);
  // orchard
  rect(B - 20, SY + 8, 12, 15, T.ORCHARD);
  wallV(B - 21, SY + 7, SY + 23, [SY + 15, SY + 16]); wallH(B - 21, B - 9, SY + 7, [B - 15, B - 14]); wallH(B - 21, B - 13, SY + 23, [B - 17]);
  // quay
  bld(B - 14, SY - 7, 5, 4, 'customs', 'Customs house'); wallH(B - 12, B - 5, SY + 4, [B - 8]); crates(B - 12, SY - 2, 2, 1); crates(B - 9, SY + 2, 2, 1);
  wallV(B - 4, SY - 8, SY - 3, [], T.WALL); wallV(B - 4, SY + 2, SY + 7, [], T.WALL); P('lamp', B - 5.5, SY - 2); P('lamp', B + 5.5, SY + 1);
  // tannery yard, east mortar pit
  yard(tanX - 12, tanY - 5, 11, 10); bld(tanX - 12, tanY - 5, 6, 4, 'tannery', 'Tannery');
  wallV(tanX - 13, tanY - 5, tanY + 4); wallH(tanX - 13, tanX - 3, tanY + 5, [tanX - 6]); wallH(tanX - 6, tanX - 3, tanY - 6);
  wallH(tanX - 11, tanX - 7, tanY + 1, [tanX - 9], T.SANDBAG); wallV(tanX - 12, tanY + 1, tanY + 4, [], T.SANDBAG); P('vat', tanX - 4.5, tanY - 3.5); P('vat', tanX - 4.5, tanY - 1.5);
  // ---- Eastgate
  yard(B + 17, SY + 4, 9, 8); bld(B + 20, SY + 4, 6, 3, 'garage', 'Motor pool'); P('flag1', B + 18, SY + 5);
  bld(B + 32, SY - 18, 12, 6, 'priory', "St Orla's Priory"); yard(B + 30, SY - 12, 15, 8);
  wallH(B + 29, B + 45, SY - 4, [B + 37, B + 38]); wallV(B + 45, SY - 18, SY - 4); wallV(B + 29, SY - 18, SY - 4, [SY - 10, SY - 9, SY - 8]);
  P('redcross', B + 38, SY - 15.5); P('tree', B + 43, SY - 6); P('well', B + 41, SY - 9);
  // ---- outlying farms and villages
  const hx = rxS - 54;
  bld(hx, SB - 13, 6, 5, 'farmhouse', 'Harrow Farm'); bld(hx + 9, SB - 13, 9, 5, 'barn', 'Harrow barn'); yard(hx - 1, SB - 8, 21, 6);
  wallV(hx + 20, SB - 14, SB - 3, [SB - 6]); wallH(hx - 2, hx + 20, SB - 14, [hx + 7]); wallV(hx - 2, SB - 14, SB - 3, [SB - 9]); crates(hx + 15, SB - 6, 2, 1); P('haycart', hx + 4, SB - 5); P('well', hx + 8, SB - 6);
  wallH(hx + 6, hx + 16, SB + 3, [hx + 11]); wallH(rxS - 34, rxS - 26, SB - 3, [rxS - 30], T.HEDGE);
  bld(rxS - 16, SB - 9, 7, 5, 'inn', "Ferryman's Inn"); bld(rxS - 17, SB + 3, 5, 4, 'barn', 'Inn stable'); yard(rxS - 20, SB - 4, 12, 3); yard(rxS - 20, SB + 1, 3, 6);
  wallV(rxS - 21, SB - 10, SB - 3, [SB - 6]); wallV(rxS - 21, SB + 2, SB + 8, [SB + 5]); wallH(rxS - 21, rxS - 9, SB - 10, [rxS - 15]); wallH(rxS - 12, rxS - 5, SB + 3, [], T.SANDBAG);
  bld(rxW - 28, WY - 3, 6, 5, 'farmhouse', 'Thistle Farm'); bld(rxW - 28, WY + 7, 8, 4, 'barn', 'Thistle barn'); yard(rxW - 30, WY + 2, 12, 5);
  wallV(rxW - 17, WY - 4, WY + 11, [WY + 3, WY + 4, WY + 5]); wallH(rxW - 30, rxW - 17, WY - 4, [rxW - 24]);
  bld(rxW - 12, WY - 5, 4, 3, 'cottage', 'Weir Cottage'); wallH(rxW - 9, rxW - 5, WY + 2, [], T.SANDBAG);
  bld(rxW + 8, WY - 6, 7, 5, 'mill', 'Weir Mill'); yard(rxW + 8, WY - 1, 10, 4); wallV(rxW + 6, WY - 6, WY - 1); wallH(rxW + 5, rxW + 9, WY + 2, [], T.SANDBAG); P('wheel', rxW + 7.5, WY - 4);
  crates(rxW + 15, WY - 1, 2, 1);

  // ---- houses along streets
  const houseKinds = ['house', 'house', 'house', 'shop', 'house', 'cottage'];
  const row = (x0: number, y0: number, x1: number, y1: number, sides: number[], dens = 0.85, kinds = houseKinds) => {
    const horiz = y0 === y1; const len = Math.abs(horiz ? x1 - x0 : y1 - y0); const dir = (horiz ? x1 - x0 : y1 - y0) > 0 ? 1 : -1;
    for (const side of sides) {
      let p = 1;
      while (p < len - 3) {
        const w = 4 + Math.floor(hash2(x0 + p, y0 + side, nseed + 30) * 3), d = 4 + Math.floor(hash2(x0 + p, y0 + side, nseed + 31) * 2);
        if (hash2(x0 + p * 3, y0 + side, nseed + 32) > dens) { p += 3; continue; }
        const along = (horiz ? x0 : y0) + dir * p; const a0 = dir > 0 ? along : along - w + 1;
        const off = side > 0 ? 2 : -(d + 2);
        const bx = horiz ? a0 : x0 + off, by = horiz ? y0 + off : a0, bw = horiz ? w : d, bh = horiz ? d : w;
        if (areaSoft(bx - 1, by - 1, bw + 2, bh + 2)) {
          bld(bx, by, bw, bh, kinds[Math.floor(hash2(bx, by, nseed + 33) * kinds.length)]);
          const g = hash2(bx, by, nseed + 34);
          if (g < 0.7) { // back garden with a wall or hedge
            const gd = 3 + Math.floor(g * 4); const wt = g < 0.4 ? T.WALL : T.HEDGE;
            if (horiz) { const gy = side > 0 ? by + bh + gd : by - gd - 1; if (areaSoft(bx, Math.min(gy, by + bh), bw, gd + 1) || areaSoft(bx, gy, bw, 1)) { wallH(bx, bx + bw - 1, gy, [bx + 1 + Math.floor(g * 10) % (bw - 1)], wt); if (g < 0.5) wallV(bx + bw, side > 0 ? by + bh : gy, side > 0 ? gy : by - 1, [], wt); } }
            else { const gx = side > 0 ? bx + bw + gd : bx - gd - 1; if (areaSoft(gx, by, 1, bh)) { wallV(gx, by, by + bh - 1, [by + 1 + Math.floor(g * 10) % (bh - 1)], wt); if (g < 0.5) wallH(side > 0 ? bx + bw : gx, side > 0 ? gx : bx - 1, by + bh, [], wt); } }
          }
        }
        p += w + 1 + Math.floor(hash2(x0 + p, y0, nseed + 35) * 2);
      }
    }
  };
  row(B - 92, SY, B - 37, SY, [1, -1]); row(B - 22, SY, B - 8, SY, [-1]); row(B - 21, SY - 1, B - 21, RY + 16, [1, -1], 0.8);
  row(B - 48, SY - 21, B - 48, SY - 2, [1, -1]); row(B - 70, SY - 1, B - 70, RY + 14, [1], 0.8); row(B - 68, SY - 22, B - 50, SY - 22, [1, -1], 0.9);
  row(B - 40, SY + 2, B - 40, SY + 23, [1]); row(B - 96, SY, B - 104, SY, [1, -1], 0.6, ['cottage', 'house']);
  row(B + 9, SY, B + 46, SY, [1, -1]); row(B + 28, SY - 2, B + 28, SY - 20, [-1], 0.8); row(B + 14, SY + 12, B + 14, SY + 24, [1], 0.7);
  row(40, M, 60, M, [1], 0.7, ['cottage', 'house']); row(76, M, 92, M, [1, -1], 0.6, ['cottage', 'house']); row(50, RY + 21, 50, M - 2, [-1], 0.6);
  row(316, M, 330, M, [1], 0.7, ['cottage', 'house']); row(338, M, 354, M, [1, -1], 0.6, ['cottage', 'house']); row(334, RY + 21, 334, M - 2, [1], 0.6);
  row(rxS + 12, SB, rxS + 34, SB, [1, -1], 0.9, ['cottage', 'house', 'house']); row(rxS + 10, SB - 2, rxS + 10, SB - 16, [1], 0.7, ['cottage']);
  row(rxW + 16, WY + 4, rxW + 26, WY + 4, [1], 0.8, ['cottage']); row(B - 62, 36, B - 50, 36, [1], 0.5, ['cottage']);
  // a little rubble and craters near the line, scattered trees and haystacks
  for (let i = 0; i < 40; i++) { const x = B - 44 + Math.floor(hash2(i, 1, nseed + 40) * 40), y = RY + Math.floor(hash2(i, 2, nseed + 41) * 44); if (get(x, y) === T.STREET || get(x, y) === T.YARD) { if (hash2(i, 3, nseed) < 0.35) set(x, y, T.RUBBLE); else P('crater', x + 0.5, y + 0.5); } }
  for (let i = 0; i < 260; i++) { const x = Math.floor(hash2(i, 5, nseed + 42) * W), y = Math.floor(hash2(i, 6, nseed + 43) * H); const t = get(x, y); if (t === T.GRASS || t === T.MEADOW) P('tree', x + 0.5, y + 0.5); else if (t === T.FIELD && i % 3 === 0) P('haystack', x + 0.5, y + 0.5); }
  P('bellpost', 28.8, RY + 3.2); P('bellpost', 357.2, RY + 3.2);

  // ---- landmarks
  const lm: Landmark[] = [];
  const L = (key: string, name: string, x: number, y: number, r: number, owner: -1 | Faction, sector: Landmark['sector'], settlement: string, key_ = false) =>
    lm.push({ id: lm.length, key, name, x: x * TILE, y: y * TILE, r: r * TILE, owner0: owner, key_, sector, adj: [], rear: [-1, -1], settlement });
  L('station', 'the Station', B - 47, RY + 10, 11, 0, 'town', 'Veldmoor', true);
  L('tram', 'the Tram Stop', B - 49, SY - 21, 7, 0, 'town', 'Veldmoor');
  L('school', 'the Schoolyard', B - 79, SY - 12, 9, 0, 'town', 'Veldmoor');
  L('church', "St Brannoc's Churchyard", B - 50, SY + 11, 9, 0, 'town', 'Veldmoor');
  L('westgate', 'the West Gate', B - 88, SY + 1, 7, 0, 'town', 'Veldmoor');
  L('market', 'the Market Square', B - 29, SY - 5, 8, -1, 'town', 'Veldmoor', true);
  L('shed', 'the Goods Shed', B - 26, RY + 7, 6, 1, 'town', 'Veldmoor');
  L('yard', 'the Goods Yard', B - 16, RY + 9, 8, 1, 'town', 'Veldmoor', true);
  L('orchard', 'the Orchard Wall', B - 17, SY + 12, 8, 1, 'town', 'Veldmoor');
  L('quay', 'the Bridge Quay', B - 9, SY, 7, 1, 'town', 'Veldmoor', true);
  L('tannery', 'the Tannery Yard', tanX - 7, tanY, 7, 1, 'town', 'Veldmoor');
  L('eastgate', 'Eastgate', B + 16, SY + 2, 9, 1, 'town', 'Eastgate');
  L('priory', "St Orla's Priory", B + 36, SY - 8, 8, 1, 'rear', 'Eastgate');
  L('harrow', 'Harrow Farm', hx + 10, SB - 5, 11, 0, 'south', 'Harrow Farm');
  L('inn', "the Ferryman's Inn", rxS - 14, SB - 1, 9, 1, 'south', 'Low Sallow');
  L('sallow', 'Low Sallow', rxS + 16, SB, 10, 1, 'south', 'Low Sallow');
  L('thistle', 'Thistle Farm', rxW - 20, WY + 3, 11, 0, 'north', 'Thistle Farm');
  L('mill', 'Weir Mill', rxW + 12, WY + 1, 9, 1, 'north', 'Weir Mill');
  L('dunmere', 'Dunmere', 62, SY + 10, 14, 0, 'rear', 'Dunmere');
  L('karsk', 'Karsk', 312, SY + 10, 14, 1, 'rear', 'Karsk');
  const lk = new Map(lm.map((l) => [l.key, l.id]));
  const adj = (a: string, bs: string[]) => { for (const b of bs) { const ia = lk.get(a)!, ib = lk.get(b)!; if (!lm[ia].adj.includes(ib)) lm[ia].adj.push(ib); if (!lm[ib].adj.includes(ia)) lm[ib].adj.push(ia); } };
  adj('station', ['tram', 'shed', 'market', 'school']); adj('tram', ['market', 'school', 'church']); adj('school', ['westgate']);
  adj('church', ['market', 'westgate', 'orchard']); adj('westgate', ['dunmere', 'harrow']); adj('market', ['shed', 'orchard', 'quay']);
  adj('shed', ['yard']); adj('yard', ['quay']); adj('orchard', ['quay', 'tannery']); adj('quay', ['eastgate', 'tannery']);
  adj('tannery', ['inn']); adj('eastgate', ['priory', 'sallow', 'karsk']); adj('harrow', ['inn', 'dunmere']); adj('inn', ['sallow']);
  adj('sallow', ['karsk']); adj('thistle', ['mill', 'dunmere']); adj('mill', ['karsk', 'priory']);
  for (const f of [0, 1] as const) { // fallback = neighbour closest (in hops) to the home base
    const base = lk.get(f === 0 ? 'dunmere' : 'karsk')!; const dist = new Array(lm.length).fill(99); dist[base] = 0; const q = [base];
    while (q.length) { const c = q.shift()!; for (const n of lm[c].adj) if (dist[n] > dist[c] + 1) { dist[n] = dist[c] + 1; q.push(n); } }
    for (const l of lm) { let best = -1; for (const n of l.adj) if (dist[n] < dist[l.id] && (best < 0 || dist[n] < dist[best] || (dist[n] === dist[best] && lm[n].owner0 === f && lm[best].owner0 !== f))) best = n; l.rear[f] = best; }
  }

  // ---- rail lines (train head position runs along pts)
  const railY = (RY + 1) * TILE;
  const rails: RailLine[] = [
    { faction: 0, pts: [{ x: -160, y: railY }, { x: 62 * TILE, y: railY }], len: 62 * TILE + 160, stopS: 62 * TILE + 160, signalS: 14 * TILE + 160, crossingS: 28 * TILE + 160, dir: 1 },
    { faction: 1, pts: [{ x: W * TILE + 160, y: railY }, { x: 322 * TILE, y: railY }], len: (W - 322) * TILE + 160, stopS: (W - 322) * TILE + 160, signalS: (W - 372) * TILE + 160, crossingS: (W - 358) * TILE + 160, dir: -1 },
  ];

  // ---- starting dispositions
  const sm = (v: number) => Math.round(v * r.range(0.6, 1.35));
  const sites: SiteDef[] = [
    { key: 'src0', kind: 'source', name: 'Halvern Rear Depot (off map)', faction: 0, x: -20, y: RY + 1, node: '', place: '', inv: { ammo: 9000, mortar: 520, fuel: 1600, medical: 700, stores: 1800 } },
    { key: 'src1', kind: 'source', name: 'Karelt Rear Depot (off map)', faction: 1, x: W + 20, y: RY + 1, node: '', place: '', inv: { ammo: 9000, mortar: 520, fuel: 1600, medical: 700, stores: 1800 } },
    { key: 'rh0', kind: 'railhead', name: 'Dunmere Railhead', faction: 0, x: 56, y: RY + 9, node: 'dunYard', place: 'dunmere',
      inv: { ammo: sm(520), mortar: sm(46), fuel: sm(150), medical: sm(60), stores: sm(130) }, want: { ammo: 1100, mortar: 80, fuel: 240, medical: 110, stores: 260 },
      bays: [[40, RY + 10, -1.5708], [46, RY + 10, -1.5708]], parks: [[37, RY + 15, 0], [40, RY + 15, 0], [43, RY + 15, 0], [46, RY + 15, 0], [55, RY + 15, 0], [58, RY + 15, 0], [61, RY + 15, 0], [55, RY + 12, 0], [58, RY + 12, 0], [61, RY + 12, 0]] },
    { key: 'rh1', kind: 'railhead', name: 'Karsk Halt Railhead', faction: 1, x: 328, y: RY + 9, node: 'karskYard', place: 'karsk',
      inv: { ammo: sm(480), mortar: sm(30), fuel: sm(150), medical: sm(60), stores: sm(130) }, want: { ammo: 1100, mortar: 80, fuel: 240, medical: 110, stores: 260 },
      bays: [[344, RY + 10, -1.5708], [338, RY + 10, -1.5708]], parks: [[347, RY + 15, 0], [344, RY + 15, 0], [341, RY + 15, 0], [338, RY + 15, 0], [329, RY + 15, 0], [326, RY + 15, 0], [323, RY + 15, 0], [329, RY + 12, 0], [326, RY + 12, 0], [323, RY + 12, 0]] },
    { key: 'hosp0r', kind: 'hospital', name: 'Dunmere Infirmary', faction: 0, x: 68, y: SY - 1, node: 'dunInf', place: 'dunmere', beds: 16, staff: 6, inv: { medical: 34, fuel: 24 }, want: { medical: 40, fuel: 30 }, bays: [[66, SY, 0], [70, SY, 0]], parks: [[74, SY, 0], [77, SY, 0]] },
    { key: 'hosp0', kind: 'hospital', name: 'Schoolhouse Field Hospital', faction: 0, x: B - 82, y: SY - 15, node: 'schoolGate', place: 'school', beds: 10, staff: 4, inv: { medical: sm(16), fuel: 20 }, want: { medical: 30, fuel: 30 }, bays: [[B - 77, SY - 12, 3.1416], [B - 77, SY - 9.5, 3.1416]], parks: [[B - 83, SY - 9.5, 3.1416], [B - 86, SY - 12, 3.1416]] },
    { key: 'dump0', kind: 'dump', name: 'Coal Yard dump', faction: 0, x: B - 65, y: RY + 9, node: 'dumpW', place: 'station', inv: { ammo: sm(170), stores: 28 }, want: { ammo: 260, stores: 40 }, bays: [[B - 64, RY + 10.5, 3.1416]] },
    { key: 'mortar0', kind: 'mortar', name: 'Vicarage mortar pit', faction: 0, x: B - 47, y: SY + 24, node: 'sGate', place: 'church', inv: { mortar: r.int(4, 20) }, want: { mortar: 30 }, bays: [[B - 43, SY + 24, 3.1416]], crewAt: [B - 47, SY + 24] },
    { key: 'ccp0', kind: 'ccp', name: 'Tram Stop aid post', faction: 0, x: B - 52, y: SY - 23, node: 'tramJ', place: 'tram', teams: 2, bays: [[B - 50.5, SY - 22.6, 3.1416]] },
    { key: 'dump0s', kind: 'dump', name: 'Harrow Farm dump', faction: 0, x: hx + 2, y: SB - 6, node: 'harrowJ', place: 'harrow', inv: { ammo: sm(140), stores: 20 }, want: { ammo: 200, stores: 30 }, bays: [[hx + 6, SB - 4, 3.1416]] },
    { key: 'ccp0s', kind: 'ccp', name: 'Harrow Farm aid post', faction: 0, x: hx + 1, y: SB - 3.5, node: 'harrowJ', place: 'harrow', teams: 1, bays: [[hx + 4, SB - 2.5, 3.1416]] },
    { key: 'dump0n', kind: 'dump', name: 'Thistle Farm dump', faction: 0, x: rxW - 26, y: WY + 4, node: 'thistle', place: 'thistle', inv: { ammo: sm(110), stores: 16 }, want: { ammo: 140, stores: 24 }, bays: [[rxW - 23, WY + 5.5, 0]] },
    { key: 'ccp0n', kind: 'ccp', name: 'Thistle Farm aid post', faction: 0, x: rxW - 28, y: WY + 5.5, node: 'thistle', place: 'thistle', teams: 1, bays: [[rxW - 25, WY + 3.2, 0]] },

    { key: 'hosp1r', kind: 'hospital', name: 'Karsk Infirmary', faction: 1, x: 306, y: SY - 1, node: 'kInf', place: 'karsk', beds: 16, staff: 6, inv: { medical: 34, fuel: 24 }, want: { medical: 40, fuel: 30 }, bays: [[304, SY, 3.1416], [308, SY, 3.1416]], parks: [[300, SY, 3.1416], [311.5, SY, 3.1416]] },
    { key: 'hosp1', kind: 'hospital', name: "St Orla's Priory Hospital", faction: 1, x: B + 37, y: SY - 12, node: 'priory', place: 'priory', beds: 10, staff: 4, inv: { medical: sm(14), fuel: 20 }, want: { medical: 30, fuel: 30 }, bays: [[B + 33, SY - 10, 0], [B + 33, SY - 7.5, 0]], parks: [[B + 38, SY - 6.5, 0], [B + 41, SY - 10.5, 0]] },
    { key: 'mp1', kind: 'motorpool', name: 'Eastgate motor pool', faction: 1, x: B + 21, y: SY + 8, node: 'eMP', place: 'eastgate', parks: [[B + 19, SY + 8.5, 3.1416], [B + 22.5, SY + 8.5, 3.1416], [B + 19, SY + 10.5, 3.1416]] },
    { key: 'dump1', kind: 'dump', name: 'Goods Yard dump', faction: 1, x: B - 17, y: RY + 11, node: 'yardGate', place: 'yard', inv: { ammo: sm(60), stores: 8 }, want: { ammo: 260, stores: 40 }, bays: [[B - 20, RY + 12, -1.5708]] },
    { key: 'mortar1', kind: 'mortar', name: 'Tannery mortar pit', faction: 1, x: tanX - 9, y: tanY + 3, node: 'tannery', place: 'tannery', inv: { mortar: r.int(4, 20) }, want: { mortar: 30 }, bays: [[tanX - 4, tanY + 2, 1.5708]], crewAt: [tanX - 9, tanY + 3] },
    { key: 'ccp1', kind: 'ccp', name: 'Quay aid post', faction: 1, x: B - 10, y: SY + 2.5, node: 'quayJ', place: 'quay', teams: 2, bays: [[B - 8.5, SY + 1.8, 0]] },
    { key: 'dump1s', kind: 'dump', name: "Ferryman's Inn dump", faction: 1, x: rxS - 18, y: SB - 3, node: 'innJ', place: 'inn', inv: { ammo: sm(120), stores: 18 }, want: { ammo: 200, stores: 30 }, bays: [[rxS - 13, SB - 2.6, 0]] },
    { key: 'ccp1s', kind: 'ccp', name: "Ferryman's Inn aid post", faction: 1, x: rxS - 19, y: SB + 3, node: 'innJ', place: 'inn', teams: 1, bays: [[rxS - 12, SB + 1.5, 0]] },
    { key: 'dump1n', kind: 'dump', name: 'Weir Mill dump', faction: 1, x: rxW + 16, y: WY + 1, node: 'weirMill', place: 'mill', inv: { ammo: sm(110), stores: 16 }, want: { ammo: 140, stores: 24 }, bays: [[rxW + 12, WY + 2.4, 0]] },
    { key: 'ccp1n', kind: 'ccp', name: 'Weir Mill aid post', faction: 1, x: rxW + 10, y: WY + 0.5, node: 'weirMill', place: 'mill', teams: 1, bays: [[rxW + 16, WY + 5.4, 0]] },
  ];
  const squads: SquadDef[] = [
    { key: 'w1', name: '1st Squad, A Coy', faction: 0, place: 'station', n: 8, kind: 'rifle', order: 'hold', dump: 'dump0', ccp: 'ccp0', sector: 'town', away: 1 },
    { key: 'w2', name: '2nd Squad, A Coy', faction: 0, place: 'tram', n: 8, kind: 'rifle', order: 'hold', dump: 'dump0', ccp: 'ccp0', sector: 'town' },
    { key: 'w3', name: '3rd Squad, A Coy', faction: 0, place: 'church', n: 8, kind: 'rifle', order: 'hold', dump: 'dump0', ccp: 'ccp0', sector: 'town', away: 1 },
    { key: 'w4', name: '4th Squad, A Coy', faction: 0, place: 'school', n: 8, kind: 'rifle', order: 'reserve', dump: 'dump0', ccp: 'ccp0', sector: 'town' },
    { key: 'w5', name: '1st Squad, B Coy', faction: 0, place: 'harrow', n: 8, kind: 'rifle', order: 'hold', dump: 'dump0s', ccp: 'ccp0s', sector: 'south' },
    { key: 'w6', name: '2nd Squad, B Coy', faction: 0, place: 'harrow', n: 8, kind: 'rifle', order: 'hold', dump: 'dump0s', ccp: 'ccp0s', sector: 'south' },
    { key: 'w7', name: '1st Squad, C Coy', faction: 0, place: 'thistle', n: 8, kind: 'rifle', order: 'hold', dump: 'dump0n', ccp: 'ccp0n', sector: 'north' },
    { key: 'w8', name: '1st Squad, D Coy', faction: 0, place: 'dunmere', n: 8, kind: 'rifle', order: 'reserve', dump: 'dump0', ccp: 'ccp0', sector: 'town' },
    { key: 'w9', name: '2nd Squad, D Coy', faction: 0, place: 'westgate', n: 8, kind: 'rifle', order: 'reserve', dump: 'dump0', ccp: 'ccp0', sector: 'town' },
    { key: 'e1', name: '1st Squad, No. 1 Coy', faction: 1, place: 'shed', n: 8, kind: 'rifle', order: 'hold', dump: 'dump1', ccp: 'ccp1', sector: 'town', away: 1 },
    { key: 'e2', name: '2nd Squad, No. 1 Coy', faction: 1, place: 'yard', n: 8, kind: 'rifle', order: 'hold', dump: 'dump1', ccp: 'ccp1', sector: 'town' },
    { key: 'e3', name: '3rd Squad, No. 1 Coy', faction: 1, place: 'orchard', n: 8, kind: 'rifle', order: 'hold', dump: 'dump1', ccp: 'ccp1', sector: 'town', away: 1 },
    { key: 'e4', name: '4th Squad, No. 1 Coy', faction: 1, place: 'quay', n: 8, kind: 'rifle', order: 'reserve', dump: 'dump1', ccp: 'ccp1', sector: 'town' },
    { key: 'e5', name: '1st Squad, No. 2 Coy', faction: 1, place: 'inn', n: 8, kind: 'rifle', order: 'hold', dump: 'dump1s', ccp: 'ccp1s', sector: 'south' },
    { key: 'e6', name: '2nd Squad, No. 2 Coy', faction: 1, place: 'sallow', n: 8, kind: 'rifle', order: 'reserve', dump: 'dump1s', ccp: 'ccp1s', sector: 'south' },
    { key: 'e7', name: '1st Squad, No. 3 Coy', faction: 1, place: 'mill', n: 8, kind: 'rifle', order: 'hold', dump: 'dump1n', ccp: 'ccp1n', sector: 'north' },
    { key: 'e8', name: '1st Squad, No. 4 Coy', faction: 1, place: 'eastgate', n: 8, kind: 'rifle', order: 'reserve', dump: 'dump1', ccp: 'ccp1', sector: 'town' },
    { key: 'e9', name: '2nd Squad, No. 4 Coy', faction: 1, place: 'karsk', n: 8, kind: 'rifle', order: 'reserve', dump: 'dump1', ccp: 'ccp1', sector: 'town' },
  ];
  const vehicles: VehicleDef[] = [];
  const lor = (f: Faction, n: number) => `Lorry ${String(n).padStart(2, '0')}`;
  for (let i = 1; i <= 8; i++) vehicles.push({ name: lor(1, i), kind: 'lorry', faction: 1, home: 'rh1' });
  for (let i = 11; i <= 17; i++) vehicles.push({ name: lor(0, i), kind: 'lorry', faction: 0, home: 'rh0' });
  // The observer arrives mid-campaign. Which lorries are already out, carrying what and for whom, is drawn from the
  // seed; nothing about what happens to them afterwards is arranged.
  const rearNodes = [['sJ', 'dunInf', 'wGate', 'dunX'], ['eOut', 'e1', 'kInf', 'eMP', 'karskX']];
  for (const f of [0, 1] as const) {
    const pool = vehicles.filter((v) => v.faction === f); const dests = sites.filter((d) => d.faction === f && (d.kind === 'dump' || d.kind === 'mortar' || (d.kind === 'hospital' && d.key.length === 5)));
    const out = r.int(1, 3) + (r.chance(0.5) ? 1 : 0);
    for (let k = 0; k < out && pool.length && dests.length; k++) {
      const v = pool.splice(r.int(0, pool.length - 1), 1)[0], d = dests.splice(r.int(0, dests.length - 1), 1)[0];
      const cargo = d.kind === 'mortar' ? { mortar: r.int(10, 20) } : d.kind === 'hospital' ? { medical: r.int(8, 14), fuel: r.int(4, 10) } : { ammo: r.int(5, 14) * 10, stores: r.int(6, 14) };
      v.start = { node: k === out - 1 && r.chance(0.5) ? '' : r.pick(rearNodes[f]), to: d.key, cargo };
    }
  }
  const V = (name: string, kind: VehicleDef['kind'], faction: Faction, home: string) => vehicles.push({ name, kind, faction, home });
  V('Ambulance 1', 'ambulance', 1, 'hosp1'); V('Ambulance 2', 'ambulance', 1, 'hosp1'); V('Ambulance 3', 'ambulance', 1, 'hosp1r');
  V('Ambulance 21', 'ambulance', 0, 'hosp0'); V('Ambulance 22', 'ambulance', 0, 'hosp0'); V('Ambulance 23', 'ambulance', 0, 'hosp0r');
  V('Troop Carrier K1', 'carrier', 1, 'rh1'); V('Troop Carrier H1', 'carrier', 0, 'rh0');
  V('Recovery Truck K', 'recovery', 1, 'rh1'); V('Recovery Truck H', 'recovery', 0, 'rh0');
  V('Engineer Section K', 'engineer', 1, 'mp1'); V('Engineer Section H', 'engineer', 0, 'rh0');

  const labels = [
    { name: 'VELDMOOR', x: (B - 50) * TILE, y: (SY - 40) * TILE, size: 3 }, { name: 'Eastgate', x: (B + 30) * TILE, y: (SY + 16) * TILE, size: 2 },
    { name: 'Dunmere', x: 54 * TILE, y: (RY - 6) * TILE, size: 2 }, { name: 'Karsk', x: 334 * TILE, y: (RY - 6) * TILE, size: 2 },
    { name: 'Harrow Farm', x: (hx + 8) * TILE, y: (SB - 20) * TILE, size: 1 }, { name: 'Low Sallow', x: (rxS + 22) * TILE, y: (SB + 12) * TILE, size: 1 },
    { name: 'Thistle Farm', x: (rxW - 26) * TILE, y: (WY - 9) * TILE, size: 1 }, { name: 'Weir Mill', x: (rxW + 16) * TILE, y: (WY - 11) * TILE, size: 1 },
    { name: 'R i v e r   S a l l o w', x: (rx(150) + 8) * TILE, y: 152 * TILE, size: 0 }, { name: "Hangman's Wood", x: (B - 62) * TILE, y: (SY + 54) * TILE, size: 0 },
  ];
  return {
    seed, name: 'the Veldmoor crossings', W, H, terrain, variant, buildings, props, landmarks: lm, nodes, edges, rails,
    crossingDefs, labels, setup: { sites, squads, vehicles }, start: { x: (B - 30) * TILE, y: (SY - 12) * TILE, zoom: 1.6 }, riverX: rx,
  };
}

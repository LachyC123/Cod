import { T, TILE, type GameMap } from './types';

/** movement cost per terrain for men on foot (0 = impassable) */
const COST: number[] = [];
COST[T.GRASS] = 1; COST[T.MEADOW] = 1.05; COST[T.FIELD] = 1.3; COST[T.CROP] = 1.25; COST[T.FOREST] = 1.6; COST[T.WATER] = 0; COST[T.MARSH] = 2.6;
COST[T.ROAD] = 0.9; COST[T.STREET] = 0.9; COST[T.PATH] = 0.9; COST[T.RAIL] = 1.1; COST[T.BRIDGE] = 0.9; COST[T.WOODBRIDGE] = 0.9; COST[T.FOOTBRIDGE] = 1;
COST[T.RAILBRIDGE] = 0; COST[T.BUILDING] = 0; COST[T.RUIN] = 0; COST[T.WALL] = 0; COST[T.HEDGE] = 5; COST[T.ORCHARD] = 1.15; COST[T.YARD] = 1;
COST[T.PLATFORM] = 1; COST[T.RUBBLE] = 1.5; COST[T.CRATES] = 0; COST[T.SANDBAG] = 0;
/** how much each tile dims a sight line passing through it (>=1 blocks outright) */
const OPAC: number[] = [];
for (let i = 0; i < 32; i++) OPAC[i] = 0;
OPAC[T.BUILDING] = 1; OPAC[T.RUIN] = 1; OPAC[T.FOREST] = 0.3; OPAC[T.ORCHARD] = 0.12; OPAC[T.HEDGE] = 0.45; OPAC[T.CROP] = 0.05;
/** cover a man gets just by standing in a tile */
const INCOVER: number[] = [];
for (let i = 0; i < 32; i++) INCOVER[i] = 0;
INCOVER[T.FOREST] = 0.35; INCOVER[T.ORCHARD] = 0.2; INCOVER[T.RUBBLE] = 0.4; INCOVER[T.CROP] = 0.12; INCOVER[T.MARSH] = 0.1;
/** cover from an adjacent obstacle lying between the man and the shooter */
const HARD: number[] = [];
for (let i = 0; i < 32; i++) HARD[i] = 0;
HARD[T.WALL] = 0.62; HARD[T.SANDBAG] = 0.68; HARD[T.CRATES] = 0.5; HARD[T.BUILDING] = 0.5; HARD[T.RUIN] = 0.6; HARD[T.HEDGE] = 0.3;

const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];

export class Nav {
  W: number; H: number; cost: Float32Array; terrain: Uint8Array;
  /** bit d set = hard cover lies in direction d (8-neighbourhood) */
  coverMask: Uint8Array;
  private g: Float32Array; private from: Int32Array; private stamp: Uint32Array; private closed: Uint32Array; private sid = 0;
  private heap: number[] = []; private f: Float32Array;

  constructor(map: GameMap) {
    this.W = map.W; this.H = map.H; this.terrain = map.terrain;
    const n = this.W * this.H;
    this.cost = new Float32Array(n); this.coverMask = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.cost[i] = COST[map.terrain[i]] ?? 1;
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      const i = y * this.W + x; if (!this.cost[i]) continue; let m = 0;
      for (let d = 0; d < 8; d++) { const nx = x + DX[d], ny = y + DY[d]; if (nx < 0 || ny < 0 || nx >= this.W || ny >= this.H) continue; if (HARD[map.terrain[ny * this.W + nx]] > 0) m |= 1 << d; }
      this.coverMask[i] = m;
    }
    this.g = new Float32Array(n); this.f = new Float32Array(n); this.from = new Int32Array(n); this.stamp = new Uint32Array(n); this.closed = new Uint32Array(n);
  }
  idx(tx: number, ty: number) { return ty * this.W + tx; }
  tileOf(x: number, y: number) { const tx = Math.max(0, Math.min(this.W - 1, Math.floor(x / TILE))), ty = Math.max(0, Math.min(this.H - 1, Math.floor(y / TILE))); return ty * this.W + tx; }
  cx(i: number) { return (i % this.W) * TILE + TILE / 2; }
  cy(i: number) { return Math.floor(i / this.W) * TILE + TILE / 2; }
  passable(i: number) { return this.cost[i] > 0; }

  nearestPassable(i: number, maxR = 8): number {
    if (this.cost[i] > 0) return i; const x0 = i % this.W, y0 = Math.floor(i / this.W);
    for (let r = 1; r <= maxR; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; const x = x0 + dx, y = y0 + dy;
      if (x < 0 || y < 0 || x >= this.W || y >= this.H) continue; if (this.cost[y * this.W + x] > 0) return y * this.W + x;
    }
    return i;
  }

  /** A* over the tile grid. Returns tile indices from start (exclusive) to goal (inclusive), or null. */
  findPath(start: number, goal: number, maxExp = 60000): number[] | null {
    if (start === goal) return [];
    if (!this.cost[goal]) goal = this.nearestPassable(goal);
    const W = this.W, H = this.H, cost = this.cost, g = this.g, f = this.f, from = this.from, stamp = this.stamp, closed = this.closed;
    const sid = ++this.sid; const heap = this.heap; heap.length = 0;
    const gx = goal % W, gy = Math.floor(goal / W);
    const hfn = (i: number) => { const dx = Math.abs((i % W) - gx), dy = Math.abs(Math.floor(i / W) - gy); return (Math.max(dx, dy) + 0.414 * Math.min(dx, dy)) * 0.9; };
    const push = (i: number) => { heap.push(i); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (f[heap[p]] <= f[heap[c]]) break; const t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p; } };
    const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let p = 0; for (;;) { let l = p * 2 + 1, r = l + 1, m = p; if (l < heap.length && f[heap[l]] < f[heap[m]]) m = l; if (r < heap.length && f[heap[r]] < f[heap[m]]) m = r; if (m === p) break; const t = heap[p]; heap[p] = heap[m]; heap[m] = t; p = m; } } return top; };
    g[start] = 0; f[start] = hfn(start); stamp[start] = sid; from[start] = -1; push(start);
    let exp = 0;
    while (heap.length) {
      const c = pop(); if (closed[c] === sid) continue; closed[c] = sid;
      if (c === goal) { const out: number[] = []; let k = c; while (k !== start) { out.push(k); k = from[k]; } out.reverse(); return out; }
      if (++exp > maxExp) return null;
      const x = c % W, y = (c - x) / W;
      for (let d = 0; d < 8; d++) {
        const nx = x + DX[d], ny = y + DY[d]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx; const cc = cost[ni]; if (!cc || closed[ni] === sid) continue;
        if (d & 1) { if (!cost[y * W + nx] || !cost[ny * W + x]) continue; }
        const ng = g[c] + cc * (d & 1 ? 1.414 : 1);
        if (stamp[ni] !== sid || ng < g[ni]) { g[ni] = ng; f[ni] = ng + hfn(ni); from[ni] = c; stamp[ni] = sid; push(ni); }
      }
    }
    return null;
  }

  /** Line of sight between two world points. Buildings block; woods and hedges dim. */
  los(x0: number, y0: number, x1: number, y1: number): boolean {
    const W = this.W; let tx = Math.floor(x0 / TILE), ty = Math.floor(y0 / TILE); const ex = Math.floor(x1 / TILE), ey = Math.floor(y1 / TILE);
    const dx = Math.abs(ex - tx), dy = Math.abs(ey - ty), sx = tx < ex ? 1 : -1, sy = ty < ey ? 1 : -1; let err = dx - dy; let op = 0; let first = true;
    for (;;) {
      if (tx === ex && ty === ey) return true;
      if (!first) { op += OPAC[this.terrain[ty * W + tx]]; if (op >= 1) return false; }
      first = false;
      const e2 = 2 * err; if (e2 > -dy) { err -= dy; tx += sx; } if (e2 < dx) { err += dx; ty += sy; }
      if (tx < 0 || ty < 0 || tx >= W || ty >= this.H) return false;
    }
  }

  /** Cover (0..~0.75) enjoyed by a man at (x,y) against fire coming from (fx,fy). */
  coverAt(x: number, y: number, fx: number, fy: number): number {
    const i = this.tileOf(x, y); let c = INCOVER[this.terrain[i]];
    const m = this.coverMask[i]; if (m) {
      const d = Math.round(Math.atan2(fy - y, fx - x) / (Math.PI / 4)) & 7; const tx = i % this.W, ty = Math.floor(i / this.W);
      for (const [dd, w] of [[d, 1], [(d + 1) & 7, 0.6], [(d + 7) & 7, 0.6]] as const) if (m & (1 << dd)) { const h = HARD[this.terrain[(ty + DY[dd]) * this.W + tx + DX[dd]]] * w; if (h > c) c = h; }
    }
    return c;
  }
  /** Best cover a tile offers against a threat direction (radians), used when choosing positions. */
  coverToward(i: number, ang: number): number {
    const x = this.cx(i), y = this.cy(i); return this.coverAt(x, y, x + Math.cos(ang) * 100, y + Math.sin(ang) * 100);
  }
}

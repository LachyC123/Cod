import { hash2, vnoise } from '../sim/rng';
import { T, TILE, type Building, type GameMap } from '../sim/types';

/** Paints the whole region once, one canvas pixel per world pixel, in a restrained countryside palette. */
const rgb = (hex: number) => 0xff000000 | ((hex & 0xff) << 16) | (hex & 0xff00) | ((hex >> 16) & 0xff);
const P = {
  grass: [0x6f8f4e, 0x688849, 0x789654, 0x607f45], meadow: [0x87a05c, 0x7f9957, 0x91a964], field: [0x8b7452, 0x7d6746, 0x957d59],
  crop: [0xc4ab5c, 0xb59c4f, 0xd0b868], forest: [0x4d6a3b, 0x456035, 0x557341], water: [0x4f7f8e, 0x477685, 0x5f93a0, 0x3f6b78],
  marsh: [0x6a8356, 0x5c7850, 0x55808a], road: [0xcab790, 0xbfac86, 0xb09d79, 0xd3c19b], street: [0xa79d8e, 0x978d7f, 0xb2a899, 0x8c8376],
  ballast: [0x857f73, 0x79736a, 0x8e887c], sleeper: 0x5b4838, rail: 0x35363b, railHi: 0x9aa0a6,
  stone: [0xaaa497, 0x9c9689, 0xb6b0a3, 0x857f73], wood: [0x8c6c4a, 0x7b5d3f, 0x9a7852], yard: [0xb3a583, 0xa99b7a, 0xbcae8c],
  platform: [0xb7af9f, 0xaaa293, 0xc4bcac], rubble: [0x8f8676, 0x7f7668, 0x9b5d44, 0xa39a89], wallTop: 0xa9a296, wallHi: 0xbdb6aa, wallSide: 0x6c675d,
  ruin: [0x5e574f, 0x6d665c, 0x4d4741], hedge: [0x3f6034, 0x375630, 0x4a6d3c], sand: [0xbba979, 0xa89768, 0xcbb98a], crate: [0x9a7444, 0x7d5c33, 0xb48a55],
};
const shade = (hex: number, k: number) => { const r = Math.min(255, ((hex >> 16) & 255) * k) | 0, g = Math.min(255, ((hex >> 8) & 255) * k) | 0, b = Math.min(255, (hex & 255) * k) | 0; return (r << 16) | (g << 8) | b; };
const css = (hex: number, a = 1) => `rgba(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255},${a})`;

const ROOFS: Record<string, number[]> = {
  house: [0x5f6672, 0xa85e42, 0x8a5a44, 0x6a7078, 0x9c5a40, 0x747a82, 0xb06a4a, 0x59606b], cottage: [0x8a6f4a, 0x97794f, 0xa85e42, 0x7d6544], shop: [0x5f6672, 0x6f5f58, 0xa85e42],
  station: [0x545c68], hall: [0x5f8a78], church: [0x767a80], school: [0x9a5440], hospital: [0x8e9aa0], priory: [0x7c7f84], depot: [0x66705f], barn: [0x7a3f35], farmhouse: [0xa0613f],
  inn: [0x8f5a3c], mill: [0x6b6f74], office: [0x6a6258], customs: [0x64707c], tannery: [0x6f5a48], garage: [0x626a5c], shelter: [0x4d6a5c], tent: [0x7d7d55, 0x86805a],
};

export function paintTerrain(map: GameMap): HTMLCanvasElement {
  const W = map.W * TILE, H = map.H * TILE; const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d')!; const img = ctx.createImageData(W, H); const px = new Uint32Array(img.data.buffer);
  const tt = map.terrain, vv = map.variant, MW = map.W, MH = map.H, sd = map.seed;
  const at = (tx: number, ty: number) => (tx < 0 || ty < 0 || tx >= MW || ty >= MH ? T.GRASS : tt[ty * MW + tx]);
  const roadish = (t: number) => t === T.ROAD || t === T.STREET || t === T.BRIDGE || t === T.WOODBRIDGE || t === T.YARD || t === T.PLATFORM || t === T.RAIL;
  const ground = (x: number, y: number, kind: number) => { // base countryside colour under linear features
    const n = hash2(x, y, sd), big = vnoise(x / 46, y / 46, sd + 3);
    if (kind === T.MEADOW) return n > 0.988 ? 0xe8e2b0 : n > 0.976 ? 0xd9c35a : P.meadow[n < 0.1 ? 1 : n > 0.9 ? 2 : 0];
    return P.grass[n < 0.07 ? 3 : n > 0.93 ? 2 : big > 0.55 ? 1 : 0];
  };
  for (let ty = 0; ty < MH; ty++) for (let tx = 0; tx < MW; tx++) {
    const t = tt[ty * MW + tx], v = vv[ty * MW + tx];
    const up = at(tx, ty - 1), dn = at(tx, ty + 1), lf = at(tx - 1, ty), rt = at(tx + 1, ty);
    for (let ly = 0; ly < TILE; ly++) for (let lx = 0; lx < TILE; lx++) {
      const x = tx * TILE + lx, y = ty * TILE + ly; const n = hash2(x, y, sd); let c = 0;
      switch (t) {
        case T.GRASS: case T.MEADOW: c = ground(x, y, t); break;
        case T.FIELD: { const f = v & 1 ? (x + (y >> 4)) % 3 === 0 : (y + (x >> 4)) % 3 === 0; c = f ? P.field[1] : n > 0.9 ? P.field[2] : P.field[0]; break; }
        case T.CROP: { const f = v & 1 ? x % 2 === 0 : y % 2 === 0; c = f ? P.crop[1] : n > 0.86 ? P.crop[2] : P.crop[0]; break; }
        case T.FOREST: c = P.forest[n < 0.2 ? 1 : n > 0.85 ? 2 : 0]; break;
        case T.ORCHARD: c = ground(x, y, T.MEADOW); break;
        case T.WATER: {
          const edge = (ly === 0 && up !== T.WATER && up !== T.BRIDGE && up !== T.WOODBRIDGE && up !== T.RAILBRIDGE && up !== T.FOOTBRIDGE) || (lx === 0 && lf !== T.WATER && lf !== T.BRIDGE && lf !== T.WOODBRIDGE && lf !== T.FOOTBRIDGE && lf !== T.RAILBRIDGE) || (lx === 7 && rt !== T.WATER && rt !== T.BRIDGE && rt !== T.WOODBRIDGE && rt !== T.FOOTBRIDGE && rt !== T.RAILBRIDGE);
          const rip = hash2(x >> 2, y, sd + 9) > 0.93; c = edge ? P.water[3] : rip ? P.water[2] : vnoise(x / 9, y / 22, sd) > 0.6 ? P.water[1] : P.water[0]; if ((up === T.BRIDGE || up === T.WOODBRIDGE) && ly < 5) c = shade(c, ly < 3 ? 0.62 : 0.8); break;
        }
        case T.MARSH: c = n > 0.8 ? P.marsh[2] : n < 0.25 ? P.marsh[1] : P.marsh[0]; break;
        case T.ROAD: { const edge = (ly === 0 && !roadish(up)) || (ly === 7 && !roadish(dn)) || (lx === 0 && !roadish(lf)) || (lx === 7 && !roadish(rt)); c = edge ? P.road[2] : n > 0.94 ? P.road[3] : n < 0.08 ? P.road[1] : P.road[0]; break; }
        case T.STREET: { const g = (x + ((y >> 2) & 1) * 2) % 4 === 0 || y % 4 === 0; const edge = (ly === 0 && !roadish(up)) || (lx === 0 && !roadish(lf)); c = edge ? P.street[3] : g ? P.street[1] : n > 0.9 ? P.street[2] : v === 2 ? P.street[2] : P.street[0]; break; }
        case T.PATH: c = lx >= 2 && lx <= 5 && ly >= 0 ? (n > 0.8 ? P.road[1] : P.road[2]) : ground(x, y, T.GRASS); if (up !== T.PATH && dn !== T.PATH && (ly < 2 || ly > 5)) c = ground(x, y, T.GRASS); if ((lf === T.PATH || rt === T.PATH || lf === T.FOOTBRIDGE || rt === T.FOOTBRIDGE) && ly >= 2 && ly <= 5) c = n > 0.8 ? P.road[1] : P.road[2]; break;
        case T.RAIL: {
          c = P.ballast[n < 0.2 ? 1 : n > 0.85 ? 2 : 0];
          if (v === 9) c = lx % 4 === 0 ? P.wood[1] : P.wood[0];
          else if (x % 4 === 1) c = P.sleeper;
          const lower = up === T.RAIL || up === T.RAILBRIDGE; const r1 = v === 1 ? 2 : lower ? 3 : 4, r2 = v === 1 ? 5 : -1;
          if (ly === r1 || ly === r2) c = x % 5 === 0 ? P.railHi : P.rail; break;
        }
        case T.RAILBRIDGE: { c = (lx + ly) % 4 === 0 || (lx - ly + 8) % 4 === 0 ? 0x3d3f44 : P.water[1]; const lower = up === T.RAILBRIDGE || up === T.RAIL; if (ly === (lower ? 3 : 4)) c = P.rail; if ((ly === 0 && !lower) || (ly === 7 && lower)) c = 0x2c2d31; break; }
        case T.BRIDGE: { const pu = up === T.WATER, pd = dn === T.WATER, pl = lf === T.WATER, pr = rt === T.WATER; const par = (ly <= 2 && pu) || (ly >= 5 && pd) || (lx <= 2 && pl) || (lx >= 5 && pr); const rim = (ly === 0 && pu) || (ly === 7 && pd) || (lx === 0 && pl) || (lx === 7 && pr) || (ly === 2 && pu) || (ly === 5 && pd) || (lx === 2 && pl) || (lx === 5 && pr); const cap = par && ((pu || pd) ? x % 16 < 3 : y % 16 < 3); const g = (x + ((y >> 2) & 1) * 3) % 6 === 0 || y % 4 === 0; c = par ? (rim ? 0x5d584f : cap ? 0xd2ccbd : 0xbdb7a8) : g ? 0x7d786d : n > 0.85 ? 0x959084 : 0x8b867a; break; }
        case T.WOODBRIDGE: { const par = (ly === 0 && up === T.WATER) || (ly === 7 && dn === T.WATER); c = par ? 0x5c4630 : x % 3 === 0 ? P.wood[1] : n > 0.9 ? P.wood[2] : P.wood[0]; break; }
        case T.FOOTBRIDGE: c = ly >= 2 && ly <= 5 ? (x % 2 === 0 ? P.wood[1] : P.wood[0]) : ly === 1 || ly === 6 ? 0x5c4630 : P.water[0]; break;
        case T.YARD: case T.CRATES: c = P.yard[n < 0.15 ? 1 : n > 0.9 ? 2 : 0]; break;
        case T.PLATFORM: c = ly === 0 ? P.platform[2] : ly === 7 ? P.platform[1] : (x % 8 === 0 ? P.platform[1] : P.platform[0]); break;
        case T.RUBBLE: c = P.rubble[n < 0.25 ? 1 : n > 0.9 ? 2 : n > 0.7 ? 3 : 0]; break;
        case T.RUIN: c = (lx === 0 || ly === 0) ? P.ruin[1] : ly >= 6 ? P.ruin[2] : n > 0.85 ? P.ruin[1] : P.ruin[0]; break;
        case T.BUILDING: c = 0x4a4640; break;
        case T.WALL: case T.SANDBAG: case T.HEDGE: {
          const same = (o: number) => o === t || o === T.BUILDING || o === T.RUIN || (t !== T.HEDGE && (o === T.WALL || o === T.SANDBAG));
          const h = same(lf) || same(rt), ve = same(up) || same(dn); const inH = ly >= 2 && ly <= 5 && (h || !ve) && (same(lf) || lx >= 2) && (same(rt) || lx <= 5);
          const inV = lx >= 2 && lx <= 5 && ve && (same(up) || ly >= 2) && (same(dn) || ly <= 5);
          const under = up === T.STREET || dn === T.STREET || lf === T.STREET || rt === T.STREET ? P.street[0] : up === T.YARD || dn === T.YARD || lf === T.YARD || rt === T.YARD ? P.yard[0] : ground(x, y, T.GRASS);
          if (!(inH || inV)) { c = (ly === 6 && inHrow(lx, h, ve, same(lf), same(rt))) ? shade(under, 0.78) : under; break; }
          if (t === T.HEDGE) c = P.hedge[n < 0.3 ? 1 : n > 0.8 ? 2 : 0];
          else if (t === T.SANDBAG) c = (x + (ly >> 1)) % 3 === 0 ? P.sand[1] : ly === 2 || lx === 2 ? P.sand[2] : P.sand[0];
          else c = (inH && ly === 5) || (inV && !inH && lx === 5) ? P.wallSide : (inH && ly === 2) || (inV && lx === 2) ? P.wallHi : n > 0.85 ? P.wallHi : P.wallTop;
          if (v === 5) c = n > 0.6 ? 0x8fa8ad : P.stone[2];
          break;
        }
        default: c = P.grass[0];
      }
      px[y * W + x] = rgb(c);
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  const R = (x: number, y: number, w: number, h: number, c: number, a = 1) => { ctx.fillStyle = css(c, a); ctx.fillRect(Math.round(x), Math.round(y), w, h); };
  const blob = (cx: number, cy: number, r: number, c: number, a = 1) => { ctx.fillStyle = css(c, a); for (let dy = -r; dy <= r; dy++) { const hw = Math.round(Math.sqrt(r * r - dy * dy)); ctx.fillRect(Math.round(cx - hw), Math.round(cy + dy), hw * 2 + 1, 1); } };
  const tree = (cx: number, cy: number, r: number, k: number) => { blob(cx + 2, cy + 3, r, 0x1d2a1a, 0.35); blob(cx, cy, r, k > 0.5 ? 0x3e5c33 : 0x44663a); blob(cx - 1, cy - 1, r - 2, k > 0.5 ? 0x4c7040 : 0x547a45); R(cx - 2, cy - 2, 2, 1, 0x6a9052); };
  // crates
  for (let ty = 0; ty < MH; ty++) for (let tx = 0; tx < MW; tx++) if (tt[ty * MW + tx] === T.CRATES && vv[ty * MW + tx] < 8) {
    const x = tx * TILE, y = ty * TILE, v = vv[ty * MW + tx];
    R(x + 1, y + 2, 6, 6, 0x2a2118, 0.3); R(x, y + 1, 4, 4, P.crate[0]); R(x, y + 1, 4, 1, P.crate[2]); R(x + 4, y + 2, 4, 5, P.crate[1]); R(x + 4, y + 2, 4, 1, P.crate[0]); if (v & 1) { R(x + 1, y + 5, 3, 3, 0x6f7a5a); R(x + 1, y + 5, 3, 1, 0x86926e); }
  }
  // props beneath buildings
  for (const p of map.props) if (p.kind === 'crater') { blob(p.x, p.y, 3, 0x4c4336, 0.55); blob(p.x, p.y, 1, 0x2e2921, 0.6); }
  // buildings: ground shadow, then roof
  for (const b of map.buildings) if (b.kind !== 'ruin') R(b.x * TILE + 3, b.y * TILE + 4, b.w * TILE, b.h * TILE, 0x1a1712, 0.32);
  for (const b of map.buildings) if (b.kind !== 'ruin') roof(ctx, b);
  // orchard and forest canopies, single trees
  for (let ty = 0; ty < MH; ty++) for (let tx = 0; tx < MW; tx++) {
    const t = tt[ty * MW + tx];
    if (t === T.ORCHARD && tx % 2 === 0 && ty % 2 === 0) { const cx = tx * TILE + 4, cy = ty * TILE + 4; blob(cx + 1, cy + 2, 4, 0x1d2a1a, 0.3); blob(cx, cy, 4, 0x4d7a3a); blob(cx - 1, cy - 1, 2, 0x5f8d47); if (hash2(tx, ty, sd) > 0.4) R(cx + 1, cy, 1, 1, 0xb5483a); if (hash2(tx, ty, sd + 1) > 0.5) R(cx - 2, cy + 1, 1, 1, 0xc9953a); }
    if (t === T.FOREST) { const k = hash2(tx, ty, sd + 2); if (k < 0.62) tree(tx * TILE + 2 + Math.floor(hash2(tx, ty, sd + 3) * 5), ty * TILE + 2 + Math.floor(hash2(tx, ty, sd + 4) * 5), 4 + Math.floor(k * 5), hash2(tx, ty, sd + 5)); }
  }
  for (const p of map.props) prop(ctx, p.kind, p.x, p.y, R, blob, tree);
  return cv;
}
function inHrow(lx: number, h: boolean, ve: boolean, l: boolean, r: boolean) { return (h || !ve) && (l || lx >= 2) && (r || lx <= 5); }

function roof(ctx: CanvasRenderingContext2D, b: Building) {
  const x = b.x * TILE, y = b.y * TILE, w = b.w * TILE, h = b.h * TILE; const pal = ROOFS[b.kind] ?? ROOFS.house; const base = pal[b.v % pal.length];
  const R = (xx: number, yy: number, ww: number, hh: number, c: number, a = 1) => { ctx.fillStyle = css(c, a); ctx.fillRect(xx, yy, ww, hh); };
  R(x, y, w, h, shade(base, 0.55)); // eaves outline
  const horiz = w >= h;
  if (b.kind === 'tent') { R(x + 1, y + 1, w - 2, h - 2, base); R(x + 1, y + 1, w - 2, (h - 2) >> 1, shade(base, 1.15)); R(x + 2, y + (h >> 1) - 1, w - 4, 1, shade(base, 0.7)); return; }
  if (horiz) { R(x + 1, y + 1, w - 2, (h >> 1) - 1, shade(base, 1.12)); R(x + 1, y + (h >> 1), w - 2, (h >> 1) - 1, shade(base, 0.88)); R(x + 1, y + (h >> 1) - 1, w - 2, 1, shade(base, 1.35)); for (let i = x + 4; i < x + w - 2; i += 4) { R(i, y + 1, 1, (h >> 1) - 2, shade(base, 1.02)); R(i, y + (h >> 1), 1, (h >> 1) - 1, shade(base, 0.8)); } }
  else { R(x + 1, y + 1, (w >> 1) - 1, h - 2, shade(base, 1.12)); R(x + (w >> 1), y + 1, (w >> 1) - 1, h - 2, shade(base, 0.88)); R(x + (w >> 1) - 1, y + 1, 1, h - 2, shade(base, 1.35)); for (let i = y + 4; i < y + h - 2; i += 4) { R(x + 1, i, (w >> 1) - 2, 1, shade(base, 1.02)); R(x + (w >> 1), i, (w >> 1) - 1, 1, shade(base, 0.8)); } }
  const chim = (cx: number, cy: number) => { R(cx, cy, 3, 3, 0x6b4a3c); R(cx + 1, cy + 1, 1, 1, 0x2a2420); R(cx + 3, cy + 1, 1, 3, 0x1a1712, 0.3); };
  switch (b.kind) {
    case 'house': case 'cottage': case 'shop': case 'farmhouse': case 'inn': case 'office': case 'customs': chim(x + (horiz ? 4 + (b.v % 3) * 4 : (w >> 1) - 1), y + (horiz ? (h >> 1) - 2 : 4 + (b.v % 3) * 3)); if (b.kind === 'inn') chim(x + w - 8, y + (h >> 1) - 2); break;
    case 'station': R(x + 2, y + h - 6, w - 4, 4, 0x9fb4b8); for (let i = x + 4; i < x + w - 2; i += 6) R(i, y + h - 6, 1, 4, 0x4a525c); R(x + (w >> 1) - 5, y + 3, 10, 10, shade(base, 0.7)); R(x + (w >> 1) - 4, y + 4, 8, 8, 0x6c7480); R(x + (w >> 1) - 2, y + 6, 4, 4, 0xe6dfc8); R(x + (w >> 1), y + 7, 1, 2, 0x2a2420); chim(x + 10, y + 8); chim(x + w - 14, y + 8); break;
    case 'church': R(x + 4, y + 2, w - 8, 14, shade(base, 0.7)); R(x + 6, y + 4, w - 12, 10, 0x8a8e94); R(x + (w >> 1) - 1, y + 6, 2, 6, 0xd8c890); R(x + (w >> 1) - 3, y + 8, 6, 2, 0xd8c890); break;
    case 'school': case 'hospital': case 'priory': chim(x + 6, y + (h >> 1) - 2); chim(x + w - 10, y + (h >> 1) - 2); if (b.kind === 'priory') { R(x + w - 14, y + 4, 10, 10, shade(base, 0.7)); R(x + w - 12, y + 6, 6, 6, 0x8f9298); } break;
    case 'hall': R(x + (w >> 1) - 6, y + (h >> 1) - 6, 12, 12, shade(base, 0.7)); R(x + (w >> 1) - 4, y + (h >> 1) - 4, 8, 8, 0x77a590); R(x + (w >> 1) - 1, y + (h >> 1) - 1, 2, 2, 0xd8c890); break;
    case 'depot': case 'garage': case 'tannery': for (let i = x + 2; i < x + w - 2; i += 2) R(i, y + 1, 1, h - 2, shade(base, 0.9), 0.6); R(x + 4, y + h - 2, 8, 1, 0x2a2420); break;
    case 'barn': R(x + (w >> 1) - 3, y + h - 3, 6, 2, 0x4a2a24); break;
    case 'mill': R(x + 2, y + 2, 6, 6, shade(base, 0.7)); break;
    case 'shelter': R(x + 1, y + 1, w - 2, 2, 0x86a898); break;
  }
}

function prop(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, R: (x: number, y: number, w: number, h: number, c: number, a?: number) => void, blob: (cx: number, cy: number, r: number, c: number, a?: number) => void, tree: (cx: number, cy: number, r: number, k: number) => void) {
  switch (kind) {
    case 'tree': tree(x, y, 5, (x * 7 + y) % 2); break;
    case 'haystack': blob(x + 1, y + 2, 4, 0x1d2a1a, 0.3); blob(x, y, 4, 0xc9aa55); blob(x - 1, y - 1, 2, 0xdcc170); break;
    case 'fountain': blob(x, y, 6, 0x8f897c); blob(x, y, 4, 0x5f93a0); blob(x, y, 1, 0xb6b0a3); break;
    case 'well': blob(x, y, 3, 0x857f73); blob(x, y, 1, 0x2e3a40); break;
    case 'lamp': R(x, y + 1, 1, 3, 0x1a1712, 0.3); R(x - 1, y - 1, 2, 2, 0x2e2f33); R(x - 1, y - 2, 2, 1, 0xe8d58a); break;
    case 'watertower': blob(x + 2, y + 3, 6, 0x1a1712, 0.3); blob(x, y, 6, 0x5d4a3a); blob(x, y, 4, 0x77604a); R(x - 5, y, 11, 1, 0x3a2f25); break;
    case 'crane': R(x - 2, y - 2, 5, 5, 0x4a4f48); R(x, y - 1, 18, 2, 0x3a3d38); R(x + 16, y - 1, 2, 5, 0x2a2c29); break;
    case 'wagon': R(x - 15, y - 3, 31, 9, 0x1a1712, 0.3); R(x - 16, y - 5, 32, 9, 0x5d3f30); R(x - 15, y - 4, 30, 3, 0x7a5440); R(x - 16, y - 1, 32, 1, 0x3e2a20); R(x - 2, y - 5, 4, 9, 0x4a3226); break;
    case 'tramcar': R(x - 6, y - 18, 15, 40, 0x1a1712, 0.3); R(x - 8, y - 20, 15, 40, 0x7a2f2a); R(x - 7, y - 19, 13, 38, 0xc8b88a); R(x - 5, y - 17, 9, 34, 0xa63c34); for (let i = -14; i < 16; i += 6) R(x - 7, y + i, 13, 1, 0x5a2420); R(x - 1, y - 12, 1, 24, 0x2a2420); break;
    case 'tramsign': R(x, y - 1, 1, 4, 0x2e2f33); R(x - 2, y - 4, 5, 3, 0xd8c890); R(x - 1, y - 3, 3, 1, 0xa63c34); break;
    case 'flag0': R(x, y - 6, 1, 9, 0x3a3a3e); R(x + 1, y - 6, 6, 4, 0x3f5f8a); R(x + 1, y - 5, 6, 1, 0xe0e4e8); break;
    case 'flag1': R(x, y - 6, 1, 9, 0x3a3a3e); R(x + 1, y - 6, 6, 4, 0xa8562e); R(x + 3, y - 6, 2, 4, 0x2a2420); break;
    case 'redcross': R(x - 6, y - 6, 12, 12, 0xeeeae0); R(x - 1, y - 5, 2, 10, 0xb83a32); R(x - 5, y - 1, 10, 2, 0xb83a32); break;
    case 'grave': R(x, y, 1, 3, 0x8f897c); R(x - 1, y + 1, 3, 1, 0x8f897c); break;
    case 'bench': R(x - 3, y, 7, 2, 0x6b4f38); break;
    case 'stall': R(x - 6, y - 3, 13, 7, 0x1a1712, 0.25); for (let i = 0; i < 12; i += 2) R(x - 6 + i, y - 4, 2, 6, i % 4 === 0 ? 0xb8483a : 0xe6dfc8); break;
    case 'vat': blob(x, y, 4, 0x4a3a2c); blob(x, y, 2, 0x6a4a3a); break;
    case 'wheel': R(x - 1, y - 8, 3, 16, 0x4a3a2c); for (let i = -7; i < 8; i += 3) R(x - 2, y + i, 5, 1, 0x6b4f38); break;
    case 'haycart': R(x - 5, y - 2, 11, 6, 0x6b4f38); blob(x, y, 3, 0xc9aa55); R(x - 6, y + 3, 2, 2, 0x2a2420); R(x + 5, y + 3, 2, 2, 0x2a2420); break;
    case 'fueldrum': blob(x, y, 2, 0x4e5a48); R(x - 1, y - 1, 1, 1, 0x7c8a72); break;
    case 'clock': R(x - 1, y - 1, 3, 3, 0xe6dfc8); R(x, y, 1, 1, 0x2a2420); break;
    case 'bellpost': R(x, y - 3, 1, 6, 0x2e2f33); R(x - 1, y - 5, 3, 2, 0xc9a24a); break;
  }
}

export { css as cssColor, shade };

import { Texture } from 'pixi.js';

/** Procedural pixel sprites, drawn once to small canvases and cached. */
const css = (hex: number, a = 1) => `rgba(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255},${a})`;
export const UNIFORM = [0x55708f, 0xa86a3c], UNIFORM_D = [0x3f546c, 0x7d4c2a], HELMET = [0x8a979e, 0x5a4630], HELMET_D = [0x6b777e, 0x44341f];
export const FACTION_COLOR = [0x4d78b0, 0xc0632f];
const SKIN = 0xd8a880, BOOT = 0x2a2420, WOOD = 0x3b2f25, METAL = 0x9aa0a6, WHITE = 0xeeeae0, RED = 0xb83a32;
const TILT = [0x66735c, 0x8a7748], CAB = [0x4e5a48, 0x6f5e38];

export type Pose = 'stand' | 'run' | 'aim' | 'cover' | 'rest' | 'down' | 'dead' | 'hurt' | 'crew';

function mk(w: number, h: number, draw: (R: (x: number, y: number, w: number, h: number, c: number, a?: number) => void, ctx: CanvasRenderingContext2D) => void): Texture {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const ctx = cv.getContext('2d')!;
  draw((x, y, ww, hh, c, a = 1) => { ctx.fillStyle = css(c, a); ctx.fillRect(x, y, ww, hh); }, ctx);
  const t = Texture.from(cv); t.source.scaleMode = 'nearest'; return t;
}

export class Sprites {
  private cache = new Map<string, Texture>();
  private get(key: string, make: () => Texture): Texture { let t = this.cache.get(key); if (!t) { t = make(); this.cache.set(key, t); } return t; }

  soldier(f: number, role: string, pose: Pose, dir: number, frame: number): Texture {
    return this.get(`s${f}${role}${pose}${dir}${frame}`, () => mk(14, 14, (R) => {
      const a = (dir * Math.PI) / 4; const dx = Math.round(Math.cos(a)), dy = Math.round(Math.sin(a));
      const civ = role === 'orderly' || role === 'worker';
      const U = role === 'orderly' ? 0xe4dfd0 : role === 'worker' ? 0x6a6450 : UNIFORM[f], D = role === 'orderly' ? 0xc4bfb0 : role === 'worker' ? 0x4f4a3a : UNIFORM_D[f];
      const armed = role === 'rifle' || role === 'nco' || role === 'lmg';
      const head = (hx: number, hy: number) => {
        if (civ) { R(hx, hy, 3, 3, role === 'orderly' ? 0xf4f0e6 : 0x4a4336); R(hx, hy + 2, 3, 1, SKIN); return; }
        if (f === 0) { R(hx, hy, 4, 2, HELMET[0]); R(hx - 1, hy + 2, 6, 1, HELMET_D[0]); R(hx + 1, hy, 2, 1, 0xa8b4ba); if (dy >= 0) R(hx + 1, hy + 3, 2, 1, SKIN); }
        else { R(hx, hy, 3, 3, HELMET[1]); R(hx, hy, 3, 1, 0x70583c); R(hx + 1 + dx, hy + 1 + (dy > 0 ? 2 : dy < 0 ? -1 : 1), 1, 1, HELMET_D[1]); if (dy >= 0) R(hx, hy + 3, 3, 1, SKIN); }
      };
      if (pose === 'down' || pose === 'dead') {
        if (pose === 'dead') { R(7, 4, 1, 7, WOOD); R(5, 3, 4, 2, HELMET[f]); R(4, 5, 6, 1, HELMET_D[f]); R(5, 11, 5, 1, 0x4c4336, 0.5); return; }
        R(3, 9, 8, 1, 0x1a1712, 0.25); R(3, 7, 7, 2, U); R(3, 8, 7, 1, D); R(1, 7, 2, 2, BOOT); R(10, 7, 2, 2, SKIN); R(6, 7, 2, 1, WHITE); return;
      }
      if (pose === 'cover') {
        for (let i = -2; i <= 1; i++) { const x = 7 - dx * i, y = 8 - dy * i; R(x - (dy !== 0 ? 1 : 0), y - (dx !== 0 && dy === 0 ? 1 : 0), dy !== 0 ? 3 : 1, dx !== 0 && dy === 0 ? 3 : 1, i < 0 ? U : D); if (dx !== 0 && dy !== 0) R(x, y, 2, 2, i < 0 ? U : D); }
        const hx = 7 + dx * 3, hy = 8 + dy * 3; R(hx - 1, hy - 1, 3, 3, HELMET[f]); R(hx - 1, hy + 1, 3, 1, HELMET_D[f]);
        if (armed) { R(7 + dx * 5, 8 + dy * 5, 1, 1, WOOD); R(7 + dx * 6, 8 + dy * 6, 1, 1, METAL); }
        R(7 + dx * 2, 8 + dy * 2, 1, 1, BOOT, 0); return;
      }
      if (pose === 'rest') {
        R(4, 12, 7, 1, 0x1a1712, 0.25); R(5, 7, 4, 4, U); R(5, 10, 4, 1, D); R(5, 11, 5, 1, D); R(10, 11, 1, 1, BOOT); head(5, 3);
        if (armed) R(11, 5, 1, 6, WOOD); return;
      }
      const bob = pose === 'run' && frame === 1 ? -1 : 0;
      R(4, 12, 7, 1, 0x1a1712, 0.28); R(5, 13, 5, 1, 0x1a1712, 0.16);
      if (pose === 'run') { if (frame === 0) { R(5, 10, 1, 2, BOOT); R(8, 10, 1, 1, BOOT); } else { R(6, 10, 1, 1, BOOT); R(8, 10, 1, 2, BOOT); } }
      else if (pose === 'crew') { R(5, 10, 2, 1, BOOT); R(8, 10, 1, 1, BOOT); }
      else { R(5, 10, 1, 2, BOOT); R(8, 10, 1, 2, BOOT); }
      const ty = (pose === 'crew' ? 7 : 6) + bob;
      R(5, ty, 4, 4, U); R(5, ty + 3, 4, 1, D); R(4, ty + 1, 1, 2, U); R(9, ty + 1, 1, 2, U);
      if (f === 1 && !civ) R(5, ty + 4, 4, 1, D);
      if (dy < 0 && !civ) R(6, ty + 1, 2, 2, D);
      if (role === 'nco') R(9, ty + 1, 1, 1, 0xe2cf88);
      if (role === 'medic' || role === 'bearer') { R(4, ty + 1, 1, 1, WHITE); R(9, ty + 1, 1, 1, WHITE); if (role === 'medic') R(9, ty + 2, 2, 2, 0xd9d2c0), R(10, ty + 2, 1, 1, RED); }
      if (pose === 'hurt') R(4, ty + 1, 1, 2, WHITE);
      if (role === 'worker' && frame === 1) R(9, ty, 3, 3, 0x9a7444), R(9, ty, 3, 1, 0xb48a55);
      head(pose === 'crew' ? 5 : 5, ty - 4 + (f === 1 ? 1 : 0));
      if (armed && pose !== 'hurt') {
        const len = pose === 'aim' ? 5 : 3; const ox = 7 + (pose === 'aim' ? 0 : dy !== 0 ? 2 : 0), oy = ty + 2;
        for (let i = 1; i <= len + (role === 'lmg' ? 1 : 0); i++) { const x = Math.round(ox + dx * i), y = Math.round(oy + dy * i); R(x, y, 1, 1, i >= len ? METAL : WOOD); if (role === 'lmg' && i === len - 1) R(x + (dy !== 0 ? 1 : 0), y + (dy === 0 ? 1 : 0), 1, 1, 0x2a2420); }
      }
    }));
  }

  vehicle(kind: string, f: number, variant: string): Texture {
    return this.get(`v${kind}${f}${variant}`, () => mk(26, 14, (R) => {
      R(2, 3, 24, 11, 0x1a1712, 0.25);
      const wheels = () => { for (const wx of [3, 17]) { R(wx, 0, 4, 2, 0x25221e); R(wx, 11, 4, 2, 0x25221e); } };
      const cab = () => { R(16, 2, 5, 9, CAB[f]); R(16, 2, 5, 1, 0x3a4336); R(19, 3, 1, 7, 0xa9c4cc); R(21, 3, 3, 7, f === 0 ? 0x444e3f : 0x5c4e2e); R(23, 3, 1, 1, 0xe8d58a); R(23, 9, 1, 1, 0xe8d58a); R(17, 5, 2, 3, FACTION_COLOR[f]); };
      wheels();
      if (kind === 'lorry') {
        if (variant === 'empty') { R(1, 1, 15, 11, 0x5c4a34); R(2, 2, 13, 9, 0x8c6c4a); for (let i = 3; i < 15; i += 3) R(i, 2, 1, 9, 0x7b5d3f); }
        else { R(1, 1, 15, 11, TILT[f]); R(1, 1, 15, 1, 0x4a5444); R(1, 11, 15, 1, 0x3c4438); for (let i = 4; i < 15; i += 4) R(i, 2, 1, 9, f === 0 ? 0x566250 : 0x78673c); R(2, 5, 13, 1, f === 0 ? 0x7a8870 : 0xa08c58); }
        cab();
      } else if (kind === 'ambulance') {
        R(1, 1, 16, 11, 0xbdb7a6); R(2, 2, 14, 9, 0xe4dfd0); R(7, 3, 2, 7, RED); R(5, 5, 6, 3, RED); cab();
      } else if (kind === 'carrier') {
        R(1, 1, 20, 11, f === 0 ? 0x4f5d6a : 0x74603e); R(3, 3, 16, 7, f === 0 ? 0x6b7a88 : 0x927a50); for (let i = 3; i < 19; i += 3) { R(i, 1, 2, 1, 0xa9c4cc); R(i, 11, 2, 1, 0xa9c4cc); } R(21, 3, 3, 7, CAB[f]); R(21, 4, 1, 5, 0xa9c4cc); R(10, 5, 3, 3, FACTION_COLOR[f]);
      } else if (kind === 'recovery') {
        R(1, 2, 15, 9, 0x3d3f3a); R(2, 3, 13, 7, 0x55584f); R(0, 6, 9, 1, 0x1f201d); R(0, 5, 1, 3, 0xc9a24a); R(9, 4, 4, 5, 0x6a6d62); cab(); R(18, 6, 1, 1, 0xf0b040);
      } else {
        R(1, 1, 15, 11, 0x4f4a3a); R(2, 2, 13, 9, 0x6a6450); for (let i = 3; i < 10; i += 2) R(2, i, 13, 1, 0xb4996a); R(3, 2, 1, 9, 0x8c8c8c); R(12, 2, 1, 9, 0x8c8c8c); cab();
      }
    }));
  }

  loco(f: number): Texture {
    return this.get(`loco${f}`, () => mk(38, 14, (R) => {
      R(2, 3, 36, 11, 0x1a1712, 0.25); R(0, 2, 37, 10, 0x1f2421); R(9, 2, 22, 10, 0x2f3a35); R(9, 3, 22, 2, 0x44524b); for (const bx of [13, 19, 25]) R(bx, 2, 1, 10, 0x1f2421);
      R(31, 2, 5, 10, 0x191c1a); R(28, 5, 4, 4, 0x0f1110); R(29, 6, 2, 2, 0x5a5f5c); R(20, 5, 3, 4, 0xb08d3c); R(1, 1, 8, 12, f === 0 ? 0x3c4f66 : 0x70442a); R(2, 3, 6, 8, f === 0 ? 0x4d6480 : 0x8a5636); R(7, 3, 1, 8, 0xa9c4cc); R(36, 3, 1, 8, 0x8a2f2a);
    }));
  }
  wagon(type: string, state: string): Texture {
    return this.get(`w${type}${state}`, () => mk(30, 14, (R) => {
      R(2, 3, 28, 11, 0x1a1712, 0.25); R(0, 3, 29, 8, 0x2a2623); R(-1, 6, 31, 2, 0x1c1a18);
      const empty = state === 'empty';
      if (type === 'ammo') { R(1, 2, 27, 10, 0x5d3f30); R(2, 3, 25, 3, 0x7a5440); R(12, 2, empty ? 5 : 3, 10, empty ? 0x1f1814 : 0x4a3226); }
      else if (type === 'mortar') { R(1, 3, 27, 8, 0x6b5a44); if (!empty) for (let i = 3; i < 25; i += 6) { R(i, 4, 4, 6, 0x6f7a5a); R(i, 4, 4, 1, 0x86926e); } }
      else if (type === 'fuel') { R(1, 3, 27, 8, 0x3a3d3a); R(3, 3, 23, 8, empty ? 0x555a55 : 0x4e5a48); R(3, 4, 23, 2, empty ? 0x6a6f6a : 0x66755f); R(13, 2, 3, 2, 0x2a2c2a); }
      else if (type === 'medical') { R(1, 2, 27, 10, 0xbdb7a6); R(2, 3, 25, 8, 0xe4dfd0); R(13, 4, 2, 6, RED); R(11, 6, 6, 2, RED); }
      else if (type === 'stores') { R(1, 2, 27, 10, 0x6b5a44); R(2, 3, 25, 8, empty ? 0x8c7a5e : 0xb09a6a); if (!empty) for (let i = 3; i < 25; i += 5) R(i, 4, 3, 6, 0x9a7444); }
      else { R(1, 2, 27, 10, 0x3f5145); R(2, 4, 25, 6, 0x4f6657); for (let i = 3; i < 26; i += 4) { R(i, 2, 2, 1, 0xa9c4cc); R(i, 11, 2, 1, 0xa9c4cc); } }
    }));
  }
  misc(name: string): Texture {
    return this.get(`m${name}`, () => {
      switch (name) {
        case 'mortar': return mk(10, 10, (R) => { R(2, 6, 7, 3, 0x1a1712, 0.3); R(2, 5, 6, 3, 0x3e423d); R(3, 6, 4, 1, 0x5a5f58); R(4, 2, 2, 4, 0x2a2d2a); R(4, 1, 2, 1, 0x6a706a); R(3, 4, 1, 3, 0x4a4f48); R(6, 4, 1, 3, 0x4a4f48); });
        case 'stretcher': return mk(12, 6, (R) => { R(0, 1, 12, 1, WOOD); R(0, 4, 12, 1, WOOD); R(1, 1, 10, 4, 0xb8ab8a); R(3, 2, 6, 2, 0x8f9aa2); R(9, 2, 2, 2, SKIN); R(5, 2, 1, 1, WHITE); });
        case 'crate': return mk(7, 7, (R) => { R(1, 2, 6, 5, 0x1a1712, 0.3); R(0, 0, 6, 6, 0x9a7444); R(0, 0, 6, 1, 0xb48a55); R(0, 5, 6, 1, 0x7d5c33); R(2, 0, 1, 6, 0x7d5c33); });
        case 'crateR': return mk(7, 7, (R) => { R(1, 2, 6, 5, 0x1a1712, 0.3); R(0, 0, 6, 6, 0x6f7a5a); R(0, 0, 6, 1, 0x86926e); R(0, 5, 6, 1, 0x566048); R(2, 2, 2, 2, 0xd8c890); });
        case 'pallet': return mk(7, 7, (R) => { R(0, 0, 6, 6, 0x7b6a50, 0.55); R(0, 2, 6, 1, 0x5c4f3c, 0.6); R(0, 4, 6, 1, 0x5c4f3c, 0.6); });
        case 'drum': return mk(5, 5, (R) => { R(1, 0, 3, 5, 0x4e5a48); R(0, 1, 5, 3, 0x4e5a48); R(1, 1, 2, 1, 0x7c8a72); });
        case 'medbox': return mk(7, 7, (R) => { R(1, 2, 6, 5, 0x1a1712, 0.3); R(0, 0, 6, 6, 0xe4dfd0); R(2, 1, 2, 4, RED); R(1, 2, 4, 2, RED); });
        case 'bed': return mk(6, 9, (R) => { R(0, 0, 6, 9, 0x8f9aa2); R(1, 1, 4, 7, 0xe4dfd0); R(1, 1, 4, 2, 0xf6f3ea); });
        default: return mk(4, 4, (R) => R(0, 0, 4, 4, 0xff00ff));
      }
    });
  }
}

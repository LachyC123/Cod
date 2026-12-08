import { CLOCK_SCALE, CLOCK_START, type Weather, type WeatherKind } from './types';
import type { World } from './world';

/**
 * Weather and daylight. Both are physical facts every other system reads:
 *  - `vis` shortens how far men can see (rain, fog, darkness), which changes who spots whom and how well mortars are corrected;
 *  - `wet` is how sodden the ground is: unmetalled roads slow down, vehicles wear faster, and telephone lines fault;
 *  - `light` drives dusk, night and dawn.
 */
export function newWeather(w: World): Weather {
  const kind = w.wrng.pick(['clear', 'clear', 'overcast', 'overcast', 'rain'] as const); const wet = kind === 'rain' ? w.wrng.range(0.2, 0.6) : w.wrng.range(0, 0.25);
  return { kind, until: w.wrng.range(200, 620), wet, light: 1, vis: kind === 'rain' ? 0.78 : 1, phase: 'day', hist: [] };
}

/** 0 = full dark, 1 = full day, from the campaign clock. */
export function daylight(t: number): number {
  const h = ((CLOCK_START + t * CLOCK_SCALE) % 86400) / 3600;
  const up = Math.max(0, Math.min(1, (h - 5.25) / 1.25)), down = Math.max(0, Math.min(1, (20.25 - h) / 1.5));
  return Math.min(up, down);
}

const NEXT: Record<WeatherKind, [WeatherKind, number][]> = {
  clear: [['clear', 0.35], ['overcast', 0.65]],
  overcast: [['rain', 0.45], ['clear', 0.3], ['overcast', 0.1], ['fog', 0.15]],
  rain: [['overcast', 0.6], ['rain', 0.25], ['clear', 0.15]],
  fog: [['overcast', 0.6], ['clear', 0.4]],
};
const SAY: Record<WeatherKind, string> = {
  clear: 'The sky has cleared. Visibility is good and the roads will dry.',
  overcast: 'Cloud has closed in. Dry for now.',
  rain: 'Rain has set in. Men see less far, farm roads will turn to mud and lorries on them will slow.',
  fog: 'Fog is lying along the river. Nobody can see much beyond a hundred paces, and mortar fire cannot be corrected well.',
};

export function setWeather(w: World, kind: WeatherKind, how = '') {
  const W = w.weather; if (W.kind === kind) return; W.kind = kind; W.until = w.t + w.wrng.range(kind === 'fog' ? 240 : 320, kind === 'fog' ? 420 : 700);
  const text = SAY[kind] + how; W.hist.push({ t: w.t, text }); if (W.hist.length > 12) W.hist.shift();
  const c = w.map.start; w.event('weather', text, c.x, c.y, { imp: 2 }); w.routeEpoch++;
}

/** Runs once a simulated second. */
export function stepWeather(w: World) {
  const W = w.weather;
  if (w.t >= W.until) {
    let r = w.wrng.next(), pick: WeatherKind = W.kind; const h = ((CLOCK_START + w.t * CLOCK_SCALE) % 86400) / 3600;
    for (const [k, p] of NEXT[W.kind]) { if (r < p) { pick = k; break; } r -= p; }
    if (pick === 'fog' && h > 9 && h < 18.5) pick = 'overcast'; // fog belongs to the ends of the day
    if (pick === W.kind) W.until = w.t + w.wrng.range(200, 420); else setWeather(w, pick);
  }
  W.wet = Math.max(0, Math.min(1, W.wet + (W.kind === 'rain' ? 0.0042 : W.kind === 'clear' ? -0.0016 : W.kind === 'fog' ? 0.0004 : -0.0007)));
  W.light = daylight(w.t);
  W.vis = (W.kind === 'fog' ? 0.5 : W.kind === 'rain' ? 0.78 : 1) * (0.42 + 0.58 * W.light);
  const phase: Weather['phase'] = W.light >= 0.98 ? 'day' : W.light <= 0.03 ? 'night' : (((CLOCK_START + w.t * CLOCK_SCALE) % 86400) / 3600 < 12 ? 'dawn' : 'dusk');
  if (phase !== W.phase) {
    W.phase = phase; const c = w.map.start;
    const text = phase === 'dusk' ? 'The light is going. Sentries see less with every minute, and drivers are slowing down.' : phase === 'night' ? 'Full dark. Men fire at muzzle flashes; lorries crawl on shaded lamps.' : phase === 'dawn' ? 'First light. Shapes are coming back along the line.' : 'Full daylight.';
    W.hist.push({ t: w.t, text }); w.event('light', text, c.x, c.y, { imp: phase === 'day' ? 1 : 2 }); w.routeEpoch++;
  }
}

export function weatherLine(W: Weather): string {
  const sky = { clear: 'clear', overcast: 'overcast', rain: 'rain', fog: 'fog' }[W.kind];
  const ground = W.wet > 0.66 ? 'deep mud' : W.wet > 0.33 ? 'muddy roads' : W.wet > 0.14 ? 'damp ground' : 'dry roads';
  return `${W.phase === 'day' ? '' : W.phase + ' · '}${sky} · ${ground}`;
}

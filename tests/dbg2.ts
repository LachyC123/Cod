import { World } from '../src/sim/world';
import { createMap } from '../src/sim/validate';
import { SHOWCASE_SEED } from '../src/sim/types';
const w = new World(SHOWCASE_SEED, createMap(SHOWCASE_SEED));
w.run(600);
for (const v of w.vehicles) { if (v.atSite >= 0 || !v.route.length) continue; const l = v.route[v.ri]; const e = w.map.edges[l.e];
  console.log(v.name, v.state, v.job?.type, v.job?.phase, 'edge', w.map.nodes[l.d>0?e.a:e.b].key, '->', w.map.nodes[l.d>0?e.b:e.a].key, 's', v.s.toFixed(0), '/', e.len.toFixed(0), 'spd', v.speed.toFixed(1), 'lock', v.lock, 'dest', v.destSite>=0?w.sites[v.destSite].key:v.destNode, 'timer', v.timer.toFixed(1), v.waitReason); }
console.log(w.crossings.map(c => `${c.key}:${c.state} holder ${c.holder>=0?w.vehicles[c.holder].name:'-'} q ${c.queue.map(i=>w.vehicles[i].name)}`).join('\n'));

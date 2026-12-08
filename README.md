# The Long Front

A top-down pixel-art war simulation you watch rather than command. Two fictional armies, the Halvern
Commonwealth and the Karelt Directorate, fight over the railway town of Veldmoor and its river crossings.
Every soldier, lorry, train, crate of ammunition and hospital bed is a real entity in one simulation;
the story on screen is whatever those entities do.

## Run it

```
npm install
npm run dev        # then open the printed address
```

`npm run build` makes a static bundle in `dist/`; `npm test` runs the acceptance tests;
`npx vite-node tests/smoke.ts 300 2` prints a headless timeline of the first 300 seconds.

## Watching

| | |
|---|---|
| Drag / `WASD` | move the camera |
| Wheel / pinch | zoom about the cursor: campaign, town and close views of the same world |
| Click | read anything: soldier, section, vehicle, train, depot, mortar, hospital, bridge, place |
| Double-click / `F` | follow it |
| `B` | return to the last incident (press again for the one before) |
| `Space`, `1` `2` `3` | pause, 1×, 2×, 4× |
| `T` `G` `R` `H` `L` | front, supply, traffic, medical and signals overlays |
| `M` | mute |
| `` ` `` | scenario panel (development) |

Names underlined in the inspector are links. On a phone, drag to move, pinch to zoom, tap to read and
double-tap to follow; the Notes, Log and Map tabs sit along the bottom and `☰` holds the overlays.

Nothing is arranged in advance. Every visit starts a different campaign: which lorries are already on the
road, what each dump holds, how worn each vehicle is, the weather and how aggressive each headquarters is
are all drawn from the seed, and everything after that follows from the rules. Add `?seed=1234` to the
address to see the same campaign again.

## What runs end to end

- **Supply chain.** Base depot → supply train → railhead stacks → lorry → forward dump or mortar pit →
  section reserve → the individual rifleman's pouches. Five cargo types. Every movement is a debit and a
  credit in one ledger (`World.move`), stock promised to a job is reserved so it cannot be promised twice,
  deliveries leave receipts, and the scenario panel shows a live audit that must read zero drift.
- **Transport.** Road graph with following distance, loading bays, single-lane bridges with a fair queue
  (ambulances first), level crossings that close for trains, fuel, wear and breakdowns. Dispatchers learn of
  a closure after a delay and only then route new traffic round it; vehicles already queued stay queued.
  Recovery trucks clear breakdowns and engineers repair damaged spans.
- **Close combat.** Sections of named men who spot, take cover, bound forward, fire, reload, get
  suppressed, run out of ammunition and send a runner to the dump. Mortar crews answer calls for fire with a
  visible launch, flight time and impact, and stop when the pit is empty. A rifleman needs a line of sight
  for every shot; a man who is down and still behind solid cover cannot be hit by rifle fire at all, one who
  is up behind it is hard to hit, and men down behind cover or dug in mostly survive near misses from mortars.
- **Working parties.** Nobody is drawn who does not exist in the simulation. Every vehicle has a named
  driver and mate who climb down to load, unload and repair and must be back aboard before it moves; each
  railhead has porters and each hospital orderlies. Replacements arrive by train, wait in the pool, ride a
  troop carrier forward and walk the last stretch to their section.
- **Front line.** Control is a field built from sustained presence; places change hands and the front is
  the contour of that field. Each place keeps a record of what happened before it fell.
- **Command.** Each headquarters works from runners' reports that arrive late, issues stable orders with a
  written reason, and withdraws orders its sections report as impractical.
- **Casualties.** Wounded men persist: first aid, stretcher party, aid post, ambulance, hospital bed and
  recovery, diversion to the rear infirmary when the forward hospital is full, then the replacement pool
  and a troop carrier back to a section. Any one of them can be followed the whole way.
- **Weather and daylight.** Cloud, rain, fog and clearing skies follow their own clock; the campaign clock
  brings dusk, night and dawn. Rain and darkness shorten how far men can see and spread mortar fire; sodden
  ground slows lorries on farm roads far more than on cobbles, wears engines and faults telephone cable.
- **Field telephone.** Wire runs from each railhead exchange to the town, the flanks and the mortar pit.
  While a line works, reports and calls for fire pass in seconds. Shellfire and wet break lines; then word
  goes by runner and headquarters decides on older news, until two linemen walk out and splice the break.
- **Fieldworks.** A section left alone on its position digs in, drawing sandbags and wire from its dump
  through the ledger. Dug-in men are harder to hit by rifle and mortar; the works are lost when they move.
- **Counter-battery.** Every round a mortar fires gives the other side's listening post a better fix on the
  pit. Once located it is shelled, which can wound the crew and cut its fire-control line.
- **Observer tools.** Clock and speed, minimap, four overlays, linked inspector, signals log with jump,
  observer's notes that give concrete reasons (and only move the camera if you tick the box), sound with
  mute and volume, and a campaign selector.

## Layout

`src/sim` is the simulation and has no rendering code; it advances in fixed 0.1 s steps from a seed and is
deterministic whatever the camera does. `src/render` draws it with PixiJS (terrain and sprites are painted
procedurally at start-up). `src/ui` and `src/main.ts` are the HTML interface. `src/audio` synthesises
sound with WebAudio. No assets, services or network access are needed.

## Not yet built

Sound has been checked for errors but not listened to and balanced. Every campaign uses the Veldmoor plan with varied terrain, stock and dispositions rather than a newly
generated town. Vehicle crews, porters and orderlies cannot yet be wounded. There are no civilians,
armour or air power, and a campaign does not carry over between sessions.

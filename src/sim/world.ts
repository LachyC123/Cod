import { RNG } from './rng';
import { Nav } from './nav';
import { buildMap } from './map';
import {
  CARGO, CLOCK_SCALE, CLOCK_START, DT, TILE, emptyStock, FACTION_SHORT,
  type Cargo, type Crossing, type Faction, type Fx, type GameEvent, type GameMap, type Hist, type Ref, type Role, type Shell, type Site,
  type Soldier, type Squad, type Stock, type Train, type Txn, type Vehicle, type VehicleKind, type PhoneLine, type FireRequest, type Weather,
} from './types';
import { stepVehicles, stepCrossings, startJourney, refreshSafety } from './vehicles';
import { stepTrains, stepDispatch, makeTrain } from './logistics';
import { stepSquads, stepSoldiers, stepMortars, deploy } from './combat';
import { stepMedical } from './medical';
import { newWeather, stepWeather } from './weather';
import { initSignals, stepSignals } from './signals';
import { initCrews, stepCrews } from './crews';
import { initControl, stepControl } from './control';
import { stepCommand, type Commander, newCommander } from './command';

const FIRST = [
  ['Alun', 'Bryn', 'Cade', 'Davy', 'Edric', 'Finn', 'Gareth', 'Hugh', 'Ivor', 'Jory', 'Kit', 'Lew', 'Mawgan', 'Ned', 'Owen', 'Perran', 'Rhys', 'Sam', 'Tam', 'Wyn', 'Denzil', 'Jago', 'Piran', 'Tobias'],
  ['Anton', 'Bela', 'Casimir', 'Dmitar', 'Emil', 'Florin', 'Gavril', 'Henrik', 'Ilya', 'Janos', 'Karel', 'Lukas', 'Marek', 'Nikola', 'Oskar', 'Pavel', 'Radu', 'Stefan', 'Tomas', 'Viktor', 'Yuri', 'Zoran', 'Milan', 'Andrej'],
];
const LAST = [
  ['Ashdown', 'Brannock', 'Carrow', 'Dell', 'Evenlode', 'Farrow', 'Garrick', 'Hale', 'Ingram', 'Jessop', 'Kestle', 'Lowen', 'Marrack', 'Nance', 'Orchard', 'Penrose', 'Quick', 'Rowe', 'Sandry', 'Tregear', 'Uren', 'Vosper', 'Wills', 'Yeo', 'Bolitho', 'Curnow', 'Trevena', 'Hocking', 'Pascoe', 'Angove', 'Tippett', 'Rosewarne'],
  ['Arkan', 'Balthe', 'Corvik', 'Dravin', 'Elmar', 'Feska', 'Gorun', 'Havel', 'Istvar', 'Jorek', 'Kaldur', 'Lesk', 'Morav', 'Nerin', 'Orlik', 'Pavek', 'Radan', 'Sorin', 'Tavik', 'Ulmar', 'Varga', 'Wenzel', 'Yarek', 'Zoltan', 'Brask', 'Dunev', 'Kessel', 'Lazar', 'Mirko', 'Petran', 'Stoyan', 'Vuk'],
];

export interface PlaceState { owner: -1 | Faction; contested: boolean; ctl: number; since: number; hist: Hist[]; str: [number, number]; flips: number }

export function clockStr(t: number): string {
  const s = Math.floor(CLOCK_START + t * CLOCK_SCALE) % 86400; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
export const R = (k: Ref['k'], id: number): Ref => ({ k, id });

export class World {
  map: GameMap; nav: Nav; rng: RNG; seed: number;
  t = 0; tick = 0;
  soldiers: Soldier[] = []; squads: Squad[] = []; vehicles: Vehicle[] = []; trains: Train[] = []; sites: Site[] = []; crossings: Crossing[] = [];
  places: PlaceState[] = []; ledger: Txn[] = []; events: GameEvent[] = []; fx: Fx[] = []; shells: Shell[] = [];
  siteKey = new Map<string, number>(); placeKey = new Map<string, number>(); nodeKey = new Map<string, number>();
  claims = new Map<number, number>();
  CW = 0; CH = 0; ctl = new Float32Array(0); contest = new Float32Array(0); ctlWater = new Uint8Array(0);
  edgeSafe: Uint8Array[] = []; routeEpoch = 1;
  consumed: Stock[] = [emptyStock(), emptyStock()]; lost: Stock[] = [emptyStock(), emptyStock()]; initial: Stock[] = [emptyStock(), emptyStock()];
  cmd: Commander[] = [];
  outcome: null | { winner: Faction; t: number; text: string } = null; keyHeld: [number, number] = [0, 0];
  sgrid: number[][] = []; GW = 0; GH = 0;
  private openTx = new Map<string, Txn>();
  service: { site: number; ids: number[] }[] = [];
  lines: PhoneLine[] = []; fireQueue: FireRequest[] = []; weather!: Weather;
  /** separate streams so weather and wire faults never disturb the combat dice */
  wrng: RNG; srng: RNG;
  dev = { railHold: [false, false] as [boolean, boolean] };
  stats = { shots: [0, 0], wounded: [0, 0], killed: [0, 0], mortars: [0, 0], delivered: [0, 0] };

  constructor(seed: number, map?: GameMap) {
    this.seed = seed; this.map = map ?? buildMap(seed); this.nav = new Nav(this.map); this.rng = new RNG(seed ^ 0x5eed); this.wrng = new RNG(seed ^ 0x77ea7); this.srng = new RNG(seed ^ 0x51c9a1); this.weather = newWeather(this);
    this.GW = Math.ceil((this.map.W * TILE) / 64); this.GH = Math.ceil((this.map.H * TILE) / 64);
    for (let i = 0; i < this.GW * this.GH; i++) this.sgrid.push([]);
    this.init();
  }

  // ------------------------------------------------------------------ setup
  private init() {
    const m = this.map, S = m.setup;
    m.nodes.forEach((n) => this.nodeKey.set(n.key, n.id));
    m.landmarks.forEach((l) => { this.placeKey.set(l.key, l.id); const i = this.nav.nearestPassable(this.nav.tileOf(l.x, l.y)); l.x = this.nav.cx(i); l.y = this.nav.cy(i); this.places.push({ owner: l.owner0, contested: false, ctl: l.owner0 < 0 ? 0 : l.owner0 === 0 ? 1 : -1, since: 0, hist: [], str: [0, 0], flips: 0 }); });
    for (const d of S.sites) {
      const bay = (b: [number, number, number]) => ({ x: b[0] * TILE, y: b[1] * TILE, a: b[2], occ: -1 });
      const s: Site = {
        id: this.sites.length, key: d.key, kind: d.kind, name: d.name, faction: d.faction, x: d.x * TILE, y: d.y * TILE,
        node: d.node ? this.nodeKey.get(d.node)! : -1, place: d.place ? this.placeKey.get(d.place)! : -1,
        inv: { ...emptyStock(), ...d.inv }, reserved: emptyStock(), want: { ...emptyStock(), ...d.want },
        bays: (d.bays ?? []).map(bay), parks: (d.parks ?? []).map(bay), bayQueue: [], receipts: [], hist: [], shortNote: '', noVehicleT: -99, activity: -99,
        beds: d.beds ?? 0, staff: d.staff ?? 0, intake: [], wards: [], pool: [], medAcc: 0, admitT: 0, fullT: -99, strained: false,
        waiting: [], teams: [], squad: -1, missions: [], mstate: 'idle', mtimer: 0, fix: 0, fired: 0, lastFireT: -99, dryT: -1, harassT: 60 + d.faction * 45,
        cx: (d.crewAt ? d.crewAt[0] : d.x) * TILE, cy: (d.crewAt ? d.crewAt[1] : d.y) * TILE,
      };
      this.sites.push(s); this.siteKey.set(s.key, s.id);
    }
    m.crossingDefs.forEach((c, i) => { this.crossings.push({ id: i, key: c.key, name: c.name, edge: c.edge, kind: c.kind, place: this.placeKey.get(c.place) ?? -1, rail: c.rail, state: 'open', holder: -1, queue: [], blockedBy: -1, since: 0, knownT: -1, told: false, estClear: 0, crew: -1, work: 0, hist: [] }); m.edges[c.edge].crossing = i; });
    this.edgeSafe = [new Uint8Array(m.edges.length).fill(1), new Uint8Array(m.edges.length).fill(1)];
    // squads and their men
    for (const d of S.squads) {
      const place = this.placeKey.get(d.place)!; const L = m.landmarks[place];
      const sq = this.addSquad(d.name, d.faction, 'rifle', place, this.siteKey.get(d.dump)!, this.siteKey.get(d.ccp)!, d.sector, d.n);
      sq.order = { type: d.order, place, reason: d.order === 'hold' ? `Standing orders: hold ${L.name}.` : `In reserve at ${L.name}, resting and awaiting orders.`, t: 0, other: -1 };
      sq.reserveAmmo = 120;
      const roles: Role[] = ['nco', 'lmg', 'medic', 'rifle', 'rifle', 'rifle', 'rifle', 'rifle', 'rifle', 'rifle'];
      for (let i = 0; i < d.n; i++) {
        const p = this.scatter(L.x, L.y, 40); const s = this.addSoldier(d.faction, sq.id, roles[i] ?? 'rifle', p.x, p.y);
        if (d.away && i >= d.n - d.away) { // an earlier casualty, already in a field-hospital bed when the observer arrives
          const h = this.sites[this.siteKey.get(d.faction === 0 ? 'hosp0' : 'hosp1')!];
          s.status = 'light'; s.where = 'bed'; s.whereId = h.id; s.act = 'none'; s.woundT = -400; h.wards.push({ sid: s.id, prog: this.rng.range(10, 50), need: 80 });
          s.hist.push({ t: -400, text: `Wounded near ${L.name} this morning; carried to ${h.name}.`, refs: [R('site', h.id)] });
        }
      }
    }
    for (const s of this.sites) {
      if (s.kind === 'mortar') {
        const sq = this.addSquad(`Mortar Section, ${FACTION_SHORT[s.faction]}`, s.faction, 'mortar', s.place, s.id, -1, 'town', 3); sq.mortarSite = s.id; s.squad = sq.id;
        sq.order = { type: 'hold', place: s.place, reason: `Fire support from ${s.name}.`, t: 0, other: -1 };
        for (let i = 0; i < 3; i++) this.addSoldier(s.faction, sq.id, 'mortar', s.cx + (i - 1) * 7, s.cy + (i === 1 ? -5 : 4));
      }
      if (s.kind === 'ccp') {
        const def = S.sites.find((d) => d.key === s.key)!; const sq = this.addSquad(`Stretcher bearers, ${s.name}`, s.faction, 'bearers', s.place, -1, s.id, 'town', (def.teams ?? 1) * 2);
        for (let i = 0; i < (def.teams ?? 1); i++) { const a = this.addSoldier(s.faction, sq.id, 'bearer', s.x + 6 + i * 8, s.y + 6), b = this.addSoldier(s.faction, sq.id, 'bearer', s.x + 6 + i * 8, s.y + 12); s.teams.push({ a: a.id, b: b.id, state: 'idle', patient: -1 }); }
      }
    }
    for (const s of this.sites) if (s.kind === 'ccp') { const sq = this.squads.find((q) => q.kind === 'bearers' && q.ccp === s.id)!; s.squad = sq.id; }
    for (const sq of this.squads) if (sq.kind === 'rifle') { const c = this.sites[sq.ccp]; sq.ccp = c.id; }
    // vehicles
    for (const d of S.vehicles) {
      const v = this.addVehicle(d.name, d.kind, d.faction, this.siteKey.get(d.home)!);
      if (d.start && !d.start.node) { // already told off for a job, about to load
        const to = this.sites[this.siteKey.get(d.start.to)!]; const home = this.sites[v.home]; const man = { ...emptyStock(), ...d.start.cargo };
        for (const c of CARGO) { home.inv[c] += man[c]; home.reserved[c] += man[c]; }
        v.job = { type: 'deliver', from: home.id, to: to.id, manifest: man, phase: 'toPickup', target: -1, created: -5, eta0: 0, note: '' };
      } else if (d.start) {
        const to = this.sites[this.siteKey.get(d.start.to)!]; const home = this.sites[v.home];
        v.job = { type: 'deliver', from: home.id, to: to.id, manifest: { ...emptyStock(), ...d.start.cargo }, phase: 'toDest', target: -1, created: -60, eta0: 0, note: '' };
        for (const c of CARGO) { const q = v.job.manifest[c]; if (q > 0) { home.inv[c] += q; this.move(c, q, R('site', home.id), R('vehicle', v.id), null, `Loaded at ${home.name} before the observer arrived`, -60); } }
        if (d.start.wearLeft !== undefined) { v.wearLeft = d.start.wearLeft; v.cond = 0.3; }
        const n = m.nodes[this.nodeKey.get(d.start.node)!]; const park = home.parks.find((p) => p.occ === v.id); if (park) park.occ = -1;
        v.atSite = -1; v.bay = -1; v.bayKind = 0; v.x = v.px = n.x; v.y = v.py = n.y;
        startJourney(this, v, n.id, to.id); v.job.eta0 = v.eta;
        v.hist.push({ t: -60, text: `Left ${home.name} for ${to.name}.`, refs: [R('site', to.id)] });
      }
    }
    makeTrain(this, 0, 'Supply Train "Dunmere Mail"', 380, 'inbound');
    makeTrain(this, 1, 'Supply Train "Karsk Goods"', 0, 'unloading');
    initSignals(this); initCrews(this);
    initControl(this);
    this.cmd = [newCommander(this, 0), newCommander(this, 1)];
    refreshSafety(this, true);
    deploy(this);
    for (const f of [0, 1] as const) for (const c of CARGO) this.initial[f][c] = this.totalOf(f, c);
  }

  scatter(x: number, y: number, r: number): { x: number; y: number } {
    for (let k = 0; k < 30; k++) {
      const a = this.rng.range(0, 6.283), d = this.rng.range(4, r); const i = this.nav.tileOf(x + Math.cos(a) * d, y + Math.sin(a) * d);
      if (this.nav.passable(i) && !this.claims.has(i)) return { x: this.nav.cx(i), y: this.nav.cy(i) };
    }
    const i = this.nav.nearestPassable(this.nav.tileOf(x, y)); return { x: this.nav.cx(i), y: this.nav.cy(i) };
  }
  addSquad(name: string, faction: Faction, kind: Squad['kind'], place: number, dump: number, ccp: number, sector: string, nominal: number): Squad {
    const L = this.map.landmarks[Math.max(0, place)];
    const sq: Squad = {
      id: this.squads.length, name, faction, kind, members: [], nominal, order: { type: 'hold', place, reason: '', t: 0, other: -1 }, at: place, posture: 'holding',
      cx: L.x, cy: L.y, tx: L.x, ty: L.y, cohesion: 1, fatigue: 0.1, reserveAmmo: 0, dump, ccp, sector, known: [], contactT: -99, lastLossT: -99, losses: [],
      impractical: '', note: '', runner: -1, supportT: -99, slotT: -99, arrived: true, storesT: 20 + this.squads.length * 3, hungry: false, march: null, hist: [], mortarSite: -1, dug: 0, digAcc: 0,
    };
    this.squads.push(sq); return sq;
  }
  addSoldier(faction: Faction, squad: number, role: Role, x: number, y: number): Soldier {
    const id = this.soldiers.length; const rank = role === 'nco' ? 'Sgt' : role === 'lmg' ? 'Cpl' : 'Pte';
    const s: Soldier = {
      id, name: `${this.rng.pick(FIRST[faction])} ${this.rng.pick(LAST[faction])}`, rank, faction, squad, homeSquad: squad, role, x, y, px: x, py: y, face: faction === 0 ? 0 : Math.PI,
      status: 'fit', stabilised: false, bleed: 0, woundT: 0, where: 'field', whereId: -1, act: 'watch', actT: 0,
      ammo: role === 'lmg' ? 120 : role === 'bearer' || role === 'mortar' ? 0 : 40, mag: role === 'lmg' ? 30 : 5,
      supp: 0, nerve: this.rng.range(0.75, 1.25), skill: this.rng.range(0.8, 1.2) * (role === 'nco' ? 1.15 : 1),
      path: null, pathI: 0, goalT: -1, slot: -1, think: this.rng.range(0, 1.5), target: -1, boundLeft: 0, pauseT: 0, lastFire: -99, lastMove: -99, task: null, carry: 0, hist: [], kills: 0,
    };
    this.soldiers.push(s); if (squad >= 0) this.squads[squad].members.push(id); return s;
  }
  addVehicle(name: string, kind: VehicleKind, faction: Faction, home: number): Vehicle {
    const h = this.sites[home]; const park = h.parks.find((p) => p.occ < 0) ?? h.bays.find((p) => p.occ < 0)!;
    const id = this.vehicles.length; park.occ = id;
    const v: Vehicle = {
      id, name, kind, faction, home, x: park.x, y: park.y, px: park.x, py: park.y, ang: park.a, pang: park.a, state: 'idle', waitReason: '', waitRef: null, waitSince: 0,
      route: [], ri: 0, s: 0, speed: 0, atSite: home, bay: h.parks.indexOf(park) >= 0 ? h.parks.indexOf(park) : h.bays.indexOf(park), bayKind: h.parks.indexOf(park) >= 0 ? 2 : 1,
      mx: 0, my: 0, ma: 0, mThen: 'idle', resume: 'idle', destNode: -1, destSite: -1, job: null, cargo: emptyStock(), passengers: [], capW: kind === 'lorry' ? 60 : 0, seats: kind === 'ambulance' ? 4 : kind === 'carrier' ? 10 : 0,
      fuel: this.rng.range(60, 100), cond: this.rng.range(0.7, 1), wearLeft: this.rng.chance(0.12) ? this.rng.range(800, 6000) : this.rng.range(9000, 40000), lock: -1, committed: -1, epoch: 0, eta: 0, timer: 0, work: 0, hist: [], odo: 0, trips: 0, crew: [], crewOut: false,
    };
    this.vehicles.push(v); return v;
  }

  // ------------------------------------------------------------------ bookkeeping
  private stockRef(r: Ref): Stock | null { return r.k === 'site' ? this.sites[r.id].inv : r.k === 'vehicle' ? this.vehicles[r.id].cargo : r.k === 'train' ? this.trains[r.id].cargo : null; }
  private addTo(r: Ref, c: Cargo, q: number) {
    const st = this.stockRef(r); if (st) { st[c] += q; return; }
    if (r.k === 'squad') this.squads[r.id].reserveAmmo += q; else if (r.k === 'soldier') this.soldiers[r.id].carry += q;
  }
  /**
   * The only way cargo changes hands: debit one holder, credit another, write the ledger.
   * With a key, repeated small moves accumulate into one open ledger line (a transfer in progress).
   */
  move(c: Cargo, q: number, from: Ref, to: Ref, via: Ref | null, note: string, t = this.t, key?: string): Txn {
    this.addTo(from, c, -q); this.addTo(to, c, q);
    if (key) { const o = this.openTx.get(key); if (o) { o.qty += q; o.t = t; return o; } }
    const tx: Txn = { id: this.ledger.length, t, cargo: c, qty: q, from, to, via, note, open: !!key };
    this.ledger.push(tx); if (key) this.openTx.set(key, tx); return tx;
  }
  closeTx(key: string): Txn | null { const o = this.openTx.get(key); if (o) { o.open = false; this.openTx.delete(key); } return o ?? null; }
  /** Stock used up on the spot (fuel into a tank, dressings on a ward). Debits the holder and the ledger shows where it went. */
  use(site: Site, c: Cargo, q: number, via: Ref | null, note: string) {
    site.inv[c] -= q; this.consumed[site.faction][c] += q;
    this.ledger.push({ id: this.ledger.length, t: this.t, cargo: c, qty: q, from: R('site', site.id), to: null, via, note, open: false });
  }
  consume(f: Faction, c: Cargo, q: number) { this.consumed[f][c] += q; }
  lose(f: Faction, c: Cargo, q: number) { this.lost[f][c] += q; }
  /** Everything of one cargo a faction physically holds anywhere, plus what it has used or lost. */
  totalOf(f: Faction, c: Cargo): number {
    let n = this.consumed[f][c] + this.lost[f][c];
    for (const s of this.sites) if (s.faction === f) n += s.inv[c];
    for (const v of this.vehicles) if (v.faction === f) n += v.cargo[c];
    for (const tr of this.trains) if (tr.faction === f) n += tr.cargo[c];
    if (c === 'ammo') { for (const q of this.squads) if (q.faction === f) n += q.reserveAmmo; for (const s of this.soldiers) if (s.faction === f) n += s.ammo + s.carry; }
    return n;
  }

  hist(r: Ref, text: string, refs?: Ref[]) {
    const h: Hist = { t: this.t, text, refs }; let a: Hist[] | undefined;
    if (r.k === 'soldier') a = this.soldiers[r.id].hist; else if (r.k === 'squad') a = this.squads[r.id].hist; else if (r.k === 'vehicle') a = this.vehicles[r.id].hist;
    else if (r.k === 'train') a = this.trains[r.id].hist; else if (r.k === 'site') a = this.sites[r.id].hist; else if (r.k === 'place') a = this.places[r.id].hist; else if (r.k === 'line') a = this.lines[r.id].hist; else a = this.crossings[r.id].hist;
    a.push(h); if (a.length > 60) a.shift();
  }
  /** Record something the simulation just did. imp 1 = history only, 2 = feed, 3 = headline. */
  event(type: string, text: string, x: number, y: number, o: { place?: number; refs?: Ref[]; imp?: 1 | 2 | 3; faction?: -1 | Faction } = {}): GameEvent {
    const e: GameEvent = { id: this.events.length, t: this.t, type, text, x, y, place: o.place ?? -1, refs: o.refs ?? [], imp: o.imp ?? 2, faction: o.faction ?? -1 };
    this.events.push(e);
    const seen = new Set<string>();
    for (const r of e.refs) { const k = r.k + r.id; if (seen.has(k)) continue; seen.add(k); this.hist(r, text, e.refs); }
    if (e.place >= 0 && !seen.has('place' + e.place)) this.hist(R('place', e.place), text, e.refs);
    return e;
  }
  fxN = 0;
  pushFx(f: Omit<Fx, 't' | 'n'>) { if (this.fx.length > 600) this.fx.splice(0, 200); this.fx.push({ ...f, t: this.t, n: ++this.fxN } as Fx); }

  name(r: Ref): string {
    switch (r.k) {
      case 'soldier': { const s = this.soldiers[r.id]; return `${s.rank} ${s.name}`; }
      case 'squad': return this.squads[r.id].name;
      case 'vehicle': return this.vehicles[r.id].name;
      case 'train': return this.trains[r.id].name;
      case 'site': return this.sites[r.id].name;
      case 'place': return this.map.landmarks[r.id].name;
      case 'crossing': return this.crossings[r.id].name;
      case 'line': return this.lines[r.id].name;
    }
  }
  pos(r: Ref): { x: number; y: number } {
    switch (r.k) {
      case 'soldier': return this.soldierPos(this.soldiers[r.id]);
      case 'squad': { const q = this.squads[r.id]; return { x: q.cx, y: q.cy }; }
      case 'vehicle': return this.vehicles[r.id];
      case 'train': return this.trains[r.id];
      case 'site': return this.sites[r.id];
      case 'place': return this.map.landmarks[r.id];
      case 'crossing': { const e = this.map.edges[this.crossings[r.id].edge]; const a = e.pts[0], b = e.pts[e.pts.length - 1]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
      case 'line': { const l = this.lines[r.id]; return l.cut ?? l.pts[1]; }
    }
  }
  /** Where a person physically is, wherever they are being held or carried. */
  soldierPos(s: Soldier): { x: number; y: number } {
    if (s.where === 'vehicle') return this.vehicles[s.whereId]; if (s.where === 'train') return this.trains[s.whereId];
    if (s.where === 'ccp' || s.where === 'intake' || s.where === 'bed' || s.where === 'pool') return this.sites[s.whereId];
    return s;
  }
  placeAt(x: number, y: number): number { let best = -1, bd = 1e9; for (const l of this.map.landmarks) { const d = Math.hypot(l.x - x, l.y - y); if (d < l.r * 1.25 && d < bd) { bd = d; best = l.id; } } return best; }
  nearPlace(x: number, y: number): number { let best = 0, bd = 1e9; for (const l of this.map.landmarks) { const d = Math.hypot(l.x - x, l.y - y) - l.r; if (d < bd) { bd = d; best = l.id; } } return best; }
  ctlAt(x: number, y: number): number { const cx = Math.max(0, Math.min(this.CW - 1, Math.floor(x / 32))), cy = Math.max(0, Math.min(this.CH - 1, Math.floor(y / 32))); return this.ctl[cy * this.CW + cx]; }
  fitMembers(q: Squad): Soldier[] { const out: Soldier[] = []; for (const id of q.members) { const s = this.soldiers[id]; if (s.status === 'fit' && s.where === 'field' && s.task?.type !== 'join') out.push(s); } return out; }

  // ------------------------------------------------------------------ the tick
  step() {
    const t = this.t;
    for (const s of this.soldiers) { s.px = s.x; s.py = s.y; }
    for (const v of this.vehicles) { v.px = v.x; v.py = v.y; v.pang = v.ang; }
    for (const tr of this.trains) { tr.px = tr.x; tr.py = tr.y; }
    // spatial index of people in the field
    for (const c of this.sgrid) c.length = 0;
    for (const s of this.soldiers) if (s.where === 'field' && s.status !== 'dead') { const gx = Math.max(0, Math.min(this.GW - 1, (s.x / 64) | 0)), gy = Math.max(0, Math.min(this.GH - 1, (s.y / 64) | 0)); this.sgrid[gy * this.GW + gx].push(s.id); }
    stepTrains(this);
    stepCrossings(this);
    stepVehicles(this);
    stepCrews(this);
    if (this.tick % 10 === 3) stepDispatch(this);
    stepCommand(this);
    stepSquads(this);
    stepSoldiers(this);
    stepMortars(this);
    stepMedical(this);
    stepSignals(this);
    if (this.tick % 10 === 1) stepWeather(this);
    if (this.tick % 10 === 7) { stepControl(this); if (this.tick % 50 === 7) refreshSafety(this, false); }
    this.t = Math.round((t + DT) * 10) / 10; this.tick++;
  }
  run(seconds: number) { const n = Math.round(seconds / DT); for (let i = 0; i < n; i++) this.step(); }

  /** Compact fingerprint of everything that matters, for determinism checks. */
  digest(): string {
    let h = 2166136261 >>> 0; const mix = (n: number) => { h ^= Math.round(n * 16) | 0; h = Math.imul(h, 16777619) >>> 0; };
    for (const s of this.soldiers) { mix(s.x); mix(s.y); mix(s.ammo); mix(s.status.length + s.where.length * 7); }
    for (const v of this.vehicles) { mix(v.x); mix(v.y); mix(v.fuel); for (const c of CARGO) mix(v.cargo[c]); }
    for (const s of this.sites) for (const c of CARGO) mix(s.inv[c]);
    for (const p of this.places) mix(p.owner + 2);
    mix(this.events.length); mix(this.ledger.length);
    return h.toString(16);
  }
}

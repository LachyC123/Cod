/** Shared data model for THE LONG FRONT simulation. No rendering code may live in src/sim. */

export const TILE = 8;            // world pixels per terrain tile
export const DT = 0.1;            // fixed simulation step, seconds
export const CLOCK_SCALE = 6;     // campaign-clock seconds per simulated second
export const CLOCK_START = 13 * 3600 + 40 * 60;
export const SHOWCASE_SEED = 4207;

export type Faction = 0 | 1;
export const FACTION_NAME = ['Halvern Commonwealth', 'Karelt Directorate'] as const;
export const FACTION_SHORT = ['Halvern', 'Karelt'] as const;

export const CARGO = ['ammo', 'mortar', 'fuel', 'medical', 'stores'] as const;
export type Cargo = (typeof CARGO)[number];
export type Stock = Record<Cargo, number>;
export const CARGO_LABEL: Record<Cargo, string> = {
  ammo: 'rifle ammunition', mortar: 'mortar rounds', fuel: 'fuel', medical: 'medical supplies', stores: 'general stores',
};
export const CARGO_UNIT: Record<Cargo, string> = { ammo: 'rds', mortar: 'rounds', fuel: 'cans', medical: 'cases', stores: 'crates' };
/** load weight of one unit of each cargo */
export const CARGO_W: Record<Cargo, number> = { ammo: 0.1, mortar: 1.5, fuel: 1, medical: 1, stores: 1 };
export const emptyStock = (): Stock => ({ ammo: 0, mortar: 0, fuel: 0, medical: 0, stores: 0 });
export const stockWeight = (s: Stock): number => CARGO.reduce((a, c) => a + s[c] * CARGO_W[c], 0);
export const stockTotal = (s: Stock): number => CARGO.reduce((a, c) => a + s[c], 0);

export const enum T {
  GRASS, MEADOW, FIELD, CROP, FOREST, WATER, MARSH, ROAD, STREET, PATH, RAIL, BRIDGE, WOODBRIDGE, FOOTBRIDGE,
  RAILBRIDGE, BUILDING, RUIN, WALL, HEDGE, ORCHARD, YARD, PLATFORM, RUBBLE, CRATES, SANDBAG,
}

export interface Building { id: number; x: number; y: number; w: number; h: number; kind: string; name?: string; v: number }
export interface Prop { kind: string; x: number; y: number; a?: number }

export interface Landmark {
  id: number; key: string; name: string;
  x: number; y: number;        // centre, world px
  r: number;                   // radius px
  owner0: -1 | Faction;        // starting holder
  key_: boolean;               // counts toward campaign outcome
  sector: 'town' | 'south' | 'north' | 'rear';
  adj: number[];
  rear: [number, number];      // preferred fallback place per faction (-1 none)
  settlement: string;
}

export interface RoadNode { id: number; key: string; x: number; y: number; edges: number[] }
export interface RoadEdge {
  id: number; a: number; b: number;
  pts: { x: number; y: number }[]; cum: number[]; len: number;
  crossing: number;            // crossing id or -1
  town: boolean;
}
export interface RailLine { faction: Faction; pts: { x: number; y: number }[]; len: number; stopS: number; signalS: number; crossingS: number; dir: 1 | -1 }

export interface Bay { x: number; y: number; a: number; occ: number }

export type SiteKind = 'source' | 'railhead' | 'dump' | 'hospital' | 'mortar' | 'ccp' | 'motorpool';
export interface SiteDef {
  key: string; kind: SiteKind; name: string; faction: Faction;
  x: number; y: number; node: string; place: string;
  inv?: Partial<Stock>; want?: Partial<Stock>;
  bays?: [number, number, number][]; parks?: [number, number, number][];
  beds?: number; staff?: number; teams?: number; crewAt?: [number, number];
}
export interface SquadDef {
  key: string; name: string; faction: Faction; place: string; n: number; kind: 'rifle';
  order: 'hold' | 'reserve'; dump: string; ccp: string; sector: string; away?: number;
}
export interface VehicleDef {
  name: string; kind: VehicleKind; faction: Faction; home: string;
  start?: { node: string; to: string; cargo: Partial<Stock>; wearLeft?: number };
}

export interface GameMap {
  seed: number; name: string; W: number; H: number;
  terrain: Uint8Array; variant: Uint8Array;
  buildings: Building[]; props: Prop[];
  landmarks: Landmark[];
  nodes: RoadNode[]; edges: RoadEdge[];
  rails: RailLine[];
  crossingDefs: { key: string; name: string; edge: number; kind: 'bridge' | 'level'; place: string; rail: number }[];
  labels: { name: string; x: number; y: number; size: number }[];
  setup: { sites: SiteDef[]; squads: SquadDef[]; vehicles: VehicleDef[] };
  start: { x: number; y: number; zoom: number };
  riverX: (y: number) => number;
}

// ---------------------------------------------------------------- runtime entities

export type RefKind = 'soldier' | 'squad' | 'vehicle' | 'train' | 'site' | 'place' | 'crossing' | 'line';
export interface Ref { k: RefKind; id: number }
export interface Hist { t: number; text: string; refs?: Ref[] }

export type Role = 'nco' | 'rifle' | 'lmg' | 'medic' | 'bearer' | 'mortar' | 'signaller' | 'driver' | 'porter' | 'orderly';
export type Status = 'fit' | 'light' | 'serious' | 'dead';
export type Where = 'field' | 'vehicle' | 'ccp' | 'intake' | 'bed' | 'pool' | 'train' | 'evacuated' | 'grave';
export type Act =
  | 'watch' | 'move' | 'run' | 'aim' | 'fire' | 'cover' | 'reload' | 'aid' | 'rest' | 'down' | 'walkwounded'
  | 'carry' | 'carried' | 'runner' | 'crew' | 'wait' | 'withdraw' | 'none';

export interface Soldier {
  id: number; name: string; rank: string; faction: Faction; squad: number; homeSquad: number; role: Role;
  x: number; y: number; px: number; py: number; face: number;
  status: Status; stabilised: boolean; bleed: number; woundT: number;
  where: Where; whereId: number;
  act: Act; actT: number;
  ammo: number; mag: number;
  supp: number; nerve: number; skill: number;
  path: number[] | null; pathI: number;
  goalT: number;               // goal tile (-1 none)
  slot: number;                // claimed tile (-1 none)
  think: number; target: number; boundLeft: number; pauseT: number;
  lastFire: number; lastMove: number;
  task: null | { type: 'aid' | 'runner' | 'bearer' | 'join'; id: number; phase: number };
  carry: number;
  hist: Hist[];
  kills: number;
}

export interface Order { type: 'hold' | 'attack' | 'withdraw' | 'reserve' | 'relieve'; place: number; reason: string; t: number; other: number }
export interface Known { id: number; x: number; y: number; t: number }
export interface Squad {
  id: number; name: string; faction: Faction; kind: 'rifle' | 'mortar' | 'bearers' | 'signals';
  members: number[]; nominal: number;
  order: Order; at: number;
  posture: 'holding' | 'advancing' | 'withdrawing' | 'resting' | 'moving' | 'pinned' | 'engaged';
  cx: number; cy: number; tx: number; ty: number;
  cohesion: number; fatigue: number;
  reserveAmmo: number; dump: number; ccp: number; sector: string;
  known: Known[]; contactT: number; lastLossT: number; losses: number[];
  impractical: string; note: string;
  runner: number; supportT: number; slotT: number; arrived: boolean; storesT: number; hungry: boolean;
  march: number[] | null;
  hist: Hist[];
  mortarSite: number;
  dug: number; digAcc: number; // fieldworks: 0 open ground .. 1 fully dug in
}

export type VehicleKind = 'lorry' | 'ambulance' | 'carrier' | 'recovery' | 'engineer';
export type JobType = 'deliver' | 'evac' | 'replace' | 'recover' | 'repair' | 'return';
export interface Job {
  type: JobType; from: number; to: number; manifest: Stock;
  phase: 'toPickup' | 'loading' | 'toDest' | 'unloading' | 'working' | 'return';
  target: number;              // vehicle id (recover) / crossing id (repair)
  created: number; eta0: number; note: string;
}
export type VState = 'idle' | 'driving' | 'manoeuvre' | 'loading' | 'unloading' | 'queued' | 'waiting' | 'disabled' | 'working' | 'refuelling';
export interface Vehicle {
  id: number; name: string; kind: VehicleKind; faction: Faction; home: number;
  x: number; y: number; px: number; py: number; ang: number; pang: number;
  state: VState; waitReason: string; waitRef: Ref | null; waitSince: number;
  route: { e: number; d: 1 | -1 }[]; ri: number; s: number; speed: number;
  atSite: number; bay: number; bayKind: 0 | 1 | 2; // 0 none, 1 bay, 2 park
  mx: number; my: number; ma: number; mThen: VState; resume: VState;
  destNode: number; destSite: number;
  job: Job | null;
  cargo: Stock; passengers: number[]; capW: number; seats: number;
  fuel: number; cond: number; wearLeft: number;
  lock: number; committed: number; epoch: number;
  eta: number; timer: number; work: number;
  hist: Hist[]; odo: number; trips: number;
  crew: number[]; crewOut: boolean; // driver and mate; out of the cab while there is work to do on foot
}

export interface Train {
  id: number; name: string; faction: Faction;
  s: number; speed: number; x: number; y: number; px: number; py: number;
  state: 'offmap' | 'inbound' | 'held' | 'unloading' | 'outbound';
  cargo: Stock; passengers: number[]; wagons: { cargo: Cargo | 'troops' | 'loco'; load: number; cap: number }[];
  timer: number; trip: number; hist: Hist[]; unloadAcc: number; bell: number;
}

export interface Ward { sid: number; prog: number; need: number }
export interface Team { a: number; b: number; state: 'idle' | 'out' | 'back' | 'return'; patient: number }
export interface Mission { x: number; y: number; rounds: number; by: number; place: number; t: number; kind: 'support' | 'harass' | 'counter' }
export interface Receipt { t: number; cargo: Cargo; qty: number; via: Ref | null; from: number }

export interface Site {
  id: number; key: string; kind: SiteKind; name: string; faction: Faction;
  x: number; y: number; node: number; place: number;
  inv: Stock; reserved: Stock; want: Stock;
  bays: Bay[]; parks: Bay[]; bayQueue: number[];
  receipts: Receipt[]; hist: Hist[];
  shortNote: string; noVehicleT: number; activity: number; // activity: last time something physically happened (for animation)
  // hospital
  beds: number; staff: number; intake: number[]; wards: Ward[]; pool: number[]; medAcc: number; admitT: number; fullT: number; strained: boolean;
  // ccp
  waiting: number[]; teams: Team[];
  // mortar
  squad: number; missions: Mission[]; mstate: 'idle' | 'laying' | 'loading' | 'waiting-ammo'; mtimer: number; fired: number; lastFireT: number; dryT: number; harassT: number;
  cx: number; cy: number;
  fix: number; // mortar: how well the enemy has located this pit by sound (0..1)
}

export interface Crossing {
  id: number; key: string; name: string; edge: number; kind: 'bridge' | 'level'; place: number; rail: number;
  state: 'open' | 'blocked' | 'damaged' | 'closed';
  holder: number; queue: number[];
  blockedBy: number; since: number; knownT: number; told: boolean; estClear: number; crew: number; work: number;
  hist: Hist[];
}

export type WeatherKind = 'clear' | 'overcast' | 'rain' | 'fog';
export interface Weather { kind: WeatherKind; until: number; wet: number; light: number; vis: number; phase: 'day' | 'dusk' | 'night' | 'dawn'; hist: Hist[] }
/** A field telephone line from a faction's exchange to a forward position. */
export interface PhoneLine {
  id: number; faction: Faction; name: string; sector: string; pts: { x: number; y: number }[];
  cut: null | { x: number; y: number; t: number; cause: string }; crewOut: boolean; work: number; note: string; cuts: number; hist: Hist[];
}
export interface FireRequest { at: number; site: number; mission: Mission; by: number }

export interface Txn {
  id: number; t: number; cargo: Cargo; qty: number;
  from: Ref | null; to: Ref | null; via: Ref | null; note: string; open: boolean;
}

export interface Shell { x0: number; y0: number; x1: number; y1: number; t0: number; t1: number; faction: Faction; site: number; by: number }

export interface GameEvent {
  id: number; t: number; type: string; text: string; x: number; y: number;
  place: number; refs: Ref[]; imp: 1 | 2 | 3; faction: -1 | Faction;
}

/** Transient presentation cues. The simulation writes them and never reads them back. */
export interface Fx {
  type: 'shot' | 'launch' | 'impact' | 'bell' | 'whistle' | 'dust' | 'horn' | 'clank' | 'engine';
  x: number; y: number; x2?: number; y2?: number; hit?: boolean; faction?: number; heavy?: boolean; t: number; n: number;
}

export const refEq = (a: Ref | null, b: Ref | null) => !!a && !!b && a.k === b.k && a.id === b.id;

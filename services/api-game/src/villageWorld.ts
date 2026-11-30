import type {
  Assignment,
  GateState,
  Perception,
  Sighting,
  VillagePlace,
  WorldNpc,
  WorldPlayer,
  WorldSync,
  WorldView,
} from "./villageTypes.js";

export type AttendanceSlot = Pick<Assignment, "id" | "npc" | "place" | "from" | "to" | "label">;

const PERCEPTION_TTL_MS = 30_000;
const SIGHTING_TTL_MS = 30 * 60_000;
const MAX_SIGHTINGS = 8;
const WORLD_TTL_MS = 12 * 3_600_000;
const MAX_GAP_HOURS = 1.5;
const MIN_OBSERVED_HOURS = 0.05;

interface AttendanceAccumulator {
  assignment: string;
  npc: string;
  place: string;
  from: number;
  to: number;
  label: string;
  observed: number;
  present: number;
}

export interface AttendanceMeasure {
  assignment: string;
  npc: string;
  place: string;
  from: number;
  to: number;
  label: string;
  observedHours: number;
  presentHours: number;
  share: number;
}

interface PlayerWorld {
  hour: number | null;
  isNight: boolean | null;
  gate: GateState | null;
  places: Map<string, VillagePlace>;
  npcs: Map<string, WorldNpc>;
  player: WorldPlayer | null;
  perceptions: Map<string, { perception: Perception; at: number }>;
  sightings: Map<string, Map<string, Sighting>>;
  lastHour: number | null;
  attendance: Map<string, AttendanceAccumulator>;
  updatedAt: number;
}

const worlds = new Map<string, PlayerWorld>();

function purgeStale(now: number): void {
  for (const [userId, world] of worlds) {
    if (now - world.updatedAt > WORLD_TTL_MS) worlds.delete(userId);
  }
}

function worldOf(userId: string, now: number): PlayerWorld {
  let world = worlds.get(userId);
  if (!world) {
    purgeStale(now);
    world = {
      hour: null,
      isNight: null,
      gate: null,
      places: new Map(),
      npcs: new Map(),
      player: null,
      perceptions: new Map(),
      sightings: new Map(),
      lastHour: null,
      attendance: new Map(),
      updatedAt: now,
    };
    worlds.set(userId, world);
  }
  return world;
}

function samePlaces(current: Map<string, VillagePlace>, next: VillagePlace[]): boolean {
  if (current.size !== next.length) return false;
  for (const p of next) {
    const c = current.get(p.id);
    if (!c || c.name !== p.name || c.kind !== p.kind || c.zone !== p.zone || c.tags.join("|") !== p.tags.join("|")) return false;
  }
  return true;
}

export function applyWorldSync(userId: string, sync: WorldSync, now: number = Date.now()): { placesChanged: boolean } {
  const world = worldOf(userId, now);
  world.updatedAt = now;
  if (sync.hour !== null) world.hour = sync.hour;
  if (sync.isNight !== null) world.isNight = sync.isNight;
  if (sync.gate !== null) world.gate = sync.gate;
  let placesChanged = false;
  if (sync.places !== null && !samePlaces(world.places, sync.places)) {
    world.places = new Map(sync.places.map((p) => [p.id, p]));
    placesChanged = true;
  }
  if (sync.player !== null) world.player = sync.player;
  if (sync.npcs !== null) {
    world.npcs = new Map(sync.npcs.map((n) => [n.id, n]));
    recordSightings(world, now);
  }
  if (sync.perception !== null) world.perceptions.set(sync.perception.npc, { perception: sync.perception, at: now });
  return { placesChanged };
}

function recordSightings(world: PlayerWorld, now: number): void {
  for (const npc of world.npcs.values()) {
    if (!npc.around) continue;
    let seen = world.sightings.get(npc.id);
    if (!seen) {
      seen = new Map();
      world.sightings.set(npc.id, seen);
    }
    for (const a of npc.around) {
      if (!a.view && !a.voice) continue;
      const other = a.id === "player" ? world.player : world.npcs.get(a.id);
      seen.set(a.id, { who: a.id, place: other?.place ?? null, zone: other?.zone ?? null, at: now });
    }
    for (const [id, s] of seen) if (now - s.at > SIGHTING_TTL_MS) seen.delete(id);
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function toMeasure(acc: AttendanceAccumulator): AttendanceMeasure {
  return {
    assignment: acc.assignment,
    npc: acc.npc,
    place: acc.place,
    from: acc.from,
    to: acc.to,
    label: acc.label,
    observedHours: round2(acc.observed),
    presentHours: round2(acc.present),
    share: acc.observed > 0 ? round2(acc.present / acc.observed) : 0,
  };
}

function flush(world: PlayerWorld, over: (acc: AttendanceAccumulator) => boolean): AttendanceMeasure[] {
  const out: AttendanceMeasure[] = [];
  for (const [id, acc] of world.attendance) {
    if (!over(acc)) continue;
    world.attendance.delete(id);
    if (acc.observed >= MIN_OBSERVED_HOURS) out.push(toMeasure(acc));
  }
  return out;
}

function credit(world: PlayerWorld, assignments: AttendanceSlot[], start: number, end: number): void {
  for (const a of assignments) {
    const overlap = Math.min(end, a.to) - Math.max(start, a.from);
    if (overlap <= 0) continue;
    const npc = world.npcs.get(a.npc);
    if (!npc || !npc.alive) continue;
    let acc = world.attendance.get(a.id);
    if (!acc) {
      acc = { assignment: a.id, npc: a.npc, place: a.place, from: a.from, to: a.to, label: a.label, observed: 0, present: 0 };
      world.attendance.set(a.id, acc);
    }
    acc.observed += overlap;
    if (npc.place === a.place) acc.present += overlap;
  }
}

export function trackAttendance(userId: string, assignments: AttendanceSlot[]): AttendanceMeasure[] {
  const world = worlds.get(userId);
  if (!world || world.hour === null) return [];
  const hour = world.hour;
  const prev = world.lastHour;
  world.lastHour = hour;
  const active = new Set(assignments.map((a) => a.id));
  const done = flush(world, (acc) => !active.has(acc.assignment));
  if (prev === null) return done;
  const wrapped = hour < prev;
  const elapsed = wrapped ? 24 - prev + hour : hour - prev;
  const continuous = elapsed > 0 && elapsed <= MAX_GAP_HOURS;
  if (wrapped) {
    if (continuous) credit(world, assignments, prev, 24);
    done.push(...flush(world, () => true));
    if (continuous) credit(world, assignments, 0, hour);
  } else if (continuous) {
    credit(world, assignments, prev, hour);
  }
  done.push(...flush(world, (acc) => hour >= acc.to));
  return done;
}

export function closeAttendance(userId: string): AttendanceMeasure[] {
  const world = worlds.get(userId);
  return world ? flush(world, () => true) : [];
}

export function clearAttendance(userId: string): void {
  const world = worlds.get(userId);
  if (!world) return;
  world.attendance.clear();
  world.lastHour = null;
}

export function worldView(userId: string, npcId: string | null, now: number = Date.now()): WorldView {
  const world = worlds.get(userId);
  if (!world) return { hour: null, isNight: null, gate: null, places: [], npcs: [], player: null, perception: null, sightings: [] };
  const seen = npcId ? world.perceptions.get(npcId) : undefined;
  const sightings = npcId ? [...(world.sightings.get(npcId)?.values() ?? [])].sort((a, b) => b.at - a.at).slice(0, MAX_SIGHTINGS) : [];
  return {
    hour: world.hour,
    isNight: world.isNight,
    gate: world.gate,
    places: [...world.places.values()],
    npcs: [...world.npcs.values()],
    player: world.player,
    perception: seen && now - seen.at <= PERCEPTION_TTL_MS ? seen.perception : null,
    sightings,
  };
}

export function hasWorld(userId: string): boolean {
  return worlds.has(userId);
}

export function resetWorlds(): void {
  worlds.clear();
}

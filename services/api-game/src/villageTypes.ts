export const DEFAULT_VILLAGE_ID = "nidalheim";

export interface VillageInfo {
  id: string;
  name: string;
  lore: string;
  customs: string;
}

export interface VillageRole {
  id: string;
  villageId: string;
  label: string;
  description: string;
  givesMissions: boolean;
  reportsDaily: boolean;
}

export interface Villager {
  id: string;
  villageId: string;
  name: string;
  role: string;
  reportsTo: string | null;
  persona: string;
  home: string | null;
}

export interface VillageDirectory {
  village: VillageInfo;
  roles: VillageRole[];
  villagers: Villager[];
}

export interface VillagePlace {
  id: string;
  name: string;
  kind: string;
  zone: string;
  tags: string[];
}

export const GATE_STATES = ["open", "closed", "opening", "closing", "none"] as const;
export type GateState = (typeof GATE_STATES)[number];
export type GateDecision = "open" | "closed";

export const NPC_ACTIVITIES = ["work", "sleep", "moving", "talking", "combat", "idle"] as const;
export type NpcActivity = (typeof NPC_ACTIVITIES)[number];

export const GATE_CONTROL_TAG = "gate_control";

export interface Around {
  id: string;
  distance: number | null;
  view: boolean;
  voice: boolean;
}

export interface WorldNpc {
  id: string;
  place: string | null;
  zone: string | null;
  activity: NpcActivity;
  alive: boolean;
  around: Around[] | null;
}

export interface Sighting {
  who: string;
  place: string | null;
  zone: string | null;
  at: number;
}

export interface WorldPlayer {
  place: string | null;
  zone: string | null;
  hears: Witness[] | null;
  audible: Witness[] | null;
}

export interface Perception {
  npc: string;
  sees: Array<{ who: string; distance: number | null }>;
  nearby: Array<{ place: string; distance: number | null }>;
  reachable: string[];
  blocked: Array<{ place: string; reason: string }>;
}

export interface WorldSync {
  hour: number | null;
  isNight: boolean | null;
  gate: GateState | null;
  places: VillagePlace[] | null;
  npcs: WorldNpc[] | null;
  player: WorldPlayer | null;
  perception: Perception | null;
}

export type AssignmentSource = "seed" | "llm";

export interface Assignment {
  id: string;
  npc: string;
  place: string;
  from: number;
  to: number;
  label: string;
  issuedBy: string | null;
  source: AssignmentSource;
}

export interface Instruction {
  id: string;
  issuedBy: string;
  targetNpc: string | null;
  targetRole: string | null;
  text: string;
  source: AssignmentSource;
  createdAt: Date;
}

export interface VillageMessage {
  id: string;
  from: string;
  to: string;
  text: string;
  day: number;
  createdAt: Date;
  handledAt: Date | null;
}

export interface VillageFact {
  id: string;
  npc: string;
  kind: string;
  payload: Record<string, unknown>;
  day: number;
  createdAt: Date;
}

export interface JournalNote {
  npc: string;
  day: number;
  text: string;
  createdAt: Date;
}

export interface VillageStateRow {
  day: number;
  gate: GateDecision | null;
  revision: number;
}

export const SCENE_EVENT_KINDS = ["gate_approach", "gate_contact", "gate_crossed", "gate_operated", "sighted", "encounter", "relief"] as const;
export const QUIET_EVENT_KINDS = ["near"] as const;
export const VILLAGE_EVENT_KINDS = ["day_started", "night_started", "villager_attacked", "npc_killed", "reached", "seize_ended", ...QUIET_EVENT_KINDS, ...SCENE_EVENT_KINDS] as const;
export type VillageEventKind = (typeof VILLAGE_EVENT_KINDS)[number];
export type SceneEventKind = (typeof SCENE_EVENT_KINDS)[number];
export const PLAYER_ID = "player";
const MAX_WITNESSES = 8;
const MAX_AROUND = 32;

export interface Witness {
  id: string;
  distance: number | null;
}

export interface FiredReflex {
  npc: string;
  id: string;
}

export interface VillageEvent {
  kind: VillageEventKind;
  npc: string | null;
  params: Record<string, unknown>;
  witnesses?: Witness[];
  fired?: FiredReflex[];
  quiet?: boolean;
}

const MAX_FIRED = 8;

function parseFired(raw: unknown): FiredReflex[] {
  if (!Array.isArray(raw)) return [];
  const out: FiredReflex[] = [];
  for (const entry of raw) {
    const r = asDict(entry);
    const npc = r ? asId(r.npc) : null;
    const id = r ? asId(r.id) : null;
    if (npc && id) out.push({ npc, id });
  }
  return out.slice(0, MAX_FIRED);
}

export function isQuietEvent(kind: VillageEventKind): boolean {
  return (QUIET_EVENT_KINDS as readonly string[]).includes(kind);
}

export function isSceneEvent(kind: VillageEventKind): kind is SceneEventKind {
  return (SCENE_EVENT_KINDS as readonly string[]).includes(kind);
}

export interface VillageStatePayload {
  type: "village_state";
  revision: number;
  day: number;
  village: { id: string; name: string };
  npcs: Array<{
    id: string;
    displayName: string;
    role: string;
    roleLabel: string;
    reportsTo: string | null;
    home: string | null;
  }>;
  assignments: Array<{ id: string; npc: string; place: string; from: number; to: number; label: string }>;
  gate: GateDecision | null;
}

export interface VillageSnapshot {
  village: VillageInfo;
  roles: VillageRole[];
  villagers: Villager[];
  state: VillageStateRow;
  assignments: Assignment[];
  instructions: Instruction[];
  messages: VillageMessage[];
  facts: VillageFact[];
}

export interface WorldView {
  hour: number | null;
  isNight: boolean | null;
  gate: GateState | null;
  places: VillagePlace[];
  npcs: WorldNpc[];
  player: WorldPlayer | null;
  perception: Perception | null;
  sightings: Sighting[];
}

export interface Errand {
  villageId: string;
  to: string | null;
  text: string | null;
  place: string | null;
  mode: "wait" | "approach" | "search";
  at: number;
}

export interface Trial {
  name: string;
  objective: string;
}

export interface Traveller {
  recognized: boolean;
  trials: Trial[];
  /** Ce que d'autres PNJ (`giver`) attendent de lui et ne lui ont pas encore dit. */
  errands?: { giver: string; name: string }[];
  /** Les malades de Sigrid, le dernier mal de chacun : alite chez elle, ou gueri grace au voyageur. */
  patients?: { npc: string; illness: string; healed: boolean }[];
}

export interface VillageView {
  snapshot: VillageSnapshot;
  self: Villager;
  role: VillageRole;
  superior: Villager | null;
  subordinates: Villager[];
  others: Villager[];
  world: WorldView;
  journal: JournalNote[];
  errand: Errand | null;
  traveller: Traveller | null;
}

export interface VillageMembership {
  villageId: string;
  npcId: string;
  role: string;
  givesMissions: boolean;
  missionKey: string;
}

type Dict = Record<string, unknown>;

export function lowerKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(lowerKeys);
  if (value && typeof value === "object") {
    const out: Dict = {};
    for (const [k, v] of Object.entries(value as Dict)) out[k.toLowerCase()] = lowerKeys(v);
    return out;
  }
  return value;
}

export function asDict(value: unknown): Dict | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Dict) : null;
}

export function asId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function asDistance(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

function parsePlaces(raw: unknown): VillagePlace[] | null {
  if (!Array.isArray(raw)) return null;
  const out: VillagePlace[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const p = asDict(entry);
    const id = asId(p?.id);
    if (!p || !id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: asId(p.name) ?? "",
      kind: asId(p.kind) ?? "post",
      zone: asId(p.zone) ?? "",
      tags: Array.isArray(p.tags) ? p.tags.filter((t): t is string => typeof t === "string" && t.trim() !== "").map((t) => t.trim()) : [],
    });
  }
  return out;
}

function parseNpcs(raw: unknown): WorldNpc[] | null {
  if (!Array.isArray(raw)) return null;
  const out: WorldNpc[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const n = asDict(entry);
    const id = asId(n?.id);
    if (!n || !id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      place: asId(n.place),
      zone: asId(n.zone),
      activity: isOneOf(NPC_ACTIVITIES, n.activity) ? n.activity : "idle",
      alive: n.alive !== false,
      around: parseAround(n.around),
    });
  }
  return out;
}

function parseAround(raw: unknown): Around[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Around[] = [];
  for (const entry of raw.slice(0, MAX_AROUND)) {
    const a = asDict(entry);
    const id = asId(a?.id);
    if (!a || !id || out.some((x) => x.id === id)) continue;
    out.push({ id, distance: asDistance(a.distance), view: a.view === true, voice: a.voice === true });
  }
  return out;
}

function parsePerception(raw: unknown, fallbackNpc: string | null): Perception | null {
  const p = asDict(raw);
  if (!p) return null;
  const npc = asId(p.npc) ?? fallbackNpc;
  if (!npc) return null;
  const sees: Perception["sees"] = [];
  for (const entry of Array.isArray(p.sees) ? p.sees : []) {
    const who = asId(asDict(entry)?.who);
    if (who) sees.push({ who, distance: asDistance(asDict(entry)?.distance) });
  }
  const nearby: Perception["nearby"] = [];
  for (const entry of Array.isArray(p.nearby) ? p.nearby : []) {
    const place = asId(asDict(entry)?.place);
    if (place) nearby.push({ place, distance: asDistance(asDict(entry)?.distance) });
  }
  const reachable = (Array.isArray(p.reachable) ? p.reachable : []).map(asId).filter((x): x is string => x !== null);
  const blocked: Perception["blocked"] = [];
  for (const entry of Array.isArray(p.blocked) ? p.blocked : []) {
    const place = asId(asDict(entry)?.place);
    if (place) blocked.push({ place, reason: asId(asDict(entry)?.reason) ?? "no_path" });
  }
  return { npc, sees, nearby, reachable, blocked };
}

export function parseWorldSync(raw: unknown, addressedNpc: string | null = null): WorldSync | null {
  const r = asDict(lowerKeys(raw));
  if (!r || r.type !== "world_sync") return null;
  const hour = typeof r.hour === "number" && Number.isFinite(r.hour) && r.hour >= 0 && r.hour <= 24 ? r.hour % 24 : null;
  const player = asDict(r.player);
  return {
    hour,
    isNight: typeof r.isnight === "boolean" ? r.isnight : null,
    gate: isOneOf(GATE_STATES, r.gate) ? r.gate : null,
    places: parsePlaces(r.places),
    npcs: parseNpcs(r.npcs),
    player: player
      ? { place: asId(player.place), zone: asId(player.zone), hears: parseWitnesses(player.hears), audible: parseWitnesses(player.audible) }
      : null,
    perception: parsePerception(r.perception, addressedNpc),
  };
}

function parseWitnesses(raw: unknown): Witness[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Witness[] = [];
  for (const entry of raw.slice(0, MAX_WITNESSES * 2)) {
    const id = asId(asDict(entry)?.id);
    if (id && !out.some((w) => w.id === id)) out.push({ id, distance: asDistance(asDict(entry)?.distance) });
  }
  return out;
}

function plainParams(raw: unknown): Record<string, unknown> {
  const dict = asDict(raw);
  if (!dict) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(dict)) {
    if (typeof v === "string" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

export function parseVillageEvent(raw: unknown): VillageEvent | null {
  const r = asDict(lowerKeys(raw));
  if (!r || r.type !== "village_event") return null;
  if (!isOneOf(VILLAGE_EVENT_KINDS, r.kind)) return null;
  const event: VillageEvent = { kind: r.kind, npc: asId(r.npc), params: plainParams(r.params) };
  const witnesses = parseWitnesses(r.witnesses)?.slice(0, MAX_WITNESSES) ?? [];
  if (witnesses.length) event.witnesses = witnesses;
  const fired = parseFired(r.reflexes);
  if (fired.length) event.fired = fired;
  if (r.quiet === true) event.quiet = true;
  return event;
}

export function statePayload(snapshot: Pick<VillageSnapshot, "village" | "roles" | "villagers" | "state" | "assignments">): VillageStatePayload {
  return {
    type: "village_state",
    revision: snapshot.state.revision,
    day: snapshot.state.day,
    village: { id: snapshot.village.id, name: snapshot.village.name },
    npcs: snapshot.villagers.map((v) => ({
      id: v.id,
      displayName: v.name,
      role: v.role,
      roleLabel: snapshot.roles.find((r) => r.id === v.role)?.label ?? v.role,
      reportsTo: v.reportsTo,
      home: v.home,
    })),
    assignments: snapshot.assignments.map((a) => ({ id: a.id, npc: a.npc, place: a.place, from: a.from, to: a.to, label: a.label })),
    gate: snapshot.state.gate,
  };
}

const VILLAGE_TAG = "village:";

/**
 * Ce qu'un habitant peut savoir du monde : les lieux de son village. Un lieu d'un autre village que Nidalheim porte le tag
 * « village:<id> ». La porte et les zones que le jeu decrit sont celles de Nidalheim : ailleurs, elles ne veulent rien dire.
 */
export function worldOfVillage(world: WorldView, villageId: string): WorldView {
  const villageOf = (place: VillagePlace): string =>
    place.tags.find((t) => t.toLowerCase().startsWith(VILLAGE_TAG))?.slice(VILLAGE_TAG.length).toLowerCase() ?? DEFAULT_VILLAGE_ID;
  const places = world.places.filter((p) => villageOf(p) === villageId);
  if (villageId === DEFAULT_VILLAGE_ID) return { ...world, places };
  return {
    ...world,
    gate: null,
    places: places.map((p) => ({ ...p, zone: "" })),
    npcs: world.npcs.map((n) => ({ ...n, zone: null })),
    player: world.player && { ...world.player, zone: null },
    sightings: world.sightings.map((s) => ({ ...s, zone: null })),
  };
}

export function viewFrom(snapshot: VillageSnapshot, npcId: string, world: WorldView, journal: JournalNote[]): VillageView | null {
  const self = snapshot.villagers.find((v) => v.id === npcId);
  const role = snapshot.roles.find((r) => r.id === self?.role);
  if (!self || !role) return null;
  const superior = self.reportsTo ? snapshot.villagers.find((v) => v.id === self.reportsTo) ?? null : null;
  const subordinates = snapshot.villagers.filter((v) => v.reportsTo === self.id);
  const others = snapshot.villagers.filter((v) => v.id !== self.id && v.id !== superior?.id && v.reportsTo !== self.id);
  return { snapshot, self, role, superior, subordinates, others, world, journal, errand: null, traveller: null };
}

export function depthOf(villagers: Villager[], villager: Villager): number {
  const seen = new Set([villager.id]);
  let current = villager;
  let depth = 0;
  while (current.reportsTo) {
    const next = villagers.find((v) => v.id === current.reportsTo);
    if (!next || seen.has(next.id)) break;
    seen.add(next.id);
    current = next;
    depth++;
  }
  return depth;
}

import { AsyncLocalStorage } from "node:async_hooks";
import type WebSocket from "ws";
import type { MissionState } from "./missionState.js";
import { getNpc } from "./npcStore.js";
import {
  addLine,
  currentRouting,
  prepareSpeech,
  sceneFor,
  sceneSection,
  speak,
  speakPrepared,
  VOYAGEUR,
  type PreparedSpeech,
  type SceneLine,
} from "./villageConversation.js";
import { runDecision, type DecisionDeps, type DecisionKind } from "./villageDecision.js";
import { pendingMessages, zoneName } from "./villagePrompt.js";
import { pushToUser, registerVillageSocket, sendToSocket, unregisterVillageSocket, villageSocketCount } from "./villagePush.js";
import {
  REFLEX_TTL_MS,
  bindSubject,
  clearReflexes,
  describeReflex,
  reflexesOf,
  reflexesPayload,
  setReflexes,
  takeReflex,
  watchSignature,
  type Reflex,
  type ReflexSpec,
} from "./villageReflexes.js";
import { aroundOf, hearersOf, listens, reaches, sensed } from "./villageSenses.js";
import {
  bumpState,
  ensureState,
  insertFact,
  insertInstruction,
  insertJournal,
  insertMessage,
  listAssignments,
  listFacts,
  listInstructions,
  listJournal,
  listMessages,
  loadDirectories,
  loadRoleOverrides,
  markMessagesHandled,
  removeAssignment,
  replaceAssignment,
  resetForUser,
  revokeInstruction,
  setRoleOverride,
  type StatePatch,
} from "./villageStore.js";
import {
  DEFAULT_VILLAGE_ID,
  PLAYER_ID,
  depthOf,
  isQuietEvent,
  isSceneEvent,
  parseVillageEvent,
  parseWorldSync,
  statePayload,
  viewFrom,
  worldOfVillage,
  type Errand,
  type Traveller,
  type GateDecision,
  type VillageDirectory,
  type VillageEvent,
  type VillageMembership,
  type VillageSnapshot,
  type VillageStatePayload,
  type VillageView,
  type SceneEventKind,
  type Villager,
  type Witness,
  type WorldView,
} from "./villageTypes.js";
import { personName, type ReflexAction, type SeizeSide, type VillageVerb } from "./villageVerbs.js";
import { applyWorldSync, clearAttendance, closeAttendance, trackAttendance, worldView, type AttendanceMeasure } from "./villageWorld.js";

const HISTORY_DAYS = 2;
// shortcut: au-dela de 40 notes les plus anciennes ne sont plus relues, les resumer si des joueurs y arrivent.
const JOURNAL_NOTES = 40;
const MAX_PENDING_JOBS = 24;
const DEFAULT_DAILY_CAP = 240;
const MAX_SCENE_DECIDERS = 6;
const MAX_ANTICIPATORS = 3;
const ANTICIPATION_MIN_INTERVAL_MS = 20_000;
const MAX_SCENE_TURNS = 8;
const DEFAULT_SCENE_GATHER_MS = 2500;
const DEFAULT_SPEECH_MS_PER_CHAR = 50;
const MAX_SPEECH_PAUSE_MS = 12_000;

interface Relief {
  place: string;
  arriving: string;
  relieved: string;
}

interface SceneContext {
  present: string[];
  sight: Map<string, Witness[]>;
  spoken: { lines: number };
  turns: SceneTurn[];
  epoch: number;
  relief?: Relief;
}

interface SceneTurn {
  id: string;
  spokenBy: string[];
}

interface GatheredScene {
  epoch: number;
  kind: SceneEventKind;
  side: string | null;
  state: string | null;
  from: string | null;
  place?: string;
  reacted: Set<string>;
  subjects: string[];
  witnesses: Map<string, number | null>;
}

const ERRAND_TTL_MS = 20 * 60_000;
const MAX_FAILED_ERRANDS = 2;
const FAILED_ERRAND_MEMORY_MS = 10 * 60_000;
const ERRAND_FAILURES: Record<string, string> = {
  gate_closed: "la grande porte est fermee entre toi et ce but",
  no_path: "aucun chemin praticable n'y mene d'ici",
  gone: "tu ne le trouves plus",
  timeout: "tu as marche longtemps sans y parvenir",
};
const errands = new Map<string, Map<string, Errand>>();
const failedErrands = new Map<string, { count: number; at: number }>();
const travellerMissions = new Map<string, MissionState>();
const delivering = new Set<string>();

function errandOf(userId: string, npcId: string, now: number = Date.now()): Errand | null {
  const errand = errands.get(userId)?.get(npcId) ?? null;
  if (errand && now - errand.at > ERRAND_TTL_MS) {
    errands.get(userId)?.delete(npcId);
    return null;
  }
  return errand;
}

function setErrand(userId: string, npcId: string, errand: Errand): void {
  let mine = errands.get(userId);
  if (!mine) {
    mine = new Map();
    errands.set(userId, mine);
  }
  mine.set(npcId, errand);
}

function planErrand(userId: string, npcId: string, next: Errand): void {
  const current = errandOf(userId, npcId);
  const same = current !== null && current.to !== null && current.to === next.to;
  if (same && next.mode === "wait" && current.mode !== "wait") {
    setErrand(userId, npcId, { ...current, text: next.text ?? current.text });
    return;
  }
  setErrand(userId, npcId, same && !next.text ? { ...next, text: current.text } : next);
}

function clearErrand(userId: string, npcId: string, only: Errand | null = null): void {
  const mine = errands.get(userId);
  if (mine && (!only || mine.get(npcId) === only)) mine.delete(npcId);
}

const gathering = new Map<string, { scene: GatheredScene; timer: ReturnType<typeof setTimeout>; flushed: Promise<void>; flush: () => void }>();
const sceneEpochs = new Map<string, number>();

function sceneEpoch(userId: string): number {
  return sceneEpochs.get(userId) ?? 0;
}

function dropScenes(userId: string): void {
  sceneEpochs.set(userId, sceneEpoch(userId) + 1);
  for (const [key, entry] of gathering) {
    if (!key.startsWith(`${userId}|`)) continue;
    clearTimeout(entry.timer);
    entry.flush();
    gathering.delete(key);
  }
}

interface ScenePrompt {
  lines: string[];
  context: SceneContext | null;
  heard?: SceneLine[];
}

interface QueuedJob {
  job: () => Promise<void>;
  urgent: boolean;
  life: number;
}

interface UserQueue {
  jobs: QueuedJob[];
  idle: Promise<void>;
}

type Lane = "live" | "notes" | "prepare";

interface Watch {
  signature: string;
  at: number;
  running: boolean;
  consumed: boolean;
}

const lastStates = new Map<string, VillageStatePayload>();
const queues: Record<Lane, Map<string, UserQueue>> = { live: new Map(), notes: new Map(), prepare: new Map() };
const watches = new Map<string, Watch>();
const preparedVoices = new Map<string, PreparedSpeech>();
const voicePreparations = new Set<Promise<void>>();
const noteEpochs = new Map<string, number>();
// Chaque remise a zero ouvre une nouvelle vie du village. Un travail garde celle ou il est ne :
// ce qui a ete pense dans une vie passee ne laisse rien dans la suivante.
const lives = new Map<string, number>();
const jobLife = new AsyncLocalStorage<number>();
const floors = new Map<string, Promise<void>>();
const stateChains = new Map<string, Promise<void>>();
const budgets = new Map<string, { day: number; calls: number; warned: boolean }>();
let decisionDeps: DecisionDeps = {};

export function setVillageDecisionDeps(deps: DecisionDeps | null): void {
  decisionDeps = deps ?? {};
}

export function resetVillageService(): void {
  for (const { timer, flush } of gathering.values()) {
    clearTimeout(timer);
    flush();
  }
  gathering.clear();
  sceneEpochs.clear();
  lastStates.clear();
  queues.live.clear();
  queues.notes.clear();
  queues.prepare.clear();
  watches.clear();
  preparedVoices.clear();
  voicePreparations.clear();
  clearReflexes();
  noteEpochs.clear();
  lives.clear();
  floors.clear();
  stateChains.clear();
  budgets.clear();
  errands.clear();
  delivering.clear();
  failedErrands.clear();
  travellerMissions.clear();
  decisionDeps = {};
}

function inStateOrder<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const previous = stateChains.get(userId) ?? Promise.resolve();
  const run = previous.then(work);
  const settled = run.then(
    () => {},
    () => {},
  );
  stateChains.set(userId, settled);
  void settled.then(() => {
    if (stateChains.get(userId) === settled) stateChains.delete(userId);
  });
  return run;
}

export function decisionsEnabled(): boolean {
  return process.env.VILLAGE_DECISIONS !== "0";
}

export function reflexesEnabled(): boolean {
  return process.env.VILLAGE_REFLEXES !== "0";
}

function dailyCap(): number {
  const raw = process.env.VILLAGE_DECISIONS_PER_DAY;
  const value = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : DEFAULT_DAILY_CAP;
}

function fail(scope: string, err: unknown): void {
  console.error(`[village] ${scope}:`, (err as Error)?.message ?? err);
}

function spendBudget(userId: string, day: number): boolean {
  let budget = budgets.get(userId);
  if (!budget || budget.day !== day) {
    budget = { day, calls: 0, warned: false };
    budgets.set(userId, budget);
  }
  if (budget.calls >= dailyCap()) {
    if (!budget.warned) {
      budget.warned = true;
      console.warn(`[village ${userId}] plafond d'appels atteint pour le jour ${day} (${dailyCap()})`);
    }
    return false;
  }
  budget.calls++;
  return true;
}

function lifeOf(userId: string): number {
  return lives.get(userId) ?? 0;
}

function outlived(userId: string): boolean {
  const born = jobLife.getStore();
  return born !== undefined && born !== lifeOf(userId);
}

function enqueue(userId: string, job: () => Promise<void>, options: { force?: boolean; lane?: Lane; urgent?: boolean } = {}): boolean {
  const lane = queues[options.lane ?? "live"];
  const existing = lane.get(userId);
  if (existing && !options.force && existing.jobs.length >= MAX_PENDING_JOBS) {
    console.warn(`[village ${userId}] file d'attente pleine, travail ignore`);
    return false;
  }
  const queue: UserQueue = existing ?? { jobs: [], idle: Promise.resolve() };
  const queued: QueuedJob = { job, urgent: options.urgent === true, life: lifeOf(userId) };
  const before = queued.urgent ? queue.jobs.findIndex((j) => !j.urgent) : -1;
  if (before < 0) queue.jobs.push(queued);
  else queue.jobs.splice(before, 0, queued);
  if (!existing) {
    lane.set(userId, queue);
    queue.idle = drain(userId, lane, queue);
  }
  return true;
}

async function drain(userId: string, lane: Map<string, UserQueue>, queue: UserQueue): Promise<void> {
  await Promise.resolve();
  for (;;) {
    const next = queue.jobs.shift();
    if (!next) {
      if (lane.get(userId) === queue) lane.delete(userId);
      return;
    }
    if (next.life !== lifeOf(userId)) continue;
    try {
      await jobLife.run(next.life, next.job);
    } catch (err) {
      fail(`travail en file (${userId})`, err);
    }
  }
}

export async function whenVillageIdle(userId: string): Promise<void> {
  const prefix = `${userId}|`;
  await Promise.all([...gathering.entries()].filter(([key]) => key.startsWith(prefix)).map(([, entry]) => entry.flushed));
  await laneIdle(userId, "live");
  await laneIdle(userId, "notes");
  await laneIdle(userId, "prepare");
  await Promise.all([...voicePreparations]);
  await floorOf(userId);
}

function laneIdle(userId: string, lane: Lane): Promise<void> {
  return queues[lane].get(userId)?.idle ?? Promise.resolve();
}

function effectiveVillagers(directory: VillageDirectory, overrides: Map<string, string>): Villager[] {
  return directory.villagers.map((v) => {
    const role = overrides.get(v.id);
    return role && directory.roles.some((r) => r.id === role) ? { ...v, role } : v;
  });
}

export async function resolveMembership(userId: string, npcId: string): Promise<VillageMembership | null> {
  try {
    const directories = await loadDirectories();
    const villageId = directories.villageOfNpc.get(npcId);
    const directory = villageId ? directories.byVillage.get(villageId) : undefined;
    if (!villageId || !directory) return null;
    let overrides = new Map<string, string>();
    try {
      overrides = await loadRoleOverrides(userId);
    } catch (err) {
      fail(`metiers du joueur ${userId}`, err);
    }
    const self = effectiveVillagers(directory, overrides).find((v) => v.id === npcId);
    const role = directory.roles.find((r) => r.id === self?.role);
    if (!self || !role) return null;
    return {
      villageId,
      npcId,
      role: role.id,
      givesMissions: role.givesMissions,
      missionKey: role.givesMissions ? `village:${villageId}:role:${role.id}` : npcId,
    };
  } catch (err) {
    fail(`appartenance de ${npcId}`, err);
    return null;
  }
}

/** Jour, porte et presences sont ceux de Nidalheim ; les habitants et les horaires sont ceux de tous les villages. */
export async function buildStatePayload(userId: string): Promise<VillageStatePayload | null> {
  const { byVillage } = await loadDirectories();
  if (!byVillage.has(DEFAULT_VILLAGE_ID)) return null;
  const overrides = await loadRoleOverrides(userId);
  const payloads = await Promise.all(
    [...byVillage.values()].map(async (directory) => {
      const state = await ensureState(userId, directory.village.id);
      const assignments = await listAssignments(userId, directory.village.id);
      return statePayload({ village: directory.village, roles: directory.roles, villagers: effectiveVillagers(directory, overrides), state, assignments });
    }),
  );
  const main = payloads.find((p) => p.village.id === DEFAULT_VILLAGE_ID)!;
  lastStates.set(userId, main);
  return { ...main, npcs: payloads.flatMap((p) => p.npcs), assignments: payloads.flatMap((p) => p.assignments) };
}

export async function loadSnapshot(userId: string, villageId: string): Promise<VillageSnapshot | null> {
  const directory = (await loadDirectories()).byVillage.get(villageId);
  if (!directory) return null;
  const state = await ensureState(userId, villageId);
  const sinceDay = Math.max(1, state.day - HISTORY_DAYS + 1);
  const [overrides, assignments, instructions, messages, facts] = await Promise.all([
    loadRoleOverrides(userId),
    listAssignments(userId, villageId),
    listInstructions(userId, villageId),
    listMessages(userId, villageId, sinceDay),
    listFacts(userId, villageId, sinceDay),
  ]);
  return {
    village: directory.village,
    roles: directory.roles,
    villagers: effectiveVillagers(directory, overrides),
    state,
    assignments,
    instructions,
    messages,
    facts,
  };
}

async function viewOf(userId: string, villageId: string, npcId: string): Promise<VillageView | null> {
  const [snapshot, journal] = await Promise.all([loadSnapshot(userId, villageId), listJournal(userId, villageId, npcId, JOURNAL_NOTES)]);
  const view = snapshot ? viewFrom(snapshot, npcId, worldOfVillage(worldView(userId, npcId), villageId), journal) : null;
  // L'epreuve, les malades et les services que le voyageur connait sont ceux de Nidalheim.
  const traveller = villageId === DEFAULT_VILLAGE_ID ? travellerOf(userId) : null;
  return view ? { ...view, errand: errandOf(userId, npcId), traveller } : null;
}

function travellerOf(userId: string): Traveller | null {
  const missions = travellerMissions.get(userId);
  if (!missions) return null;
  const all = missions.all();
  const errands = all.flatMap((m) => (m.giver && !m.started && !m.completed ? [{ giver: m.giver, name: m.name }] : []));
  const patients = new Map(all.flatMap((m) => (m.patient ? [[m.patient, { npc: m.patient, illness: m.objectiveDescription.trim(), healed: m.completed }] as const] : [])));
  return {
    recognized: all.some((m) => m.completed),
    trials: all.filter((m) => !m.giver).map((m) => ({ name: m.name, objective: m.objectiveDescription.trim() })),
    ...(errands.length ? { errands } : {}),
    ...(patients.size ? { patients: [...patients.values()] } : {}),
  };
}

export async function loadVillageView(userId: string, member: VillageMembership | null): Promise<VillageView | null> {
  if (!member) return null;
  try {
    return await viewOf(userId, member.villageId, member.npcId);
  } catch (err) {
    fail(`contexte de ${member.npcId} indisponible`, err);
    return null;
  }
}

function notifyChanged(userId: string, villageId: string, patch: StatePatch = {}): Promise<void> {
  return inStateOrder(userId, async () => {
    await bumpState(userId, villageId, patch);
    if (patch.nextDay) {
      for (const other of (await loadDirectories()).byVillage.keys()) if (other !== villageId) await bumpState(userId, other, { nextDay: true });
    }
    const payload = await buildStatePayload(userId);
    if (payload) pushToUser(userId, payload);
  });
}

export async function onTextConnected(userId: string, ws: WebSocket, missions: MissionState | null = null): Promise<void> {
  registerVillageSocket(userId, ws);
  if (missions) travellerMissions.set(userId, missions);
  try {
    await inStateOrder(userId, async () => {
      const payload = await buildStatePayload(userId);
      if (payload) sendToSocket(ws, payload);
    });
  } catch (err) {
    fail(`etat du village pour ${userId}`, err);
  }
}

export function onTextClosed(userId: string, ws: WebSocket): void {
  unregisterVillageSocket(userId, ws);
  if (villageSocketCount(userId) > 0) return;
  lastStates.delete(userId);
  travellerMissions.delete(userId);
  dropReflexes(userId);
  dropScenes(userId);
}

async function recordAttendance(userId: string, villageId: string, measures: AttendanceMeasure[], day: number): Promise<void> {
  for (const m of measures) {
    const { npc, ...payload } = m;
    try {
      await insertFact(userId, villageId, npc, "attendance", payload, day);
    } catch (err) {
      fail(`fait attendance de ${npc}`, err);
    }
  }
}

export function handleWorldSync(userId: string, npcId: string, raw: unknown): boolean {
  const sync = parseWorldSync(raw, npcId);
  if (!sync) return false;
  const { placesChanged } = applyWorldSync(userId, sync);
  if (placesChanged) console.log(`[village ${userId}] registre des lieux recu (${sync.places?.length ?? 0})`);
  const state = lastStates.get(userId);
  if (state) {
    const done = trackAttendance(userId, state.assignments);
    if (done.length) void recordAttendance(userId, state.village.id, done, state.day);
  }
  deliverErrands(userId);
  scheduleAnticipation(userId);
  return true;
}

function deliverErrands(userId: string): void {
  const mine = errands.get(userId);
  if (!mine) return;
  const world = worldView(userId, null);
  for (const [npcId, errand] of [...mine]) {
    const to = errand.to;
    const text = errand.text;
    const key = `${userId}|${npcId}`;
    if (!to || !text || errand.mode === "search" || delivering.has(key) || errandOf(userId, npcId) !== errand) continue;
    if (!sensed(world, npcId, to)?.voice || !listens(world, to) || !listens(world, npcId)) continue;
    delivering.add(key);
    enqueue(userId, async () => {
      try {
        if (errandOf(userId, npcId) !== errand) return;
        const view = await viewOf(userId, errand.villageId, npcId);
        if (!view) return;
        await floorOf(userId);
        await sayAloud(userId, view, to, text, null, false, true);
        clearErrand(userId, npcId, errand);
      } finally {
        delivering.delete(key);
      }
    });
  }
}

function isAlive(world: WorldView, npcId: string): boolean {
  return world.npcs.find((n) => n.id === npcId)?.alive !== false;
}

function playerHears(userId: string, npcId: string): boolean {
  const hears = worldView(userId, null).player?.hears;
  return !hears || hears.some((h) => h.id === npcId);
}

function playerHearsVoice(userId: string, npcId: string): boolean {
  const player = worldView(userId, null).player;
  const audible = player?.audible ?? player?.hears;
  return !audible || audible.some((h) => h.id === npcId);
}

function sceneRef(id: string): string {
  return id === PLAYER_ID ? VOYAGEUR : id;
}

function presentVillagers(userId: string, self: string, scene: SceneContext | null): string[] {
  const ids = scene ? scene.present : [self, ...(currentRouting(userId)?.hearers.map((h) => h.id) ?? [])];
  return [...new Set(ids.filter((id) => id !== PLAYER_ID))];
}

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function speechMs(text: string): number {
  return Math.min(MAX_SPEECH_PAUSE_MS, text.length * envNumber("VILLAGE_SPEECH_MS_PER_CHAR", DEFAULT_SPEECH_MS_PER_CHAR));
}

// Le temps qu'une replique met a etre dite. La decision suivante se prepare pendant qu'on l'entend ;
// rien d'audible ni de visible ne commence avant qu'elle soit finie.
function holdFloor(userId: string, text: string): void {
  const ms = speechMs(text);
  if (ms <= 0) return;
  const held = new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });
  floors.set(userId, held);
  void held.then(() => {
    if (floors.get(userId) === held) floors.delete(userId);
  });
}

function floorOf(userId: string): Promise<void> {
  return floors.get(userId) ?? Promise.resolve();
}

const PERCEIVED_VERBS: ReadonlySet<string> = new Set(["say_to", "say_aloud", "approach", "go_to", "set_gate", "seize"]);

function speechHearers(userId: string, self: string, loud: boolean, scene: SceneContext | null): string[] {
  const heard = hearersOf(worldView(userId, null), self, loud);
  if (!heard) return presentVillagers(userId, self, scene);
  return [self, ...heard.map((a) => a.id).filter((id) => id !== PLAYER_ID)];
}

function playerCatches(userId: string, self: string, loud: boolean): boolean {
  const reach = sensed(worldView(userId, null), self, PLAYER_ID);
  if (reach === undefined || !loud) return playerHears(userId, self);
  return reach !== null && reaches(reach, true);
}

async function sayAloud(
  userId: string,
  view: VillageView,
  to: string | null,
  text: string,
  scene: SceneContext | null,
  loud = false,
  message = false,
  reflex: { speech: PreparedSpeech | null } | null = null,
): Promise<void> {
  if (outlived(userId) || (scene && scene.epoch !== sceneEpoch(userId))) return;
  const self = view.self.id;
  const hearers = speechHearers(userId, self, loud, scene);
  const voiced = playerHearsVoice(userId, self);
  const gesture = (): void => {
    if (!reflex) pushToUser(userId, { type: "village_act", act: "speak", npc: self, who: to ?? "", ms: speechMs(text), loud });
  };
  if (!voiced) gesture();
  const npc = voiced ? await getNpc(self) : null;
  const subtitled = playerCatches(userId, self, loud);
  const replayed = npc !== null && !!reflex?.speech && (await speakPrepared(userId, npc, reflex.speech, text, subtitled));
  const said =
    npc === null || replayed
      ? text
      : await speak(
          userId,
          npc,
          async (write) => {
            gesture();
            write(text);
            return text;
          },
          subtitled,
        );
  if (!said) return;
  addLine(userId, { speaker: self, to: to ? sceneRef(to) : null, text: said, hearers, storedFor: null });
  if (voiced) holdFloor(userId, said);
  const heard = to !== null && to !== PLAYER_ID && hearers.includes(to);
  if (heard) {
    if (errandOf(userId, self)?.to === to) clearErrand(userId, self);
    if (message) await insertMessage(userId, view.snapshot.village.id, self, to, said, view.snapshot.state.day);
  }
  if (!scene) {
    if (to !== null && heard && decisionsEnabled()) startTalk(userId, view.snapshot.village.id, self, to, hearers);
    return;
  }
  scene.spoken.lines++;
  if (!to || to === PLAYER_ID || !hearers.includes(to)) return;
  const turn = scene.turns.find((t) => t.id === to);
  if (turn) {
    if (!turn.spokenBy.includes(view.self.name)) turn.spokenBy.push(view.self.name);
  } else {
    scene.turns.push({ id: to, spokenBy: [view.self.name] });
  }
}

function seize(userId: string, view: VillageView, who: string, side: SeizeSide | undefined, scene: SceneContext | null, reflexSeenBy: string[] | null = null): void {
  const self = view.self.id;
  if (!reflexSeenBy) pushToUser(userId, { type: "village_act", act: "seize", npc: self, who, ...(side ? { side } : {}) });
  addLine(userId, {
    speaker: self,
    to: sceneRef(who),
    text: `saisit ${personName(view, who)} et ${side === "exterieur" ? "l'emmene hors du village" : side === "village" ? "l'emmene dans le village" : "l'eloigne de la grande porte"}`,
    hearers: reflexSeenBy ?? presentVillagers(userId, self, scene),
    storedFor: null,
    act: true,
  });
}

async function executeVerbs(
  userId: string,
  view: VillageView,
  verbs: VillageVerb[],
  scene: SceneContext | null = null,
  replaceReflexes = false,
): Promise<{ changed: boolean; gate?: GateDecision; told: string[] }> {
  const villageId = view.snapshot.village.id;
  const day = view.snapshot.state.day;
  const self = view.self.id;
  const told: string[] = [];
  const prepared: ReflexSpec[] = [];
  let changed = false;
  let gate: GateDecision | undefined;
  for (const v of verbs) {
    try {
      if (PERCEIVED_VERBS.has(v.verb)) await floorOf(userId);
      if (outlived(userId)) break;
      if (v.verb === "say_to") {
        const world = worldView(userId, null);
        const reach = sensed(world, self, v.to);
        if (reach === undefined) {
          await insertMessage(userId, villageId, self, v.to, v.text, day);
          told.push(v.to);
        } else if (reach?.voice && listens(world, v.to)) {
          await sayAloud(userId, view, v.to, v.text, scene, false, true);
          told.push(v.to);
        } else {
          planErrand(userId, self, { villageId, to: v.to, text: v.text, place: null, mode: "wait", at: Date.now() });
        }
      } else if (v.verb === "approach") {
        planErrand(userId, self, { villageId, to: v.who, text: v.text, place: null, mode: "approach", at: Date.now() });
        pushToUser(userId, { type: "village_act", act: "approach", npc: self, who: v.who });
      } else if (v.verb === "go_to") {
        planErrand(userId, self, { villageId, to: v.who, text: v.text, place: v.place, mode: "search", at: Date.now() });
        pushToUser(userId, { type: "village_act", act: "go", npc: self, place: v.place });
      } else if (v.verb === "assign") {
        await replaceAssignment(userId, villageId, { npc: v.npc, place: v.place, from: v.from, to: v.to, label: v.label, issuedBy: self });
        changed = true;
      } else if (v.verb === "unassign") {
        if ((await removeAssignment(userId, villageId, v.assignment)) > 0) changed = true;
      } else if (v.verb === "set_role") {
        await setRoleOverride(userId, v.npc, v.role);
        changed = true;
      } else if (v.verb === "instruct") {
        await insertInstruction(userId, villageId, { issuedBy: self, targetNpc: v.targetNpc, targetRole: v.targetRole, text: v.text });
      } else if (v.verb === "revoke_instruction") {
        await revokeInstruction(userId, villageId, v.id, self);
      } else if (v.verb === "set_gate") {
        gate = v.state;
        changed = true;
        pushToUser(userId, { type: "village_act", act: "gate", npc: self, state: v.state });
      } else if (v.verb === "say_aloud") {
        await sayAloud(userId, view, v.to, v.text, scene, v.loud);
      } else if (v.verb === "seize") {
        seize(userId, view, v.who, v.side, scene);
      } else if (v.verb === "reflex") {
        prepared.push({ on: v.on, who: v.who, side: v.side, alone: v.alone, then: v.then });
      } else {
        await insertJournal(userId, villageId, self, day, v.text);
      }
      const detail =
        v.verb === "say_aloud"
          ? ` (a ${v.to ?? "tous"}${v.loud ? ", en criant" : ""}) : ${v.text}`
          : v.verb === "say_to"
            ? ` ${v.to} : ${v.text}`
            : v.verb === "approach"
              ? ` ${v.who}`
              : v.verb === "go_to"
                ? ` ${v.place}${v.who ? ` (cherche ${v.who})` : ""}`
                : v.verb === "seize"
                  ? ` ${v.who}`
                  : v.verb === "set_gate"
                    ? ` ${v.state}`
                    : v.verb === "reflex"
                      ? ` : ${describeReflex(v, namingOf(view))}`
                      : "";
      console.log(`[village ${userId}] ${self} -> ${v.verb}${detail}`);
    } catch (err) {
      fail(`execution de ${v.verb} pour ${self}`, err);
    }
  }
  if (prepared.length || replaceReflexes) armReflexes(userId, view, prepared, replaceReflexes);
  return { changed, gate, told };
}

function namingOf(view: VillageView): { person: (id: string) => string; place: (id: string) => string } {
  return {
    person: (id) => personName(view, id),
    place: (id) => view.world.places.find((p) => p.id === id)?.name || id,
  };
}

function voiceKey(reflex: Reflex, index: number): string {
  return `${reflex.id}|${index}`;
}

function forgetVoices(reflex: Reflex): void {
  reflex.then.forEach((_, index) => preparedVoices.delete(voiceKey(reflex, index)));
}

function prepareVoices(userId: string, reflex: Reflex): void {
  reflex.then.forEach((action, index) => {
    if (action.verb !== "say_aloud") return;
    const text = action.text;
    const job = (async () => {
      const speech = await prepareSpeech(userId, await getNpc(reflex.npc), text);
      if (speech && reflexesOf(userId, reflex.npc).includes(reflex)) preparedVoices.set(voiceKey(reflex, index), speech);
    })()
      .catch((err) => fail(`voix du reflexe de ${reflex.npc}`, err))
      .finally(() => voicePreparations.delete(job));
    voicePreparations.add(job);
  });
}

function armReflexes(userId: string, view: VillageView, specs: ReflexSpec[], replace: boolean): void {
  const self = view.self.id;
  const { list, added, dropped } = setReflexes(userId, self, specs, replace);
  dropped.forEach(forgetVoices);
  pushToUser(userId, reflexesPayload(self, list, speechMs));
  for (const reflex of added) prepareVoices(userId, reflex);
}

function dropReflexes(userId: string): void {
  clearReflexes(userId).forEach(forgetVoices);
  for (const key of [...watches.keys()]) if (key.startsWith(`${userId}|`)) watches.delete(key);
}

async function playReflex(userId: string, villageId: string, reflex: Reflex, subject: string, seenBy: string[]): Promise<void> {
  const voices = reflex.then.map((_, index) => preparedVoices.get(voiceKey(reflex, index)) ?? null);
  forgetVoices(reflex);
  const view = await viewOf(userId, villageId, reflex.npc);
  if (!view) return;
  const self = reflex.npc;
  console.log(`[village ${userId}] ${self} -> reflexe : ${describeReflex(reflex, namingOf(view))}`);
  const actions = reflex.then.map((action, index) => ({ action: bindSubject(action, subject), voice: voices[index] }));
  const spoken = actions.filter((a): a is { action: Extract<ReflexAction, { verb: "say_aloud" }>; voice: PreparedSpeech | null } => a.action.verb === "say_aloud");
  for (const { action } of actions) {
    try {
      if (action.verb === "seize") seize(userId, view, action.who, action.side, null, seenBy);
      else if (action.verb === "approach") planErrand(userId, self, { villageId, to: action.who, text: action.text, place: null, mode: "approach", at: Date.now() });
      else if (action.verb === "go_to") planErrand(userId, self, { villageId, to: action.who, text: action.text, place: action.place, mode: "search", at: Date.now() });
      else if (action.verb === "set_gate") await notifyChanged(userId, villageId, { gate: action.state });
    } catch (err) {
      fail(`reflexe ${action.verb} de ${self}`, err);
    }
  }
  for (const { action, voice } of spoken) {
    try {
      await sayAloud(userId, view, action.to, action.text, null, action.loud, false, { speech: voice });
    } catch (err) {
      fail(`parole du reflexe de ${self}`, err);
    }
  }
}

function applyFired(userId: string, villageId: string, event: VillageEvent): void {
  const subject = event.npc ?? PLAYER_ID;
  const seenBy = (event.witnesses ?? []).map((w) => w.id).filter((id) => id !== PLAYER_ID);
  for (const fired of event.fired ?? []) {
    const reflex = takeReflex(userId, fired.npc, fired.id);
    const watch = watches.get(`${userId}|${fired.npc}`);
    if (watch) watch.consumed = true;
    if (!reflex) continue;
    void playReflex(userId, villageId, reflex, subject, [...new Set([fired.npc, ...seenBy])]).catch((err) => fail(`reflexe de ${fired.npc}`, err));
  }
}

function scheduleAnticipation(userId: string): void {
  const state = lastStates.get(userId);
  if (!state || !reflexesEnabled() || !decisionsEnabled()) return;
  const world = worldView(userId, null);
  const traveller = travellerOf(userId);
  const now = Date.now();
  const due: Array<{ id: string; signature: string; distance: number }> = [];
  for (const npc of world.npcs) {
    const signature = watchSignature(world, npc.id, traveller);
    if (signature === null || !state.npcs.some((v) => v.id === npc.id)) continue;
    const watch = watches.get(`${userId}|${npc.id}`);
    if (watch && (watch.running || now - watch.at < envNumber("VILLAGE_ANTICIPATION_MIN_MS", ANTICIPATION_MIN_INTERVAL_MS))) continue;
    if (watch && watch.signature === signature && !watch.consumed && now - watch.at <= REFLEX_TTL_MS / 2) continue;
    due.push({ id: npc.id, signature, distance: sensed(world, npc.id, PLAYER_ID)?.distance ?? Infinity });
  }
  if (!due.length) return;
  const chosen = due.sort((a, b) => a.distance - b.distance).slice(0, MAX_ANTICIPATORS);
  for (const c of chosen) watches.set(`${userId}|${c.id}`, { signature: c.signature, at: now, running: true, consumed: false });
  const villageId = state.village.id;
  const epoch = sceneEpoch(userId);
  enqueue(
    userId,
    async () => {
      for (const c of chosen) {
        try {
          if (epoch === sceneEpoch(userId)) await anticipate(userId, villageId, c.id);
        } catch (err) {
          fail(`preparation de ${c.id}`, err);
        } finally {
          const watch = watches.get(`${userId}|${c.id}`);
          if (watch) {
            watch.running = false;
            watch.at = Date.now();
          }
        }
      }
    },
    { lane: "prepare" },
  );
}

async function anticipate(userId: string, villageId: string, npcId: string): Promise<void> {
  const view = await viewOf(userId, villageId, npcId);
  if (!view || watchSignature(view.world, npcId, view.traveller) === null) return;
  const naming = namingOf(view);
  const lines = ["EN CE MOMENT : le voyageur est en vue. Il ne se passe rien d'autre pour l'instant."];
  const mine = reflexesOf(userId, npcId);
  if (mine.length) lines.push("TES REFLEXES ACTUELS :", ...mine.map((r) => `- ${describeReflex(r, naming)}`));
  const others: string[] = [];
  for (const near of aroundOf(view.world, npcId) ?? []) {
    if (near.id === PLAYER_ID || !(near.view || near.voice)) continue;
    for (const r of reflexesOf(userId, near.id)) others.push(`- ${personName(view, near.id)} : ${describeReflex(r, naming)}`);
  }
  if (others.length) lines.push("CE QUE LES AUTRES ONT PREVU (vous montez la garde ensemble, tu le sais) :", ...others);
  await decide(userId, villageId, npcId, "anticipate", {}, { lines, context: null });
}

async function decide(
  userId: string,
  villageId: string,
  npcId: string,
  kind: DecisionKind,
  exchange: { userText?: string; npcReply?: string } = {},
  scene: ScenePrompt | null = null,
): Promise<string[]> {
  if (outlived(userId)) return [];
  const base = await viewOf(userId, villageId, npcId);
  if (!base) return [];
  const view = scene?.context ? withSight(base, scene.context.sight.get(npcId) ?? []) : base;
  const pending = pendingMessages(view).map((m) => m.id);
  const day = view.snapshot.state.day;
  const sceneLines = scene ? [...scene.lines, ...sceneSection(view, scene.heard ?? sceneFor(userId, npcId), [])] : undefined;
  const result = await runDecision({ kind, view, ...exchange, scene: sceneLines }, { ...decisionDeps, spend: () => spendBudget(userId, day) });
  if (outlived(userId)) return [];
  const outcome = await executeVerbs(userId, view, result.verbs, scene?.context ?? null, kind === "anticipate" && result.answered);
  const weighsMessages = kind === "day" || kind === "night_decision" || (kind === "turn" && view.subordinates.length === 0);
  if (weighsMessages && result.answered) await markMessagesHandled(userId, pending);
  if (outcome.changed) await notifyChanged(userId, villageId, outcome.gate !== undefined ? { gate: outcome.gate } : {});
  return outcome.told;
}

async function decideAtMoment(userId: string, villageId: string, npcId: string, kind: DecisionKind): Promise<string[]> {
  try {
    return await decide(userId, villageId, npcId, kind);
  } catch (err) {
    fail(`decision de ${npcId} (${kind})`, err);
    return [];
  }
}

async function runDayMoment(userId: string, villageId: string): Promise<void> {
  const snapshot = await loadSnapshot(userId, villageId);
  if (!snapshot) return;
  const world = worldView(userId, null);
  const leaders = snapshot.villagers
    .filter((v) => isAlive(world, v.id) && snapshot.villagers.some((s) => s.reportsTo === v.id))
    .sort((a, b) => depthOf(snapshot.villagers, a) - depthOf(snapshot.villagers, b));
  for (const leader of leaders) await decideAtMoment(userId, villageId, leader.id, "day");
}

async function runNightMoment(userId: string, villageId: string): Promise<void> {
  const snapshot = await loadSnapshot(userId, villageId);
  if (!snapshot) return;
  const world = worldView(userId, null);
  const villagers = snapshot.villagers;
  const reporters = villagers
    .filter((v) => isAlive(world, v.id) && v.reportsTo !== null && snapshot.roles.find((r) => r.id === v.role)?.reportsDaily === true)
    .sort((a, b) => depthOf(villagers, b) - depthOf(villagers, a));
  for (const reporter of reporters) await decideAtMoment(userId, villageId, reporter.id, "night_report");
  const leaders = villagers
    .filter((v) => isAlive(world, v.id) && villagers.some((s) => s.reportsTo === v.id))
    .sort((a, b) => depthOf(villagers, a) - depthOf(villagers, b));
  for (const leader of leaders) await decideAtMoment(userId, villageId, leader.id, "night_decision");
}

function withSight(view: VillageView, sees: Witness[]): VillageView {
  const perception = { npc: view.self.id, sees: sees.map((s) => ({ who: s.id, distance: s.distance })), nearby: [], reachable: [], blocked: [] };
  return { ...view, world: { ...view.world, perception } };
}

async function decideInScene(userId: string, villageId: string, npcId: string, lines: string[], scene: SceneContext): Promise<void> {
  if (scene.epoch !== sceneEpoch(userId)) return;
  try {
    await decide(userId, villageId, npcId, "scene", {}, { lines, context: scene });
  } catch (err) {
    fail(`scene de ${npcId}`, err);
  }
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function nameIn(snapshot: VillageSnapshot, id: string): string {
  return id === PLAYER_ID ? "le voyageur" : snapshot.villagers.find((v) => v.id === id)?.name ?? id;
}

function dutyOf(snapshot: VillageSnapshot, world: WorldView, id: string, self: string, side: string | null): string | null {
  if (id === PLAYER_ID || world.hour === null) return null;
  const hour = world.hour;
  const you = id === self;
  const name = nameIn(snapshot, id);
  const slot = snapshot.assignments.find((a) => a.npc === id && a.from <= hour && hour < a.to);
  if (!slot) return you ? "Tu n'es de service nulle part en ce moment." : `${name} n'est de service nulle part en ce moment.`;
  const place = world.places.find((p) => p.id === slot.place);
  const across = acrossGate(place, side);
  const work = `a ce travail : ${slot.label} (${place?.name || slot.place}).`;
  const duty = you ? `Ton planning t'appelle en ce moment ${work}` : `Le planning de ${name} l'appelle en ce moment ${work}`;
  if (!across) return duty;
  const beyond = `Ce lieu est ${place?.zone === "exterieur" ? "dehors" : "dans le village"}, de l'autre cote de la grande porte`;
  if (world.gate === "open") return `${duty} ${beyond}.`;
  return you
    ? `${duty} ${beyond}, qui est fermee : tu n'y es pas, et tu ne pourras l'atteindre qu'une fois la porte ouverte.`
    : `${duty} ${beyond}, qui est fermee : ${name} n'y est pas, et ne pourra l'atteindre qu'une fois la porte ouverte.`;
}

function acrossGate(place: WorldView["places"][number] | undefined, side: string | null): boolean {
  return side !== null && !!place?.zone && (place.zone === "exterieur") !== (side === "exterieur");
}

function homewardOf(snapshot: VillageSnapshot, world: WorldView, id: string, self: string, side: string | null): string | null {
  const hour = world.hour;
  if (id === PLAYER_ID || hour === null || snapshot.assignments.some((a) => a.npc === id && a.from <= hour && hour < a.to)) return null;
  const homeId = snapshot.villagers.find((v) => v.id === id)?.home;
  const home = world.places.find((p) => p.id === homeId);
  if (!home || !acrossGate(home, side)) return null;
  const where = `${home.zone === "exterieur" ? "dehors" : "dans le village"}, de l'autre cote de la grande porte${world.gate === "open" ? "" : ", qui est fermee"}`;
  return id === self ? `Tu as fini ton service, et ta maison est ${where}.` : `${nameIn(snapshot, id)} a fini son service, et sa maison est ${where}.`;
}

function crossingOf(snapshot: VillageSnapshot, world: WorldView, id: string, self: string): string | null {
  const hour = world.hour;
  if (id === PLAYER_ID || hour === null) return null;
  const side = world.npcs.find((n) => n.id === id)?.zone ?? null;
  const slot = snapshot.assignments.find((a) => a.npc === id && a.from <= hour && hour < a.to);
  if (!slot) return homewardOf(snapshot, world, id, self, side);
  return acrossGate(world.places.find((p) => p.id === slot.place), side) ? dutyOf(snapshot, world, id, self, side) : null;
}

function joinNames(names: string[]): string {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} et ${names[names.length - 1]}`;
}

const CONTACT_GATE: Record<string, string> = {
  opening: " entrouverte, qui s'ouvre",
  closing: " entrouverte, qui se referme",
};

const SEIZE_ENDINGS: Record<string, (who: string) => string> = {
  escaped: (who) => `tu n'as pas pu rattraper ${who} pour le saisir`,
  gate_closed: (who) => `tu as retenu ${who} devant la grande porte, mais elle ne s'est pas ouverte, et tu as du le lacher`,
};

type GateSceneKind = Exclude<SceneEventKind, "encounter" | "sighted" | "relief">;

const GATE_FORMS: Record<GateSceneKind, { s2: string; p2: string; s3: string; p3: string }> = {
  gate_approach: {
    s2: "arrives de l'exterieur et t'approches de la grande porte",
    p2: "arrivez de l'exterieur et vous approchez de la grande porte",
    s3: "arrive de l'exterieur et s'approche de la grande porte",
    p3: "arrivent de l'exterieur et s'approchent de la grande porte",
  },
  gate_contact: {
    s2: "te tiens contre la grande porte",
    p2: "vous tenez contre la grande porte",
    s3: "se tient contre la grande porte",
    p3: "se tiennent contre la grande porte",
  },
  gate_crossed: {
    s2: "viens de franchir la grande porte",
    p2: "venez de franchir la grande porte",
    s3: "vient de franchir la grande porte",
    p3: "viennent de franchir la grande porte",
  },
  gate_operated: {
    s2: "tournes le treuil de la grande porte",
    p2: "tournez le treuil de la grande porte",
    s3: "tourne le treuil de la grande porte",
    p3: "tournent le treuil de la grande porte",
  },
};

function formatDistance(distance: number | null): string {
  return distance === null ? "" : ` (a ${Math.round(distance)} m)`;
}

function gateFact(snapshot: VillageSnapshot, world: WorldView, scene: GatheredScene, self: string): string {
  const forms = GATE_FORMS[scene.kind as GateSceneKind];
  const outside = scene.side === "exterieur";
  const others = scene.subjects.filter((id) => id !== self).map((id) => nameIn(snapshot, id));
  const you = scene.subjects.includes(self);
  const sentence = you
    ? others.length
      ? `${joinNames(others)} et toi, vous ${forms.p2}`
      : `Tu ${forms.s2}`
    : `${joinNames(others)} ${others.length > 1 ? forms.p3 : forms.s3}`;
  const where =
    scene.kind === "gate_contact"
      ? `${CONTACT_GATE[scene.state ?? ""] ?? " fermee"}, du cote ${outside ? "de l'exterieur" : "du village"}`
      : scene.kind === "gate_crossed"
        ? `, ${outside ? "du village vers l'exterieur" : "de l'exterieur vers le village"}`
        : scene.kind === "gate_operated" && scene.state
          ? `, et elle ${scene.state === "open" ? "s'ouvre" : "se ferme"}`
          : "";
  const duties = scene.subjects.map((id) => homewardOf(snapshot, world, id, self, scene.side) ?? dutyOf(snapshot, world, id, self, scene.side));
  const crossings = [...scene.witnesses.keys()].filter((id) => !scene.subjects.includes(id)).map((id) => crossingOf(snapshot, world, id, self));
  return [`EN CE MOMENT : ${capitalized(sentence)}${where}.`, ...[...duties, ...crossings].filter((d): d is string => d !== null)].join(" ");
}

function sightedFact(snapshot: VillageSnapshot, scene: GatheredScene, self: string): string {
  const seen = scene.subjects.filter((id) => id !== self).map((id) => nameIn(snapshot, id));
  const where = zoneName(scene.side);
  const before = zoneName(scene.from);
  const lines = [`EN CE MOMENT : tu apercois ${joinNames(seen)}${where ? `, ${where}` : ""}.`];
  if (before) lines.push(`Aux dernieres nouvelles, ${seen.length > 1 ? "ils etaient" : "il etait"} ${before}.`);
  return lines.join(" ");
}

function reliefFact(snapshot: VillageSnapshot, world: WorldView, relief: Relief, self: string): string | null {
  const post = world.places.find((p) => p.id === relief.place)?.name || relief.place;
  if (self === relief.arriving) {
    return `Tu viens relever ${nameIn(snapshot, relief.relieved)} a ce poste (${post}) : son service ici se termine, le tien commence.`;
  }
  if (self === relief.relieved) {
    return `${nameIn(snapshot, relief.arriving)} vient te relever a ce poste (${post}) : ton service ici se termine, le sien commence.`;
  }
  return null;
}

function encounterFact(snapshot: VillageSnapshot, world: WorldView, npcId: string, scene: SceneContext): string {
  const sees = scene.sight.get(npcId) ?? [];
  const around = sees.filter((s) => s.id !== PLAYER_ID).map((s) => `${nameIn(snapshot, s.id)}${formatDistance(s.distance)}`);
  const lines = [`EN CE MOMENT : tu es pres de ${joinNames(around)}.${scene.spoken.lines === 0 ? " Personne ne dit rien pour l'instant." : ""}`];
  const relief = scene.relief ? reliefFact(snapshot, world, scene.relief, npcId) : null;
  if (relief) lines.push(relief);
  if (sees.some((s) => s.id === PLAYER_ID)) lines.push("Le voyageur est assez pres pour entendre ce qui se dit.");
  return lines.join(" ");
}

function inPlayerConversation(userId: string, ids: string[]): boolean {
  const routing = currentRouting(userId);
  if (!routing) return false;
  return ids.some((id) => routing.to === id || routing.hearers.some((h) => h.id === id));
}

function gatherScene(userId: string, villageId: string, event: VillageEvent & { kind: SceneEventKind }, epoch: number): void {
  if (!event.npc || epoch !== sceneEpoch(userId)) return;
  const reacted = (event.fired ?? []).map((f) => f.npc);
  const side = typeof event.params.side === "string" ? event.params.side : null;
  const state = typeof event.params.state === "string" ? event.params.state : null;
  const from = typeof event.params.from === "string" ? event.params.from : null;
  const key = `${userId}|${event.kind}|${side ?? ""}|${state ?? ""}|${from ?? ""}`;
  let entry = gathering.get(key);
  if (!entry) {
    const scene: GatheredScene = { epoch, kind: event.kind, side, state, from, reacted: new Set(), subjects: [], witnesses: new Map() };
    let flush: () => void = () => {};
    const flushed = new Promise<void>((resolve) => (flush = resolve));
    const timer = setTimeout(() => {
      gathering.delete(key);
      enqueue(userId, () => runScene(userId, villageId, scene), { urgent: scene.subjects.includes(PLAYER_ID) });
      flush();
    }, envNumber("VILLAGE_SCENE_GATHER_MS", DEFAULT_SCENE_GATHER_MS));
    timer.unref?.();
    entry = { scene, timer, flushed, flush };
    gathering.set(key, entry);
  }
  const { scene } = entry;
  for (const id of reacted) scene.reacted.add(id);
  if (!scene.subjects.includes(event.npc)) scene.subjects.push(event.npc);
  for (const w of event.witnesses ?? []) {
    const known = scene.witnesses.get(w.id);
    if (!scene.witnesses.has(w.id) || (w.distance !== null && (known === null || known === undefined || w.distance < known))) {
      scene.witnesses.set(w.id, w.distance);
    }
  }
}

async function runScene(userId: string, villageId: string, gathered: GatheredScene): Promise<void> {
  if (gathered.epoch !== sceneEpoch(userId)) return;
  const snapshot = await loadSnapshot(userId, villageId);
  if (!snapshot) return;
  const world = worldView(userId, null);
  const isVillager = (id: string): boolean => snapshot.villagers.some((v) => v.id === id) && isAlive(world, id);
  const subjects = gathered.subjects.filter((id) => id === PLAYER_ID || isVillager(id));
  const witnesses = [...gathered.witnesses.entries()]
    .filter(([id]) => !subjects.includes(id) && isVillager(id))
    .sort((a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity));
  if (!subjects.length || !witnesses.length) return;
  const present = [...subjects, ...witnesses.map(([id]) => id)];
  if (gathered.kind === "encounter" && inPlayerConversation(userId, present)) return;

  const distanceTo = (a: string, b: string): number | null =>
    subjects.includes(a) ? (gathered.witnesses.get(b) ?? null) : subjects.includes(b) ? (gathered.witnesses.get(a) ?? null) : null;
  const playerNear = new Map((world.player?.hears ?? []).map((h) => [h.id, h.distance]));
  const sight = new Map<string, Witness[]>();
  for (const id of present) {
    if (id === PLAYER_ID) continue;
    const sees: Witness[] = present.filter((other) => other !== id).map((other) => ({ id: other, distance: distanceTo(id, other) }));
    if (!present.includes(PLAYER_ID) && playerNear.has(id)) sees.push({ id: PLAYER_ID, distance: playerNear.get(id) ?? null });
    sight.set(id, sees);
  }

  const encounter = gathered.kind === "encounter" || gathered.kind === "relief";
  const witnessing = present.filter((id) => id !== PLAYER_ID);
  const deciders = [...witnessing.filter((id) => !gathered.reacted.has(id)), ...witnessing.filter((id) => gathered.reacted.has(id))].slice(0, MAX_SCENE_DECIDERS);
  if (encounter) deciders.sort(() => Math.random() - 0.5);
  const scene: SceneContext = { present, sight, spoken: { lines: 0 }, turns: deciders.map((id) => ({ id, spokenBy: [] })), epoch: gathered.epoch };
  if (gathered.kind === "relief" && gathered.place) scene.relief = { place: gathered.place, arriving: subjects[0], relieved: witnesses[0][0] };
  const factOf = (id: string): string =>
    encounter ? encounterFact(snapshot, world, id, scene) : gathered.kind === "sighted" ? sightedFact(snapshot, gathered, id) : gateFact(snapshot, world, gathered, id);
  const factFor = (id: string): string =>
    gathered.reacted.has(id)
      ? `${factOf(id)} Tu viens d'y reagir par reflexe, comme tu l'avais prevu : regarde ce qui se passe vraiment et decide de la suite, ou ne fais rien de plus.`
      : factOf(id);
  await playTurns(userId, villageId, snapshot, scene, encounter, factFor);
}

// La passation a un poste : le jeu l'annonce quand le remplacant arrive a portee de voix de celui qu'il releve,
// qui l'attend a son poste jusqu'a ce que le serveur dise qu'elle est faite (geste « relieved »).
function startRelief(userId: string, villageId: string, event: VillageEvent, epoch: number): void {
  const relieved = event.witnesses?.[0];
  const place = typeof event.params.place === "string" ? event.params.place : null;
  if (!event.npc || !relieved || !place) return;
  const done = (): void => {
    pushToUser(userId, { type: "village_act", act: "relieved", npc: relieved.id });
  };
  if (!decisionsEnabled() || epoch !== sceneEpoch(userId)) return done();
  const scene: GatheredScene = {
    epoch,
    kind: "relief",
    side: null,
    state: null,
    from: null,
    place,
    reacted: new Set(),
    subjects: [event.npc],
    witnesses: new Map([[relieved.id, relieved.distance]]),
  };
  const queued = enqueue(userId, async () => {
    try {
      await runScene(userId, villageId, scene);
      await floorOf(userId);
    } finally {
      done();
    }
  });
  if (!queued) done();
}

function startTalk(userId: string, villageId: string, speaker: string, to: string, hearers: string[]): void {
  const epoch = sceneEpoch(userId);
  enqueue(userId, () => runTalk(userId, villageId, speaker, to, hearers, epoch));
}

async function runTalk(userId: string, villageId: string, speaker: string, to: string, hearers: string[], epoch: number): Promise<void> {
  if (epoch !== sceneEpoch(userId)) return;
  const snapshot = await loadSnapshot(userId, villageId);
  if (!snapshot) return;
  const world = worldView(userId, null);
  const present = hearers.filter((id) => snapshot.villagers.some((v) => v.id === id) && isAlive(world, id));
  if (!present.includes(to)) return;
  const sight = new Map<string, Witness[]>();
  for (const id of present) sight.set(id, (hearersOf(world, id, false) ?? []).map((a) => ({ id: a.id, distance: a.distance })));
  const scene: SceneContext = { present, sight, spoken: { lines: 1 }, turns: [{ id: to, spokenBy: [nameIn(snapshot, speaker)] }], epoch };
  await playTurns(userId, villageId, snapshot, scene, true, (id) => encounterFact(snapshot, world, id, scene));
}

async function playTurns(
  userId: string,
  villageId: string,
  snapshot: VillageSnapshot,
  scene: SceneContext,
  encounter: boolean,
  factFor: (id: string) => string,
): Promise<void> {
  for (let count = 0; count < MAX_SCENE_TURNS && scene.turns.length > 0; count++) {
    const turn = scene.turns.shift()!;
    if (encounter && scene.spoken.lines > 0 && turn.spokenBy.length === 0) continue;
    const fact = factFor(turn.id);
    const lines = turn.spokenBy.length ? [fact, `${joinNames(turn.spokenBy)} ${turn.spokenBy.length > 1 ? "viennent" : "vient"} de te parler a voix haute.`] : [fact];
    const unanswered = scene.turns.filter((t) => t.spokenBy.length > 0).map((t) => `${nameIn(snapshot, t.id)} n'a pas encore repondu a ${joinNames(t.spokenBy)}.`);
    lines.push(...unanswered);
    await decideInScene(userId, villageId, turn.id, lines, scene);
  }
}

export function rememberScene(userId: string, npcId: string, heard: SceneLine[]): void {
  if (!decisionsEnabled() || heard.length === 0) return;
  const epoch = noteEpochs.get(userId) ?? 0;
  enqueue(
    userId,
    async () => {
      if ((noteEpochs.get(userId) ?? 0) !== epoch) return;
      const member = await resolveMembership(userId, npcId);
      if (!member) return;
      try {
        await decide(userId, member.villageId, npcId, "memory", {}, { lines: [], context: null, heard });
      } catch (err) {
        fail(`memoire de ${npcId}`, err);
      }
    },
    { lane: "notes" },
  );
}

async function currentDay(userId: string, villageId: string): Promise<number> {
  const known = lastStates.get(userId);
  if (known && known.village.id === villageId) return known.day;
  return (await ensureState(userId, villageId)).day;
}

async function processEvent(userId: string, connectedTo: string, event: VillageEvent): Promise<void> {
  const epoch = sceneEpoch(userId);
  const { byVillage, villageOfNpc } = await loadDirectories();
  // Le fait se juge dans le village de ceux qui le vivent, pas dans celui de la connexion.
  const someone = [event.npc, ...(event.witnesses ?? []).map((w) => w.id)].find((id) => id !== null && villageOfNpc.has(id));
  const villageId = (someone && villageOfNpc.get(someone)) || connectedTo;
  const directory = byVillage.get(villageId);
  if (!directory) return;
  if (event.fired?.length) applyFired(userId, villageId, event);
  if (event.quiet || isQuietEvent(event.kind)) return;
  if (event.kind === "relief") {
    startRelief(userId, villageId, event, epoch);
    return;
  }
  if (isSceneEvent(event.kind)) {
    if (decisionsEnabled()) gatherScene(userId, villageId, { ...event, kind: event.kind }, epoch);
    return;
  }
  if (event.kind === "day_started") {
    const day = await currentDay(userId, villageId);
    await recordAttendance(userId, villageId, closeAttendance(userId), day);
    await notifyChanged(userId, villageId, { nextDay: true });
    if (decisionsEnabled()) enqueue(userId, () => runDayMoment(userId, villageId));
    return;
  }
  if (event.kind === "night_started") {
    if (decisionsEnabled()) enqueue(userId, () => runNightMoment(userId, villageId));
    return;
  }
  if (!event.npc || !directory.villagers.some((v) => v.id === event.npc)) return;
  if (event.kind === "reached") {
    const npcId = event.npc;
    if (decisionsEnabled()) enqueue(userId, () => onReached(userId, villageId, npcId, event.params));
    return;
  }
  if (event.kind === "seize_ended") {
    const npcId = event.npc;
    if (decisionsEnabled()) enqueue(userId, () => onSeizeEnded(userId, villageId, npcId, event.params), { urgent: event.params.who === PLAYER_ID });
    return;
  }
  const day = await currentDay(userId, villageId);
  await insertFact(userId, villageId, event.npc, event.kind === "villager_attacked" ? "attacked" : "killed", event.params, day);
}

function countFailure(userId: string, npcId: string, failed: boolean): number {
  const key = `${userId}|${npcId}`;
  if (!failed) {
    failedErrands.delete(key);
    return 0;
  }
  const now = Date.now();
  const previous = failedErrands.get(key);
  const count = previous && now - previous.at < FAILED_ERRAND_MEMORY_MS ? previous.count + 1 : 1;
  failedErrands.set(key, { count, at: now });
  return count;
}

async function onReached(userId: string, villageId: string, npcId: string, params: Record<string, unknown>): Promise<void> {
  const errand = errandOf(userId, npcId);
  if (!errand) return;
  const approach = errand.mode === "approach";
  if (approach ? params.who !== errand.to : errand.mode !== "search" || params.place !== errand.place) return;
  const failed = params.failed === true;
  if (countFailure(userId, npcId, failed) >= MAX_FAILED_ERRANDS) {
    console.log(`[village ${userId}] ${npcId} renonce apres ${MAX_FAILED_ERRANDS} courses manquees`);
    clearErrand(userId, npcId, errand);
    return;
  }
  const view = await viewOf(userId, villageId, npcId);
  if (!view) return;
  const why = typeof params.reason === "string" ? ERRAND_FAILURES[params.reason] : undefined;
  const because = why ? ` : ${why}` : "";
  if (approach) {
    const target = errand.to ? personName(view, errand.to) : "lui";
    if (!failed && errand.to && errand.text && sensed(worldView(userId, null), npcId, errand.to)?.voice) {
      await floorOf(userId);
      await sayAloud(userId, view, errand.to, errand.text, null, false, true);
      clearErrand(userId, npcId, errand);
      return;
    }
    const line = failed ? `EN CE MOMENT : tu n'as pas pu aller jusqu'a ${target}${because}.` : `EN CE MOMENT : tu viens de rejoindre ${target}.`;
    await decideArrived(userId, villageId, npcId, errand, [line]);
    return;
  }
  const place = worldView(userId, null).places.find((p) => p.id === errand.place)?.name || "ce lieu";
  const line = failed ? `EN CE MOMENT : tu n'as pas pu aller a ${place}${because}.` : `EN CE MOMENT : tu viens d'arriver ici : ${place}.`;
  await decideArrived(userId, villageId, npcId, errand, [line]);
}

async function decideAfterward(userId: string, villageId: string, npcId: string, lines: string[]): Promise<void> {
  try {
    await decide(userId, villageId, npcId, "arrived", {}, { lines, context: null });
  } catch (err) {
    fail(`suite pour ${npcId}`, err);
  }
}

async function decideArrived(userId: string, villageId: string, npcId: string, errand: Errand, lines: string[]): Promise<void> {
  await decideAfterward(userId, villageId, npcId, lines);
  clearErrand(userId, npcId, errand);
}

async function onSeizeEnded(userId: string, villageId: string, npcId: string, params: Record<string, unknown>): Promise<void> {
  const ending = typeof params.result === "string" ? SEIZE_ENDINGS[params.result] : undefined;
  const count = countFailure(userId, `${npcId}:seize`, ending !== undefined);
  if (!ending || count >= MAX_FAILED_ERRANDS) return;
  const view = await viewOf(userId, villageId, npcId);
  if (!view) return;
  const who = typeof params.who === "string" ? personName(view, params.who) : "lui";
  await decideAfterward(userId, villageId, npcId, [`EN CE MOMENT : ${ending(who)}.`]);
}

export function handleVillageEvent(userId: string, raw: unknown, villageId: string = DEFAULT_VILLAGE_ID): boolean {
  const event = parseVillageEvent(raw);
  if (!event) return false;
  console.log(`[village ${userId}] evenement ${event.kind}${event.npc ? ` (${event.npc})` : ""}`);
  void processEvent(userId, villageId, event).catch((err) => fail(`evenement ${event.kind}`, err));
  return true;
}

export function afterVillageTurn(userId: string, member: VillageMembership | null, userText: string, npcReply: string): void {
  if (!member || !decisionsEnabled() || !npcReply.trim()) return;
  enqueue(userId, async () => {
    await decide(userId, member.villageId, member.npcId, "turn", { userText, npcReply });
  });
}

export function resetVillage(userId: string, villageId: string = DEFAULT_VILLAGE_ID): void {
  lives.set(userId, lifeOf(userId) + 1);
  dropScenes(userId);
  errands.delete(userId);
  dropReflexes(userId);
  for (const key of [...failedErrands.keys()]) if (key.startsWith(`${userId}|`)) failedErrands.delete(key);
  noteEpochs.set(userId, (noteEpochs.get(userId) ?? 0) + 1);
  enqueue(
    userId,
    async () => {
      await laneIdle(userId, "notes");
      const { byVillage } = await loadDirectories();
      if (!byVillage.has(villageId)) return;
      await inStateOrder(userId, async () => {
        for (const village of byVillage.keys()) await resetForUser(userId, village);
        clearAttendance(userId);
        budgets.delete(userId);
        console.log(`[village ${userId}] village remis a l'etat du gabarit`);
        const payload = await buildStatePayload(userId);
        if (payload) pushToUser(userId, payload);
      });
    },
    { force: true },
  );
}

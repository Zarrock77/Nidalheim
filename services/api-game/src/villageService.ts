import type WebSocket from "ws";
import { getNpc } from "./npcStore.js";
import { addLine, currentRouting, sceneFor, sceneSection, speak, VOYAGEUR, type SceneLine } from "./villageConversation.js";
import { runDecision, type DecisionDeps, type DecisionKind } from "./villageDecision.js";
import { pendingMessages } from "./villagePrompt.js";
import { pushToUser, registerVillageSocket, sendToSocket, unregisterVillageSocket, villageSocketCount } from "./villagePush.js";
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
  isSceneEvent,
  parseVillageEvent,
  parseWorldSync,
  statePayload,
  viewFrom,
  type GateDecision,
  type VillageDirectory,
  type VillageEvent,
  type VillageMembership,
  type VillageSnapshot,
  type VillageStatePayload,
  type VillageView,
  type Villager,
  type Witness,
  type WorldView,
} from "./villageTypes.js";
import { personName, type VillageVerb } from "./villageVerbs.js";
import { applyWorldSync, clearAttendance, closeAttendance, trackAttendance, worldView, type AttendanceMeasure } from "./villageWorld.js";

const HISTORY_DAYS = 2;
const JOURNAL_NOTES = 12;
const MAX_PENDING_JOBS = 24;
const DEFAULT_DAILY_CAP = 240;
const MAX_SCENE_WITNESSES = 3;
const MAX_SCENE_DEPTH = 4;

interface SceneContext {
  present: string[];
  sight: Map<string, Witness[]>;
  depth: number;
  spoken: { lines: number };
}

interface ScenePrompt {
  lines: string[];
  context: SceneContext | null;
  heard?: SceneLine[];
}

interface UserQueue {
  tail: Promise<void>;
  pending: number;
}

const lastStates = new Map<string, VillageStatePayload>();
const queues = new Map<string, UserQueue>();
const stateChains = new Map<string, Promise<void>>();
const budgets = new Map<string, { day: number; calls: number; warned: boolean }>();
let decisionDeps: DecisionDeps = {};

export function setVillageDecisionDeps(deps: DecisionDeps | null): void {
  decisionDeps = deps ?? {};
}

export function resetVillageService(): void {
  lastStates.clear();
  queues.clear();
  stateChains.clear();
  budgets.clear();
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

function enqueue(userId: string, job: () => Promise<void>, force = false): boolean {
  let queue = queues.get(userId);
  if (!queue) {
    queue = { tail: Promise.resolve(), pending: 0 };
    queues.set(userId, queue);
  }
  if (!force && queue.pending >= MAX_PENDING_JOBS) {
    console.warn(`[village ${userId}] file d'attente pleine, travail ignore`);
    return false;
  }
  const current = queue;
  current.pending++;
  current.tail = current.tail
    .then(job)
    .catch((err) => fail(`travail en file (${userId})`, err))
    .finally(() => {
      current.pending--;
      if (current.pending === 0 && queues.get(userId) === current) queues.delete(userId);
    });
  return true;
}

export function whenVillageIdle(userId: string): Promise<void> {
  return queues.get(userId)?.tail ?? Promise.resolve();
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

export async function buildStatePayload(userId: string, villageId: string): Promise<VillageStatePayload | null> {
  const directory = (await loadDirectories()).byVillage.get(villageId);
  if (!directory) return null;
  const state = await ensureState(userId, villageId);
  const [overrides, assignments] = await Promise.all([loadRoleOverrides(userId), listAssignments(userId, villageId)]);
  const payload = statePayload({
    village: directory.village,
    roles: directory.roles,
    villagers: effectiveVillagers(directory, overrides),
    state,
    assignments,
  });
  lastStates.set(userId, payload);
  return payload;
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
  return snapshot ? viewFrom(snapshot, npcId, worldView(userId, npcId), journal) : null;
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
    const payload = await buildStatePayload(userId, villageId);
    if (payload) pushToUser(userId, payload);
  });
}

export async function onTextConnected(userId: string, ws: WebSocket, villageId: string = DEFAULT_VILLAGE_ID): Promise<void> {
  registerVillageSocket(userId, ws);
  try {
    await inStateOrder(userId, async () => {
      const payload = await buildStatePayload(userId, villageId);
      if (payload) sendToSocket(ws, payload);
    });
  } catch (err) {
    fail(`etat du village pour ${userId}`, err);
  }
}

export function onTextClosed(userId: string, ws: WebSocket): void {
  unregisterVillageSocket(userId, ws);
  if (villageSocketCount(userId) === 0) lastStates.delete(userId);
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
  return true;
}

function isAlive(world: WorldView, npcId: string): boolean {
  return world.npcs.find((n) => n.id === npcId)?.alive !== false;
}

function playerHears(userId: string, npcId: string): boolean {
  const hears = worldView(userId, null).player?.hears;
  return !hears || hears.some((h) => h.id === npcId);
}

function sceneRef(id: string): string {
  return id === PLAYER_ID ? VOYAGEUR : id;
}

function presentVillagers(userId: string, self: string, scene: SceneContext | null): string[] {
  const ids = scene ? scene.present : [self, ...(currentRouting(userId)?.hearers.map((h) => h.id) ?? [])];
  return [...new Set(ids.filter((id) => id !== PLAYER_ID))];
}

async function sayAloud(userId: string, view: VillageView, to: string | null, text: string, scene: SceneContext | null): Promise<void> {
  const self = view.self.id;
  const hearers = presentVillagers(userId, self, scene);
  const said = playerHears(userId, self)
    ? await speak(userId, await getNpc(self), async (write) => {
        write(text);
        return text;
      })
    : text;
  if (!said) return;
  addLine(userId, { speaker: self, to: to ? sceneRef(to) : null, text: said, hearers, storedFor: null });
  if (!scene) return;
  scene.spoken.lines++;
  if (!to || to === PLAYER_ID || scene.depth >= MAX_SCENE_DEPTH || !hearers.includes(to)) return;
  const next: SceneContext = { ...scene, depth: scene.depth + 1 };
  const villageId = view.snapshot.village.id;
  enqueue(userId, () => decideInScene(userId, villageId, to, [`${view.self.name} vient de te parler a voix haute.`], next));
}

function seize(userId: string, view: VillageView, who: string, scene: SceneContext | null): void {
  const self = view.self.id;
  pushToUser(userId, { type: "village_act", act: "seize", npc: self, who });
  addLine(userId, {
    speaker: self,
    to: sceneRef(who),
    text: `saisit ${personName(view, who)} et l'eloigne de la grande porte`,
    hearers: presentVillagers(userId, self, scene),
    storedFor: null,
    act: true,
  });
}

async function executeVerbs(
  userId: string,
  view: VillageView,
  verbs: VillageVerb[],
  scene: SceneContext | null = null,
): Promise<{ changed: boolean; gate?: GateDecision; told: string[] }> {
  const villageId = view.snapshot.village.id;
  const day = view.snapshot.state.day;
  const self = view.self.id;
  const told: string[] = [];
  let changed = false;
  let gate: GateDecision | undefined;
  for (const v of verbs) {
    try {
      if (v.verb === "say_to") {
        await insertMessage(userId, villageId, self, v.to, v.text, day);
        told.push(v.to);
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
      } else if (v.verb === "say_aloud") {
        await sayAloud(userId, view, v.to, v.text, scene);
      } else if (v.verb === "seize") {
        seize(userId, view, v.who, scene);
      } else {
        await insertJournal(userId, villageId, self, day, v.text);
      }
      console.log(`[village ${userId}] ${self} -> ${v.verb}`);
    } catch (err) {
      fail(`execution de ${v.verb} pour ${self}`, err);
    }
  }
  return { changed, gate, told };
}

async function decide(
  userId: string,
  villageId: string,
  npcId: string,
  kind: DecisionKind,
  exchange: { userText?: string; npcReply?: string } = {},
  scene: ScenePrompt | null = null,
): Promise<string[]> {
  const base = await viewOf(userId, villageId, npcId);
  if (!base) return [];
  const view = scene?.context ? withSight(base, scene.context.sight.get(npcId) ?? []) : base;
  const pending = pendingMessages(view).map((m) => m.id);
  const day = view.snapshot.state.day;
  const sceneLines = scene ? [...scene.lines, ...sceneSection(view, scene.heard ?? sceneFor(userId, npcId), [])] : undefined;
  const result = await runDecision({ kind, view, ...exchange, scene: sceneLines }, { ...decisionDeps, spend: () => spendBudget(userId, day) });
  const outcome = await executeVerbs(userId, view, result.verbs, scene?.context ?? null);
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
  const own = view.world.perception?.npc === view.self.id ? view.world.perception : null;
  const merged = sees.map((s) => ({ who: s.id, distance: s.distance }));
  for (const s of own?.sees ?? []) if (!merged.some((m) => m.who === s.who)) merged.push(s);
  const perception = { npc: view.self.id, sees: merged, nearby: own?.nearby ?? [], reachable: own?.reachable ?? [], blocked: own?.blocked ?? [] };
  return { ...view, world: { ...view.world, perception } };
}

async function decideInScene(userId: string, villageId: string, npcId: string, lines: string[], scene: SceneContext): Promise<void> {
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

function dutyOf(snapshot: VillageSnapshot, world: WorldView, id: string): string | null {
  if (id === PLAYER_ID || world.hour === null) return null;
  const hour = world.hour;
  const slot = snapshot.assignments.find((a) => a.npc === id && a.from <= hour && hour < a.to);
  if (!slot) return "Il n'est de service nulle part en ce moment.";
  const place = world.places.find((p) => p.id === slot.place)?.name || slot.place;
  return `Son planning l'appelle en ce moment a ce travail : ${slot.label} (${place}).`;
}

function formatDistance(distance: number | null): string {
  return distance === null ? "" : ` (a ${Math.round(distance)} m)`;
}

function gateFact(snapshot: VillageSnapshot, world: WorldView, event: VillageEvent, subject: string): string {
  const who = capitalized(nameIn(snapshot, subject));
  const outside = event.params.side === "exterieur";
  const fact =
    event.kind === "gate_approach"
      ? `${who} arrive de l'exterieur et s'approche de la grande porte.`
      : event.kind === "gate_contact"
        ? `${who} se tient contre la grande porte fermee, du cote ${outside ? "de l'exterieur" : "du village"}.`
        : `${who} vient de franchir la grande porte, ${outside ? "du village vers l'exterieur" : "de l'exterieur vers le village"}.`;
  return [`CE QUE TU VOIS EN CE MOMENT : ${fact}`, dutyOf(snapshot, world, subject)].filter(Boolean).join(" ");
}

function encounterFact(userId: string, snapshot: VillageSnapshot, npcId: string, scene: SceneContext): string {
  const around = (scene.sight.get(npcId) ?? []).filter((s) => s.id !== PLAYER_ID).map((s) => `${nameIn(snapshot, s.id)}${formatDistance(s.distance)}`);
  const lines = [`CE QUE TU VOIS EN CE MOMENT : tu es pres de ${around.join(", ")}. Personne ne dit rien pour l'instant.`];
  if (playerHears(userId, npcId)) lines.push("Le voyageur est assez pres pour entendre ce qui se dit.");
  return lines.join(" ");
}

function inPlayerConversation(userId: string, ids: string[]): boolean {
  const routing = currentRouting(userId);
  if (!routing) return false;
  return ids.some((id) => routing.to === id || routing.hearers.some((h) => h.id === id));
}

async function runScene(userId: string, villageId: string, event: VillageEvent): Promise<void> {
  const subject = event.npc;
  const snapshot = await loadSnapshot(userId, villageId);
  if (!subject || !snapshot) return;
  const world = worldView(userId, null);
  const isVillager = (id: string): boolean => snapshot.villagers.some((v) => v.id === id) && isAlive(world, id);
  if (subject !== PLAYER_ID && !isVillager(subject)) return;
  const witnesses = (event.witnesses ?? [])
    .filter((w) => w.id !== subject && isVillager(w.id))
    .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  if (!witnesses.length) return;
  const sight = new Map<string, Witness[]>();
  for (const w of witnesses) sight.set(w.id, [{ id: subject, distance: w.distance }]);
  if (subject !== PLAYER_ID) sight.set(subject, witnesses);
  const scene: SceneContext = { present: [subject, ...witnesses.map((w) => w.id)], sight, depth: 0, spoken: { lines: 0 } };
  if (event.kind === "encounter") {
    const people = [subject, ...witnesses.map((w) => w.id)];
    if (inPlayerConversation(userId, people)) return;
    for (const id of people.sort(() => Math.random() - 0.5)) {
      await decideInScene(userId, villageId, id, [encounterFact(userId, snapshot, id, scene)], scene);
      if (scene.spoken.lines > 0) return;
    }
    return;
  }
  const fact = gateFact(snapshot, world, event, subject);
  for (const w of witnesses.slice(0, MAX_SCENE_WITNESSES)) await decideInScene(userId, villageId, w.id, [fact], scene);
}

export function rememberScene(userId: string, npcId: string, heard: SceneLine[]): void {
  if (!decisionsEnabled() || heard.length === 0) return;
  enqueue(userId, async () => {
    const member = await resolveMembership(userId, npcId);
    if (!member) return;
    try {
      await decide(userId, member.villageId, npcId, "memory", {}, { lines: [], context: null, heard });
    } catch (err) {
      fail(`memoire de ${npcId}`, err);
    }
  });
}

async function currentDay(userId: string, villageId: string): Promise<number> {
  const known = lastStates.get(userId);
  if (known && known.village.id === villageId) return known.day;
  return (await ensureState(userId, villageId)).day;
}

async function processEvent(userId: string, villageId: string, event: VillageEvent): Promise<void> {
  const directory = (await loadDirectories()).byVillage.get(villageId);
  if (!directory) return;
  if (isSceneEvent(event.kind)) {
    if (decisionsEnabled()) enqueue(userId, () => runScene(userId, villageId, event));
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
  const day = await currentDay(userId, villageId);
  await insertFact(userId, villageId, event.npc, event.kind === "villager_attacked" ? "attacked" : "killed", event.params, day);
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
  enqueue(
    userId,
    async () => {
      if (!(await loadDirectories()).byVillage.has(villageId)) return;
      await inStateOrder(userId, async () => {
        await resetForUser(userId, villageId);
        clearAttendance(userId);
        budgets.delete(userId);
        console.log(`[village ${userId}] village remis a l'etat du gabarit`);
        const payload = await buildStatePayload(userId, villageId);
        if (payload) pushToUser(userId, payload);
      });
    },
    true,
  );
}

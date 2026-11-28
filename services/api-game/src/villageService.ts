import type WebSocket from "ws";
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
  depthOf,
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
  type WorldView,
} from "./villageTypes.js";
import type { VillageVerb } from "./villageVerbs.js";
import { applyWorldSync, clearAttendance, closeAttendance, trackAttendance, worldView, type AttendanceMeasure } from "./villageWorld.js";

const HISTORY_DAYS = 2;
const JOURNAL_NOTES = 8;
const MAX_PENDING_JOBS = 12;
const DEFAULT_DAILY_CAP = 60;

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

async function executeVerbs(userId: string, view: VillageView, verbs: VillageVerb[]): Promise<{ changed: boolean; gate?: GateDecision; told: string[] }> {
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
): Promise<string[]> {
  const view = await viewOf(userId, villageId, npcId);
  if (!view) return [];
  const pending = pendingMessages(view).map((m) => m.id);
  const day = view.snapshot.state.day;
  const result = await runDecision({ kind, view, ...exchange }, { ...decisionDeps, spend: () => spendBudget(userId, day) });
  const outcome = await executeVerbs(userId, view, result.verbs);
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
  const told = new Set<string>();
  for (const reporter of reporters) {
    for (const to of await decideAtMoment(userId, villageId, reporter.id, "night_report")) told.add(to);
  }
  const after = await loadSnapshot(userId, villageId);
  if (!after) return;
  const waiting = new Set(after.messages.filter((m) => m.handledAt === null).map((m) => m.to));
  const leaders = villagers
    .filter((v) => isAlive(world, v.id) && villagers.some((s) => s.reportsTo === v.id))
    .sort((a, b) => depthOf(villagers, a) - depthOf(villagers, b));
  for (const leader of leaders) {
    if (!told.has(leader.id) && !waiting.has(leader.id)) continue;
    for (const to of await decideAtMoment(userId, villageId, leader.id, "night_decision")) told.add(to);
  }
}

async function currentDay(userId: string, villageId: string): Promise<number> {
  const known = lastStates.get(userId);
  if (known && known.village.id === villageId) return known.day;
  return (await ensureState(userId, villageId)).day;
}

async function processEvent(userId: string, villageId: string, event: VillageEvent): Promise<void> {
  const directory = (await loadDirectories()).byVillage.get(villageId);
  if (!directory) return;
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

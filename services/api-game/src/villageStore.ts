import type pg from "pg";
import { getPool } from "./db.js";
import type {
  Assignment,
  AssignmentSource,
  GateDecision,
  Instruction,
  JournalNote,
  VillageDirectory,
  VillageFact,
  VillageMessage,
  VillageRole,
  VillageStateRow,
  Villager,
} from "./villageTypes.js";

const DIRECTORY_TTL_MS = 60_000;
const MAX_ROWS = 300;

interface DirectoryCache {
  byVillage: Map<string, VillageDirectory>;
  villageOfNpc: Map<string, string>;
  at: number;
}

let directoryCache: DirectoryCache | null = null;

interface VillageRow { id: string; name: string; lore: string | null; customs: string | null; }
interface RoleRow { id: string; village_id: string; label: string; description: string | null; gives_missions: boolean; reports_daily: boolean; }
interface VillagerRow { id: string; name: string; display_name: string | null; village_id: string; role: string; reports_to: string | null; persona: string | null; home: string | null; }
interface StateRow { day: number; gate: string | null; revision: number; }
interface AssignmentRow { id: string; npc_id: string; place: string; from_hour: number; to_hour: number; label: string; issued_by: string | null; source: string; }
interface InstructionRow { id: string; issued_by: string; target_npc: string | null; target_role: string | null; text: string; source: string; created_at: Date; }
interface MessageRow { id: string; from_npc: string; to_npc: string; text: string; day: number; created_at: Date; handled_at: Date | null; }
interface FactRow { id: string; npc_id: string; kind: string; payload: unknown; day: number; created_at: Date; }
interface JournalRow { npc_id: string; day: number; text: string; created_at: Date; }

function toSource(value: string): AssignmentSource {
  return value === "llm" ? "llm" : "seed";
}

function toState(row: StateRow): VillageStateRow {
  return {
    day: Number(row.day) || 1,
    gate: row.gate === "open" || row.gate === "closed" ? row.gate : null,
    revision: Number(row.revision) || 1,
  };
}

function toAssignment(row: AssignmentRow): Assignment {
  return {
    id: row.id,
    npc: row.npc_id,
    place: row.place,
    from: Number(row.from_hour),
    to: Number(row.to_hour),
    label: row.label ?? "",
    issuedBy: row.issued_by,
    source: toSource(row.source),
  };
}

function toInstruction(row: InstructionRow): Instruction {
  return {
    id: row.id,
    issuedBy: row.issued_by,
    targetNpc: row.target_npc,
    targetRole: row.target_role,
    text: row.text,
    source: toSource(row.source),
    createdAt: row.created_at,
  };
}

function toMessage(row: MessageRow): VillageMessage {
  return { id: row.id, from: row.from_npc, to: row.to_npc, text: row.text, day: Number(row.day) || 1, createdAt: row.created_at, handledAt: row.handled_at };
}

function toPayload(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

export async function loadDirectories(now: number = Date.now()): Promise<DirectoryCache> {
  if (directoryCache && now - directoryCache.at < DIRECTORY_TTL_MS) return directoryCache;
  try {
    directoryCache = await queryDirectories(now);
  } catch (err) {
    const known = directoryCache !== null && directoryCache.byVillage.size > 0;
    console.warn(`[village] annuaire indisponible, ${known ? "dernier annuaire connu conserve" : "village desactive"} pour une minute:`, (err as Error)?.message ?? err);
    directoryCache = directoryCache && known ? { ...directoryCache, at: now } : { byVillage: new Map(), villageOfNpc: new Map(), at: now };
  }
  return directoryCache;
}

async function queryDirectories(now: number): Promise<DirectoryCache> {
  const pool = getPool();
  const [villages, roles, villagers] = await Promise.all([
    pool.query<VillageRow>(`SELECT id, name, lore, customs FROM villages ORDER BY id`),
    pool.query<RoleRow>(`SELECT id, village_id, label, description, gives_missions, reports_daily FROM village_roles ORDER BY id`),
    pool.query<VillagerRow>(
      `SELECT id, name, display_name, village_id, role, reports_to, persona, home
         FROM npcs
        WHERE village_id IS NOT NULL AND role IS NOT NULL
        ORDER BY id`,
    ),
  ]);
  const byVillage = new Map<string, VillageDirectory>();
  for (const v of villages.rows) {
    byVillage.set(v.id, { village: { id: v.id, name: v.name, lore: v.lore ?? "", customs: v.customs ?? "" }, roles: [], villagers: [] });
  }
  for (const r of roles.rows) {
    const role: VillageRole = {
      id: r.id,
      villageId: r.village_id,
      label: r.label,
      description: r.description ?? "",
      givesMissions: r.gives_missions === true,
      reportsDaily: r.reports_daily === true,
    };
    byVillage.get(r.village_id)?.roles.push(role);
  }
  const villageOfNpc = new Map<string, string>();
  for (const n of villagers.rows) {
    const directory = byVillage.get(n.village_id);
    if (!directory || !directory.roles.some((r) => r.id === n.role)) continue;
    const villager: Villager = {
      id: n.id,
      villageId: n.village_id,
      name: (n.display_name ?? "").trim() || n.name,
      role: n.role,
      reportsTo: n.reports_to,
      persona: n.persona ?? "",
      home: n.home,
    };
    directory.villagers.push(villager);
    villageOfNpc.set(n.id, n.village_id);
  }
  for (const directory of byVillage.values()) {
    for (const v of directory.villagers) {
      if (v.reportsTo && villageOfNpc.get(v.reportsTo) !== v.villageId) v.reportsTo = null;
    }
  }
  return { byVillage, villageOfNpc, at: now };
}

export function invalidateDirectories(): void {
  directoryCache = null;
}

export async function loadState(userId: string, villageId: string): Promise<VillageStateRow | null> {
  const { rows } = await getPool().query<StateRow>(
    `SELECT day, gate, revision FROM village_state WHERE user_id = $1 AND village_id = $2`,
    [userId, villageId],
  );
  return rows.length ? toState(rows[0]) : null;
}

async function copyTemplate(client: pg.PoolClient, userId: string, villageId: string): Promise<void> {
  await client.query(
    `INSERT INTO village_assignments (user_id, village_id, npc_id, place, from_hour, to_hour, label, issued_by, source)
     SELECT $1::uuid, village_id, npc_id, place, from_hour, to_hour, label, issued_by, source
       FROM village_assignments
      WHERE user_id IS NULL AND village_id = $2 AND status = 'active'`,
    [userId, villageId],
  );
  await client.query(
    `INSERT INTO village_instructions (user_id, village_id, issued_by, target_npc, target_role, text, source)
     SELECT $1::uuid, village_id, issued_by, target_npc, target_role, text, source
       FROM village_instructions
      WHERE user_id IS NULL AND village_id = $2 AND status = 'active'`,
    [userId, villageId],
  );
}

async function inTransaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function ensureState(userId: string, villageId: string): Promise<VillageStateRow> {
  const existing = await loadState(userId, villageId);
  if (existing) return existing;
  return inTransaction(async (client) => {
    const inserted = await client.query<StateRow>(
      `INSERT INTO village_state (user_id, village_id) VALUES ($1, $2)
       ON CONFLICT (user_id, village_id) DO NOTHING
       RETURNING day, gate, revision`,
      [userId, villageId],
    );
    if (inserted.rows.length) {
      await copyTemplate(client, userId, villageId);
      return toState(inserted.rows[0]);
    }
    const current = await client.query<StateRow>(
      `SELECT day, gate, revision FROM village_state WHERE user_id = $1 AND village_id = $2`,
      [userId, villageId],
    );
    return toState(current.rows[0]);
  });
}

export async function resetForUser(userId: string, villageId: string): Promise<VillageStateRow> {
  return inTransaction(async (client) => {
    const state = await client.query<StateRow>(
      `INSERT INTO village_state (user_id, village_id) VALUES ($1, $2)
       ON CONFLICT (user_id, village_id)
       DO UPDATE SET day = 1, gate = NULL, revision = village_state.revision + 1, updated_at = now()
       RETURNING day, gate, revision`,
      [userId, villageId],
    );
    for (const table of ["village_assignments", "village_instructions", "village_messages", "village_facts", "village_journal"]) {
      await client.query(`DELETE FROM ${table} WHERE user_id = $1 AND village_id = $2`, [userId, villageId]);
    }
    await client.query(
      `DELETE FROM village_members WHERE user_id = $1 AND npc_id IN (SELECT id FROM npcs WHERE village_id = $2)`,
      [userId, villageId],
    );
    await copyTemplate(client, userId, villageId);
    return toState(state.rows[0]);
  });
}

export interface StatePatch {
  nextDay?: boolean;
  gate?: GateDecision | null;
}

export async function bumpState(userId: string, villageId: string, patch: StatePatch = {}): Promise<VillageStateRow> {
  const sets = ["revision = revision + 1", "updated_at = now()"];
  const values: unknown[] = [userId, villageId];
  if (patch.nextDay) sets.push("day = day + 1");
  if (patch.gate !== undefined) {
    values.push(patch.gate);
    sets.push(`gate = $${values.length}`);
  }
  const { rows } = await getPool().query<StateRow>(
    `UPDATE village_state SET ${sets.join(", ")} WHERE user_id = $1 AND village_id = $2 RETURNING day, gate, revision`,
    values,
  );
  if (!rows.length) throw new Error(`village_state missing for user ${userId}`);
  return toState(rows[0]);
}

export async function loadRoleOverrides(userId: string): Promise<Map<string, string>> {
  const { rows } = await getPool().query<{ npc_id: string; role: string }>(
    `SELECT npc_id, role FROM village_members WHERE user_id = $1`,
    [userId],
  );
  return new Map(rows.map((r) => [r.npc_id, r.role]));
}

export async function setRoleOverride(userId: string, npcId: string, role: string): Promise<void> {
  await getPool().query(
    `INSERT INTO village_members (user_id, npc_id, role) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, npc_id) DO UPDATE SET role = EXCLUDED.role, updated_at = now()`,
    [userId, npcId, role],
  );
}

export async function listAssignments(userId: string, villageId: string): Promise<Assignment[]> {
  const { rows } = await getPool().query<AssignmentRow>(
    `SELECT id, npc_id, place, from_hour, to_hour, label, issued_by, source
       FROM village_assignments
      WHERE user_id = $1 AND village_id = $2 AND status = 'active'
      ORDER BY npc_id, from_hour`,
    [userId, villageId],
  );
  return rows.map(toAssignment);
}

export interface AssignmentInput {
  npc: string;
  place: string;
  from: number;
  to: number;
  label: string;
  issuedBy: string;
}

export async function replaceAssignment(userId: string, villageId: string, input: AssignmentInput): Promise<{ replaced: number; assignment: Assignment }> {
  return inTransaction(async (client) => {
    const replaced = await client.query(
      `UPDATE village_assignments SET status = 'replaced', updated_at = now()
        WHERE user_id = $1 AND village_id = $2 AND npc_id = $3 AND status = 'active'
          AND from_hour < $5 AND to_hour > $4`,
      [userId, villageId, input.npc, input.from, input.to],
    );
    const inserted = await client.query<AssignmentRow>(
      `INSERT INTO village_assignments (user_id, village_id, npc_id, place, from_hour, to_hour, label, issued_by, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'llm')
       RETURNING id, npc_id, place, from_hour, to_hour, label, issued_by, source`,
      [userId, villageId, input.npc, input.place, input.from, input.to, input.label, input.issuedBy],
    );
    return { replaced: replaced.rowCount ?? 0, assignment: toAssignment(inserted.rows[0]) };
  });
}

export async function removeAssignment(userId: string, villageId: string, assignmentId: string): Promise<number> {
  const res = await getPool().query(
    `UPDATE village_assignments SET status = 'removed', updated_at = now()
      WHERE user_id = $1 AND village_id = $2 AND id = $3 AND status = 'active'`,
    [userId, villageId, assignmentId],
  );
  return res.rowCount ?? 0;
}

export async function listInstructions(userId: string, villageId: string): Promise<Instruction[]> {
  const { rows } = await getPool().query<InstructionRow>(
    `SELECT id, issued_by, target_npc, target_role, text, source, created_at
       FROM village_instructions
      WHERE user_id = $1 AND village_id = $2 AND status = 'active'
      ORDER BY created_at, id`,
    [userId, villageId],
  );
  return rows.map(toInstruction);
}

export interface InstructionInput {
  issuedBy: string;
  targetNpc: string | null;
  targetRole: string | null;
  text: string;
}

export async function insertInstruction(userId: string, villageId: string, input: InstructionInput): Promise<void> {
  await getPool().query(
    `INSERT INTO village_instructions (user_id, village_id, issued_by, target_npc, target_role, text, source)
     VALUES ($1, $2, $3, $4, $5, $6, 'llm')`,
    [userId, villageId, input.issuedBy, input.targetNpc, input.targetRole, input.text],
  );
}

export async function revokeInstruction(userId: string, villageId: string, instructionId: string, issuedBy: string): Promise<number> {
  const res = await getPool().query(
    `UPDATE village_instructions SET status = 'revoked', updated_at = now()
      WHERE user_id = $1 AND village_id = $2 AND id = $3 AND issued_by = $4 AND status = 'active'`,
    [userId, villageId, instructionId, issuedBy],
  );
  return res.rowCount ?? 0;
}

export async function listMessages(userId: string, villageId: string, sinceDay: number): Promise<VillageMessage[]> {
  const { rows } = await getPool().query<MessageRow>(
    `SELECT id, from_npc, to_npc, text, day, created_at, handled_at
       FROM village_messages
      WHERE user_id = $1 AND village_id = $2 AND (handled_at IS NULL OR day >= $3)
      ORDER BY created_at DESC, id DESC
      LIMIT ${MAX_ROWS}`,
    [userId, villageId, sinceDay],
  );
  return rows.reverse().map(toMessage);
}

export async function insertMessage(userId: string, villageId: string, from: string, to: string, text: string, day: number): Promise<void> {
  await getPool().query(
    `INSERT INTO village_messages (user_id, village_id, from_npc, to_npc, text, day) VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, villageId, from, to, text, day],
  );
}

export async function markMessagesHandled(userId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const res = await getPool().query(
    `UPDATE village_messages SET handled_at = now() WHERE user_id = $1 AND handled_at IS NULL AND id = ANY($2::uuid[])`,
    [userId, ids],
  );
  return res.rowCount ?? 0;
}

export async function listFacts(userId: string, villageId: string, sinceDay: number): Promise<VillageFact[]> {
  const { rows } = await getPool().query<FactRow>(
    `SELECT id, npc_id, kind, payload, day, created_at
       FROM village_facts
      WHERE user_id = $1 AND village_id = $2 AND day >= $3
      ORDER BY created_at DESC, id DESC
      LIMIT ${MAX_ROWS}`,
    [userId, villageId, sinceDay],
  );
  return rows.reverse().map((r) => ({ id: r.id, npc: r.npc_id, kind: r.kind, payload: toPayload(r.payload), day: Number(r.day) || 1, createdAt: r.created_at }));
}

export async function insertFact(userId: string, villageId: string, npc: string, kind: string, payload: Record<string, unknown>, day: number): Promise<void> {
  await getPool().query(
    `INSERT INTO village_facts (user_id, village_id, npc_id, kind, payload, day) VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, villageId, npc, kind, JSON.stringify(payload), day],
  );
}

export async function listJournal(userId: string, villageId: string, npcId: string, limit: number): Promise<JournalNote[]> {
  const { rows } = await getPool().query<JournalRow>(
    `SELECT npc_id, day, text, created_at
       FROM village_journal
      WHERE user_id = $1 AND village_id = $2 AND npc_id = $3
      ORDER BY created_at DESC, id DESC
      LIMIT $4`,
    [userId, villageId, npcId, limit],
  );
  return rows.reverse().map((r) => ({ npc: r.npc_id, day: Number(r.day) || 1, text: r.text, createdAt: r.created_at }));
}

export async function insertJournal(userId: string, villageId: string, npcId: string, day: number, text: string): Promise<void> {
  await getPool().query(
    `INSERT INTO village_journal (user_id, village_id, npc_id, day, text) VALUES ($1, $2, $3, $4, $5)`,
    [userId, villageId, npcId, day, text],
  );
}

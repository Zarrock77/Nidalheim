import { jest } from "@jest/globals";

type QueryResult = { rows: unknown[]; rowCount?: number };
type Responder = (sql: string, params: unknown[]) => QueryResult;

const queries: Array<{ sql: string; params: unknown[]; via: "pool" | "client" }> = [];
let respond: Responder = () => ({ rows: [] });
let released = 0;

function run(via: "pool" | "client") {
  return async (sql: string, params: unknown[] = []): Promise<QueryResult> => {
    queries.push({ sql: sql.replace(/\s+/g, " ").trim(), params, via });
    return respond(sql, params);
  };
}

jest.unstable_mockModule("../src/db.js", () => ({
  getPool: () => ({
    query: run("pool"),
    connect: async () => ({ query: run("client"), release: () => { released++; } }),
  }),
}));

const store = await import("../src/villageStore.js");

const STATE = { day: 2, gate: "closed", revision: 7 };
const sqls = () => queries.map((q) => q.sql);

let warn: ReturnType<typeof jest.spyOn>;

beforeEach(() => {
  queries.length = 0;
  released = 0;
  respond = () => ({ rows: [] });
  store.invalidateDirectories();
  warn = jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => warn.mockRestore());

describe("loadDirectories", () => {
  const rows: Responder = (sql) => {
    if (sql.includes("FROM villages")) return { rows: [{ id: "nidalheim", name: "Nidalheim", lore: null, customs: null }] };
    if (sql.includes("FROM village_roles")) {
      return { rows: [
        { id: "guard", village_id: "nidalheim", label: "garde", description: "Tu gardes.", gives_missions: true, reports_daily: false },
        { id: "second", village_id: "nidalheim", label: "bras droit du dirigeant", description: null, gives_missions: false, reports_daily: true },
      ] };
    }
    return { rows: [
      { id: "gunnar", name: "Gunnar", display_name: null, village_id: "nidalheim", role: "second", reports_to: "ragnvald", persona: "Nerveux.", home: "home_gunnar" },
      { id: "olaf", name: "Olaf le forgeron", display_name: "Olaf", village_id: "nidalheim", role: "guard", reports_to: "gunnar", persona: null, home: "home_olaf" },
      { id: "ghost", name: "Ghost", display_name: null, village_id: "nidalheim", role: "hunter", reports_to: null, persona: "", home: null },
      { id: "stray", name: "Stray", display_name: null, village_id: "elsewhere", role: "guard", reports_to: null, persona: "", home: null },
    ] };
  };

  test("builds the village, its roles and its villagers, and caches them for a minute", async () => {
    respond = rows;
    const first = await store.loadDirectories(1_000);
    const directory = first.byVillage.get("nidalheim")!;
    expect(directory.village).toEqual({ id: "nidalheim", name: "Nidalheim", lore: "", customs: "" });
    expect(directory.roles.map((r) => [r.id, r.givesMissions, r.reportsDaily, r.description])).toEqual([["guard", true, false, "Tu gardes."], ["second", false, true, ""]]);
    expect(directory.villagers).toEqual([
      { id: "gunnar", villageId: "nidalheim", name: "Gunnar", role: "second", reportsTo: null, persona: "Nerveux.", home: "home_gunnar" },
      { id: "olaf", villageId: "nidalheim", name: "Olaf", role: "guard", reportsTo: "gunnar", persona: "", home: "home_olaf" },
    ]);
    expect([...first.villageOfNpc.keys()]).toEqual(["gunnar", "olaf"]);
    expect(queries).toHaveLength(3);
    await store.loadDirectories(30_000);
    expect(queries).toHaveLength(3);
    await store.loadDirectories(62_000);
    expect(queries).toHaveLength(6);
  });

  test("only reads characters that have a village and a role", async () => {
    respond = rows;
    await store.loadDirectories(1_000);
    expect(sqls().find((s) => s.includes("FROM npcs"))).toContain("WHERE village_id IS NOT NULL AND role IS NOT NULL");
  });

  test("a failing database gives an empty directory instead of an error, retried after a minute", async () => {
    respond = () => { throw new Error("column \"role\" does not exist"); };
    const empty = await store.loadDirectories(1_000);
    expect(empty.byVillage.size).toBe(0);
    expect(empty.villageOfNpc.size).toBe(0);
    const before = queries.length;
    await store.loadDirectories(5_000);
    expect(queries).toHaveLength(before);
    respond = rows;
    expect((await store.loadDirectories(70_000)).byVillage.size).toBe(1);
  });

  test("a failure after a good load keeps the last known directory", async () => {
    respond = rows;
    await store.loadDirectories(1_000);
    respond = () => { throw new Error("connection terminated"); };
    const kept = await store.loadDirectories(70_000);
    expect(kept.byVillage.get("nidalheim")?.villagers.map((v) => v.id)).toEqual(["gunnar", "olaf"]);
    expect(kept.villageOfNpc.get("olaf")).toBe("nidalheim");
    const before = queries.length;
    await store.loadDirectories(80_000);
    expect(queries).toHaveLength(before);
  });
});

describe("per player state", () => {
  test("an existing state is returned without writing anything", async () => {
    respond = (sql) => (sql.includes("SELECT day, gate, revision") ? { rows: [STATE] } : { rows: [] });
    expect(await store.ensureState("u", "nidalheim")).toEqual({ day: 2, gate: "closed", revision: 7 });
    expect(queries).toHaveLength(1);
  });

  test("the first connection creates the state and copies the seed template in one transaction", async () => {
    respond = (sql) => (sql.includes("INSERT INTO village_state") ? { rows: [{ day: 1, gate: null, revision: 1 }] } : { rows: [] });
    expect(await store.ensureState("u", "nidalheim")).toEqual({ day: 1, gate: null, revision: 1 });
    const client = queries.filter((q) => q.via === "client").map((q) => q.sql);
    expect(client[0]).toBe("BEGIN");
    expect(client[1]).toContain("INSERT INTO village_state (user_id, village_id) VALUES ($1, $2) ON CONFLICT (user_id, village_id) DO NOTHING");
    expect(client[2]).toContain("INSERT INTO village_assignments");
    expect(client[2]).toContain("FROM village_assignments WHERE user_id IS NULL AND village_id = $2 AND status = 'active'");
    expect(client[3]).toContain("INSERT INTO village_instructions");
    expect(client[3]).toContain("FROM village_instructions WHERE user_id IS NULL AND village_id = $2 AND status = 'active'");
    expect(client[4]).toBe("COMMIT");
    expect(released).toBe(1);
  });

  test("a state created meanwhile by another connection is reused and the template is not copied twice", async () => {
    let selects = 0;
    respond = (sql) => {
      if (sql.includes("SELECT day, gate, revision")) return selects++ === 0 ? { rows: [] } : { rows: [STATE] };
      return { rows: [] };
    };
    expect(await store.ensureState("u", "nidalheim")).toEqual({ day: 2, gate: "closed", revision: 7 });
    expect(sqls().some((s) => s.startsWith("INSERT INTO village_assignments"))).toBe(false);
  });

  test("a failure rolls the transaction back and releases the client", async () => {
    respond = (sql) => {
      if (sql.includes("INSERT INTO village_assignments")) throw new Error("boom");
      return sql.includes("INSERT INTO village_state") ? { rows: [{ day: 1, gate: null, revision: 1 }] } : { rows: [] };
    };
    await expect(store.ensureState("u", "nidalheim")).rejects.toThrow("boom");
    expect(sqls()).toContain("ROLLBACK");
    expect(released).toBe(1);
  });

  test("reset deletes what belongs to the player, keeps the revision growing and copies the template again", async () => {
    respond = (sql) => (sql.includes("INSERT INTO village_state") ? { rows: [{ day: 1, gate: null, revision: 8 }] } : { rows: [] });
    expect(await store.resetForUser("u", "nidalheim")).toEqual({ day: 1, gate: null, revision: 8 });
    const all = sqls();
    for (const table of ["village_assignments", "village_instructions", "village_messages", "village_facts", "village_journal"]) {
      expect(all).toContain(`DELETE FROM ${table} WHERE user_id = $1 AND village_id = $2`);
    }
    expect(all.some((s) => s.startsWith("DELETE FROM village_members WHERE user_id = $1"))).toBe(true);
    expect(all.find((s) => s.startsWith("INSERT INTO village_state"))).toContain("DO UPDATE SET day = 1, gate = NULL, revision = village_state.revision + 1");
    expect(all.filter((s) => s.startsWith("DELETE")).every((s) => s.includes("user_id = $1"))).toBe(true);
    expect(all.at(-1)).toBe("COMMIT");
    expect(all.some((s) => s.startsWith("INSERT INTO village_assignments"))).toBe(true);
    const upsert = all.findIndex((s) => s.startsWith("INSERT INTO village_state"));
    const firstDelete = all.findIndex((s) => s.startsWith("DELETE"));
    const copy = all.findIndex((s) => s.startsWith("INSERT INTO village_assignments"));
    expect(upsert).toBeLessThan(firstDelete);
    expect(firstDelete).toBeLessThan(copy);
  });

  test("bumpState always raises the revision and applies only what is asked", async () => {
    respond = () => ({ rows: [{ day: 3, gate: "open", revision: 9 }] });
    await store.bumpState("u", "nidalheim");
    await store.bumpState("u", "nidalheim", { nextDay: true });
    await store.bumpState("u", "nidalheim", { gate: "open" });
    await store.bumpState("u", "nidalheim", { gate: null });
    expect(queries[0].sql).toContain("SET revision = revision + 1, updated_at = now() WHERE");
    expect(queries[1].sql).toContain("day = day + 1");
    expect(queries[2].sql).toContain("gate = $3");
    expect(queries[2].params).toEqual(["u", "nidalheim", "open"]);
    expect(queries[3].params).toEqual(["u", "nidalheim", null]);
  });

  test("bumpState fails loudly when the state does not exist", async () => {
    await expect(store.bumpState("u", "nidalheim")).rejects.toThrow("village_state missing");
  });
});

describe("assignments", () => {
  test("a new slot replaces the overlapping active slots of the same villager", async () => {
    respond = (sql) => {
      if (sql.includes("UPDATE village_assignments")) return { rows: [], rowCount: 1 };
      if (sql.includes("INSERT INTO village_assignments")) {
        return { rows: [{ id: "a-new", npc_id: "olaf", place: "gate_winch", from_hour: 8, to_hour: 14, label: "treuil", issued_by: "gunnar", source: "llm" }] };
      }
      return { rows: [] };
    };
    const result = await store.replaceAssignment("u", "nidalheim", { npc: "olaf", place: "gate_winch", from: 8, to: 14, label: "treuil", issuedBy: "gunnar" });
    expect(result).toEqual({ replaced: 1, assignment: { id: "a-new", npc: "olaf", place: "gate_winch", from: 8, to: 14, label: "treuil", issuedBy: "gunnar", source: "llm" } });
    const update = queries.find((q) => q.sql.startsWith("UPDATE village_assignments"))!;
    expect(update.sql).toContain("SET status = 'replaced'");
    expect(update.sql).toContain("npc_id = $3 AND status = 'active' AND from_hour < $5 AND to_hour > $4");
    expect(update.params).toEqual(["u", "nidalheim", "olaf", 8, 14]);
    expect(queries.find((q) => q.sql.startsWith("INSERT INTO village_assignments"))!.sql).toContain("'llm'");
  });

  test("listing reads only the active slots of this player", async () => {
    respond = () => ({ rows: [{ id: "a1", npc_id: "olaf", place: "yard", from_hour: "6", to_hour: "12", label: null, issued_by: null, source: "seed" }] });
    expect(await store.listAssignments("u", "nidalheim")).toEqual([{ id: "a1", npc: "olaf", place: "yard", from: 6, to: 12, label: "", issuedBy: null, source: "seed" }]);
    expect(queries[0].sql).toContain("WHERE user_id = $1 AND village_id = $2 AND status = 'active'");
  });

  test("removing marks the slot and never touches another player", async () => {
    respond = () => ({ rows: [], rowCount: 1 });
    expect(await store.removeAssignment("u", "nidalheim", "a1")).toBe(1);
    expect(queries[0].sql).toContain("SET status = 'removed'");
    expect(queries[0].params).toEqual(["u", "nidalheim", "a1"]);
  });
});

describe("instructions, messages, facts and journal", () => {
  test("only the issuer can revoke an instruction", async () => {
    respond = () => ({ rows: [], rowCount: 0 });
    expect(await store.revokeInstruction("u", "nidalheim", "i1", "gunnar")).toBe(0);
    expect(queries[0].sql).toContain("id = $3 AND issued_by = $4 AND status = 'active'");
  });

  test("messages keep what is not handled yet, plus the recent days", async () => {
    const at = new Date("2026-11-28T10:00:00Z");
    respond = () => ({ rows: [{ id: "m1", from_npc: "olaf", to_npc: "gunnar", text: "RAS", day: 3, created_at: at, handled_at: null }] });
    expect(await store.listMessages("u", "nidalheim", 2)).toEqual([{ id: "m1", from: "olaf", to: "gunnar", text: "RAS", day: 3, createdAt: at, handledAt: null }]);
    expect(queries[0].sql).toContain("(handled_at IS NULL OR day >= $3)");
  });

  test("marking handled does nothing without ids", async () => {
    expect(await store.markMessagesHandled("u", [])).toBe(0);
    expect(queries).toHaveLength(0);
    respond = () => ({ rows: [], rowCount: 2 });
    expect(await store.markMessagesHandled("u", ["m1", "m2"])).toBe(2);
    expect(queries[0].params).toEqual(["u", ["m1", "m2"]]);
  });

  test("a fact is stored with its payload as JSON and read back as an object", async () => {
    await store.insertFact("u", "nidalheim", "olaf", "attendance", { share: 0.5 }, 3);
    expect(queries[0].params).toEqual(["u", "nidalheim", "olaf", "attendance", "{\"share\":0.5}", 3]);
    const at = new Date();
    respond = () => ({ rows: [{ id: "f2", npc_id: "olaf", kind: "killed", payload: null, day: 3, created_at: at }, { id: "f1", npc_id: "olaf", kind: "attendance", payload: { share: 0.5 }, day: 3, created_at: at }] });
    expect(await store.listFacts("u", "nidalheim", 2)).toEqual([
      { id: "f1", npc: "olaf", kind: "attendance", payload: { share: 0.5 }, day: 3, createdAt: at },
      { id: "f2", npc: "olaf", kind: "killed", payload: {}, day: 3, createdAt: at },
    ]);
    expect(queries[1].sql).toContain("day >= $3 ORDER BY created_at DESC, id DESC LIMIT 300");
  });

  test("messages and facts are read newest first with a cap, then put back in order", async () => {
    const at = new Date();
    respond = () => ({ rows: [
      { id: "m2", from_npc: "olaf", to_npc: "gunnar", text: "second", day: 3, created_at: at, handled_at: null },
      { id: "m1", from_npc: "olaf", to_npc: "gunnar", text: "premier", day: 3, created_at: at, handled_at: null },
    ] });
    expect((await store.listMessages("u", "nidalheim", 2)).map((m) => m.text)).toEqual(["premier", "second"]);
    expect(queries[0].sql).toContain("ORDER BY created_at DESC, id DESC LIMIT 300");
  });

  test("the journal returns the last notes of one villager, oldest first", async () => {
    const at = new Date();
    respond = () => ({ rows: [{ npc_id: "olaf", day: 3, text: "recent", created_at: at }, { npc_id: "olaf", day: 2, text: "ancien", created_at: at }] });
    expect((await store.listJournal("u", "nidalheim", "olaf", 8)).map((n) => n.text)).toEqual(["ancien", "recent"]);
    expect(queries[0].sql).toContain("ORDER BY created_at DESC, id DESC LIMIT $4");
    expect(queries[0].params).toEqual(["u", "nidalheim", "olaf", 8]);
  });

  test("a role given by this player's village is stored per player", async () => {
    await store.setRoleOverride("u", "sten", "second");
    expect(queries[0].sql).toContain("ON CONFLICT (user_id, npc_id) DO UPDATE SET role = EXCLUDED.role");
    respond = () => ({ rows: [{ npc_id: "sten", role: "second" }] });
    expect(await store.loadRoleOverrides("u")).toEqual(new Map([["sten", "second"]]));
  });
});

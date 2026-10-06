import { jest } from "@jest/globals";

const poolQuery = jest.fn<(...args: unknown[]) => Promise<{ rows: unknown[] }>>();

jest.unstable_mockModule("../src/db.js", () => ({
  getPool: () => ({ query: poolQuery }),
}));

const { GlossaryStore, toGlossaryEntry, loadGlossaryEvent } = await import("../src/glossaryStore.js");

beforeEach(() => {
  poolQuery.mockReset();
});

const OLAF_ROW = {
  npc_id: "default",
  codex_title: "Olaf, gardien du village",
  codex_description: "Vieux guerrier viking.",
  first_met_at: "2026-10-06T08:00:00Z",
  last_reply: "Bien le bonjour.",
  last_reply_at: "2026-10-06T08:05:00Z",
};

describe("toGlossaryEntry", () => {
  it("maps a row to the camelCase entry the client reads", () => {
    expect(toGlossaryEntry(OLAF_ROW)).toEqual({
      npcId: "default",
      title: "Olaf, gardien du village",
      description: "Vieux guerrier viking.",
      firstMetAt: "2026-10-06T08:00:00Z",
      lastReply: "Bien le bonjour.",
      lastReplyAt: "2026-10-06T08:05:00Z",
    });
  });

  it("keeps a null last reply (discovered but no assistant message stored)", () => {
    const entry = toGlossaryEntry({ ...OLAF_ROW, last_reply: null, last_reply_at: null });
    expect(entry.lastReply).toBeNull();
    expect(entry.lastReplyAt).toBeNull();
  });
});

describe("GlossaryStore.list", () => {
  it("returns [] without querying when userId is missing", async () => {
    expect(await new GlossaryStore().list(null)).toEqual([]);
    expect(await new GlossaryStore().list(undefined)).toEqual([]);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it("queries by user and returns the mapped entries in discovery order", async () => {
    poolQuery.mockResolvedValue({ rows: [OLAF_ROW, { ...OLAF_ROW, npc_id: "mira", codex_title: "Mira" }] });
    const entries = await new GlossaryStore().list("u1");
    expect(poolQuery).toHaveBeenCalledTimes(1);
    expect(poolQuery.mock.calls[0][1]).toEqual(["u1"]);
    expect(entries.map((e) => e.npcId)).toEqual(["default", "mira"]);
    expect(entries[0].title).toBe("Olaf, gardien du village");
  });

  // Le filtrage se fait en SQL : on ne peut pas l'executer ici, on verifie donc le texte de la requete.
  it("asks SQL to skip NPCs without a title or a text, and to order by first meeting", async () => {
    poolQuery.mockResolvedValue({ rows: [] });
    await new GlossaryStore().list("u1");
    const sql = poolQuery.mock.calls[0][0] as string;
    expect(sql).toContain("COALESCE(n.codex_title, '') <> ''");
    expect(sql).toContain("COALESCE(n.codex_description, '') <> ''");
    expect(sql).toContain("ORDER BY d.first_met_at ASC");
  });

  it("takes the last reply from the most recent ASSISTANT message of this user and this NPC", async () => {
    poolQuery.mockResolvedValue({ rows: [] });
    await new GlossaryStore().list("u1");
    const sql = poolQuery.mock.calls[0][0] as string;
    expect(sql).toContain("m.role = 'assistant'");
    expect(sql).toContain("m.user_id = d.user_id AND m.npc_id = d.npc_id");
    expect(sql).toContain("ORDER BY m.created_at DESC");
    expect(sql).toContain("LIMIT 1");
  });

  it("formats dates as UTC ISO text in SQL, not through a JS Date", async () => {
    poolQuery.mockResolvedValue({ rows: [] });
    await new GlossaryStore().list("u1");
    const sql = poolQuery.mock.calls[0][0] as string;
    expect(sql).toContain(`to_char(d.first_met_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
    expect(sql).toContain(`to_char(lm.created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
  });
});

describe("loadGlossaryEvent", () => {
  it("wraps the entries in a glossary event", async () => {
    const list = jest.fn<(userId: string) => Promise<ReturnType<typeof toGlossaryEntry>[]>>()
      .mockResolvedValue([toGlossaryEntry(OLAF_ROW)]);
    const event = await loadGlossaryEvent({ list }, "u1");
    expect(event.type).toBe("glossary");
    expect(event.entries).toHaveLength(1);
    expect(event.error).toBeUndefined();
    expect(list).toHaveBeenCalledWith("u1");
  });

  it("sends an empty list with an error instead of throwing when the database fails", async () => {
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const list = jest.fn<(userId: string) => Promise<ReturnType<typeof toGlossaryEntry>[]>>()
      .mockRejectedValue(new Error("db down"));
    const event = await loadGlossaryEvent({ list }, "u1");
    expect(event).toEqual({ type: "glossary", entries: [], error: "erreur interne" });
    errorSpy.mockRestore();
  });
});

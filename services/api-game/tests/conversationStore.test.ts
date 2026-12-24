import { jest } from "@jest/globals";

const poolQuery = jest.fn<(...args: unknown[]) => Promise<{ rows: unknown[] }>>();
jest.unstable_mockModule("../src/db.js", () => ({
  getPool: () => ({
    query: poolQuery,
  }),
}));

const { ConversationStore } = await import("../src/conversationStore.js");

beforeEach(() => {
  poolQuery.mockReset();
});

describe("ConversationStore.loadRecent", () => {
  it("returns [] without querying when userId is missing", async () => {
    const rows = await new ConversationStore().loadRecent(null, "npc-a");
    expect(rows).toEqual([]);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it("returns rows in chronological order (DB returns DESC, store reverses)", async () => {
    poolQuery.mockResolvedValue({
      rows: [
        { role: "assistant", content: "second" },
        { role: "user", content: "first" },
      ],
    });
    const rows = await new ConversationStore().loadRecent("u1", "npc-a", 10);
    expect(rows).toEqual([
      { role: "user", content: "first" },
      { role: "assistant", content: "second" },
    ]);
    expect(poolQuery.mock.calls[0][1]).toEqual(["u1", "npc-a", 10]);
  });

  it("falls back to 'default' npc when npcId is missing", async () => {
    poolQuery.mockResolvedValue({ rows: [] });
    await new ConversationStore().loadRecent("u1", null);
    expect(poolQuery.mock.calls[0][1]).toEqual(["u1", "default", 20]);
  });
});

const store = () => new ConversationStore({ retryDelaysMs: [0, 0, 0] });
const inserts = () => poolQuery.mock.calls.filter((c) => (c[0] as string).includes("INSERT INTO chat_messages"));
const discoveries = () => poolQuery.mock.calls.filter((c) => (c[0] as string).includes("INSERT INTO npc_discoveries"));

describe("ConversationStore.append", () => {
  let logged: ReturnType<typeof jest.spyOn>;
  beforeEach(() => { logged = jest.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { logged.mockRestore(); });

  it("no-ops on empty content or missing userId", async () => {
    await store().append("u1", "npc-a", "user", "");
    await store().append(null, "npc-a", "user", "hi");
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it("inserts the line with the provided npcId and channel, 'default' when missing", async () => {
    poolQuery.mockResolvedValue({ rows: [] });
    await store().append("u1", "npc-a", "user", "hello", "audio");
    await store().append("u1", null, "user", "hi");
    expect((inserts()[0][1] as unknown[]).slice(1)).toEqual(["u1", "npc-a", "user", "hello", "audio"]);
    expect((inserts()[1][1] as unknown[]).slice(1)).toEqual(["u1", "default", "user", "hi", null]);
  });

  it("discovers the NPC on its reply only, without violating the foreign key on an unknown id", async () => {
    poolQuery.mockResolvedValue({ rows: [] });
    await store().append("u1", "npc-a", "user", "hi");
    expect(discoveries()).toHaveLength(0);
    await store().append("u1", "npc-a", "assistant", "hello");
    expect(discoveries()).toHaveLength(1);
    expect(discoveries()[0][0]).toContain("FROM npcs WHERE id = $2");
    expect(discoveries()[0][0]).toContain("ON CONFLICT (user_id, npc_id) DO NOTHING");
    expect(discoveries()[0][1]).toEqual(["u1", "npc-a"]);
  });

  it("retries then succeeds, with the same row id so a lost acknowledgement never duplicates the line", async () => {
    poolQuery.mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down")).mockResolvedValue({ rows: [] });
    await store().append("u1", "npc-a", "user", "hi");
    expect(inserts()).toHaveLength(3);
    expect(new Set(inserts().map((c) => (c[1] as unknown[])[0])).size).toBe(1);
    expect(inserts()[0][0]).toContain("ON CONFLICT (id) DO NOTHING");
    expect(logged).not.toHaveBeenCalled();
  });

  it("gives up after the last delay, logs user and NPC ids, never rejects", async () => {
    poolQuery.mockRejectedValue(new Error("down"));
    await store().append("u1", "npc-a", "user", "hi");
    expect(poolQuery).toHaveBeenCalledTimes(4);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0].join(" ")).toMatch(/u1.*npc-a.*down/);
  });

  it("keeps the order across stores: the NPC reply waits for the player line being retried", async () => {
    poolQuery.mockRejectedValueOnce(new Error("down")).mockResolvedValue({ rows: [] });
    await Promise.all([store().append("u1", "npc-a", "user", "hi"), store().append("u1", "npc-a", "assistant", "hello")]);
    expect(inserts().map((c) => (c[1] as unknown[])[3])).toEqual(["user", "user", "assistant"]);
  });

  it("a reset during a retry also erases the late line", async () => {
    poolQuery.mockRejectedValueOnce(new Error("down")).mockResolvedValue({ rows: [] });
    await Promise.all([store().append("u1", "npc-a", "user", "hi"), store().clearHistory("u1")]);
    expect(poolQuery.mock.calls.map((c) => (c[0] as string).trim().slice(0, 6))).toEqual(["INSERT", "INSERT", "DELETE", "DELETE"]);
  });
});

describe("ConversationStore.clearHistory", () => {
  it("deletes the chat history AND the discovered NPCs of the player", async () => {
    poolQuery.mockResolvedValue({ rows: [] });
    await new ConversationStore().clearHistory("u1");
    const sql = poolQuery.mock.calls.map((c: unknown[]) => c[0] as string);
    expect(sql).toHaveLength(2);
    expect(sql[0]).toContain("DELETE FROM chat_messages");
    expect(sql[1]).toContain("DELETE FROM npc_discoveries");
    expect(poolQuery.mock.calls[0][1]).toEqual(["u1"]);
    expect(poolQuery.mock.calls[1][1]).toEqual(["u1"]);
  });

  it("no-ops when userId is missing", async () => {
    await new ConversationStore().clearHistory(null);
    expect(poolQuery).not.toHaveBeenCalled();
  });
});

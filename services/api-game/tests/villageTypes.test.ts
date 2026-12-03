import { depthOf, lowerKeys, parseVillageEvent, parseWorldSync, statePayload, viewFrom } from "../src/villageTypes.js";
import { EMPTY_WORLD, VILLAGERS, makeSnapshot } from "./villageFixtures.js";

const FULL = {
  type: "world_sync",
  hour: 14.25,
  isNight: false,
  gate: "open",
  places: [{ id: "gate_front_right", name: "le poste de droite devant la grande porte", kind: "post", zone: "exterieur", tags: [] }],
  npcs: [{ id: "olaf", place: "gate_front_right", zone: "exterieur", activity: "work", alive: true }],
  player: {
    place: null,
    zone: "exterieur",
    hears: [{ id: "olaf", distance: 3 }, { id: "olaf", distance: 4 }, { id: 7 }],
    audible: [{ id: "olaf", distance: 3 }, { id: "sten", distance: 31 }],
  },
  perception: {
    npc: "olaf",
    sees: [{ who: "player", distance: 3 }, { who: "sten", distance: 6 }],
    nearby: [{ place: "gate_winch", distance: 9 }],
    reachable: ["gate_front_left", "home_olaf"],
    blocked: [{ place: "yard", reason: "gate_closed" }],
  },
};

describe("parseWorldSync", () => {
  test("reads the contract example as is", () => {
    expect(parseWorldSync(FULL)).toEqual({
      hour: 14.25,
      isNight: false,
      gate: "open",
      places: [{ id: "gate_front_right", name: "le poste de droite devant la grande porte", kind: "post", zone: "exterieur", tags: [] }],
      npcs: [{ id: "olaf", place: "gate_front_right", zone: "exterieur", activity: "work", alive: true, around: null }],
      player: { place: null, zone: "exterieur", hears: [{ id: "olaf", distance: 3 }], audible: [{ id: "olaf", distance: 3 }, { id: "sten", distance: 31 }] },
      perception: {
        npc: "olaf",
        sees: [{ who: "player", distance: 3 }, { who: "sten", distance: 6 }],
        nearby: [{ place: "gate_winch", distance: 9 }],
        reachable: ["gate_front_left", "home_olaf"],
        blocked: [{ place: "yard", reason: "gate_closed" }],
      },
    });
  });

  test("tolerates every missing field", () => {
    expect(parseWorldSync({ type: "world_sync" })).toEqual({ hour: null, isNight: null, gate: null, places: null, npcs: null, player: null, perception: null });
  });

  test("rejects anything that is not a world_sync", () => {
    expect(parseWorldSync(null)).toBeNull();
    expect(parseWorldSync("world_sync")).toBeNull();
    expect(parseWorldSync([])).toBeNull();
    expect(parseWorldSync({ type: "mission_sync" })).toBeNull();
  });

  test("ignores malformed values instead of failing", () => {
    const sync = parseWorldSync({
      type: "world_sync",
      hour: "midi",
      isNight: "oui",
      gate: "ajar",
      places: [null, 3, { name: "sans id" }, { id: "yard" }, { id: "yard", name: "doublon" }, { id: "hall", tags: ["gate_control", 4, ""] }],
      npcs: [{ place: "yard" }, { id: "sten", activity: "dancing", alive: "non" }, { id: "ulf", alive: false, place: 12 }],
      player: "ici",
      perception: { sees: [{ who: 4 }, { who: "sten", distance: -2 }], nearby: "rien", reachable: ["yard", 7, ""], blocked: [{ place: "hall" }, {}] },
    }, "olaf");
    expect(sync).toEqual({
      hour: null,
      isNight: null,
      gate: null,
      places: [
        { id: "yard", name: "", kind: "post", zone: "", tags: [] },
        { id: "hall", name: "", kind: "post", zone: "", tags: ["gate_control"] },
      ],
      npcs: [
        { id: "sten", place: null, zone: null, activity: "idle", alive: true, around: null },
        { id: "ulf", place: null, zone: null, activity: "idle", alive: false, around: null },
      ],
      player: null,
      perception: { npc: "olaf", sees: [{ who: "sten", distance: null }], nearby: [], reachable: ["yard"], blocked: [{ place: "hall", reason: "no_path" }] },
    });
  });

  test("keys are read without regard to case, as cooked Unreal builds rename them", () => {
    const sync = parseWorldSync({
      Type: "world_sync",
      Hour: 6,
      IsNight: true,
      Gate: "closed",
      Places: [{ iD: "yard", Name: "la cour", Kind: "post", Zone: "village", Tags: ["gate_control"] }],
      NPCs: [{ iD: "olaf", Place: "yard", Zone: "village", Activity: "sleep", Alive: false }],
      Player: { Place: "yard", Zone: "village" },
      Perception: { NPC: "olaf", Sees: [{ Who: "player", Distance: 2 }], Reachable: ["yard"] },
    });
    expect(sync?.hour).toBe(6);
    expect(sync?.isNight).toBe(true);
    expect(sync?.places).toEqual([{ id: "yard", name: "la cour", kind: "post", zone: "village", tags: ["gate_control"] }]);
    expect(sync?.npcs).toEqual([{ id: "olaf", place: "yard", zone: "village", activity: "sleep", alive: false, around: null }]);
    expect(sync?.player).toEqual({ place: "yard", zone: "village", hears: null, audible: null });
    expect(sync?.perception?.sees).toEqual([{ who: "player", distance: 2 }]);
  });

  test("reads who each villager has around him, in view and within earshot", () => {
    const sync = parseWorldSync({
      type: "world_sync",
      npcs: [{ id: "olaf", around: [{ id: "sten", distance: 4, view: true, voice: true }, { id: "player", distance: 30, view: true }, { distance: 2 }, { id: "sten", distance: 9 }] }, { id: "ulf" }],
    });
    expect(sync?.npcs?.[0].around).toEqual([
      { id: "sten", distance: 4, view: true, voice: true },
      { id: "player", distance: 30, view: true, voice: false },
    ]);
    expect(sync?.npcs?.[1].around).toBeNull();
  });

  test("a perception without npc is attributed to the addressed villager, or dropped", () => {
    expect(parseWorldSync({ type: "world_sync", perception: { sees: [] } }, "sten")?.perception?.npc).toBe("sten");
    expect(parseWorldSync({ type: "world_sync", perception: { sees: [] } })?.perception).toBeNull();
  });

  test("hour 24 wraps to 0 and out of range hours are ignored", () => {
    expect(parseWorldSync({ type: "world_sync", hour: 24 })?.hour).toBe(0);
    expect(parseWorldSync({ type: "world_sync", hour: 31 })?.hour).toBeNull();
    expect(parseWorldSync({ type: "world_sync", hour: -1 })?.hour).toBeNull();
  });
});

describe("parseVillageEvent", () => {
  test("reads the four contract events", () => {
    expect(parseVillageEvent({ type: "village_event", kind: "day_started" })).toEqual({ kind: "day_started", npc: null, params: {} });
    expect(parseVillageEvent({ type: "village_event", kind: "night_started" })).toEqual({ kind: "night_started", npc: null, params: {} });
    expect(parseVillageEvent({ type: "village_event", kind: "villager_attacked", npc: "sten", params: { damage: 25 } })).toEqual({ kind: "villager_attacked", npc: "sten", params: { damage: 25 } });
    expect(parseVillageEvent({ type: "village_event", kind: "npc_killed", npc: "sten" })).toEqual({ kind: "npc_killed", npc: "sten", params: {} });
  });

  test("a scene names who saw it, once each, closest first as sent", () => {
    expect(
      parseVillageEvent({
        type: "village_event",
        kind: "gate_contact",
        npc: "player",
        params: { side: "exterieur" },
        witnesses: [{ id: "olaf", distance: 2.5 }, { id: "ulf" }, { id: "olaf", distance: 9 }, { distance: 3 }],
      }),
    ).toEqual({ kind: "gate_contact", npc: "player", params: { side: "exterieur" }, witnesses: [{ id: "olaf", distance: 2.5 }, { id: "ulf", distance: null }] });
    expect(parseVillageEvent({ type: "village_event", kind: "encounter", npc: "sten", witnesses: [] })).toEqual({ kind: "encounter", npc: "sten", params: {} });
    expect(
      parseVillageEvent({ type: "village_event", kind: "relief", npc: "leif", params: { place: "gate_front_right" }, witnesses: [{ id: "olaf", distance: 8 }] }),
    ).toEqual({ kind: "relief", npc: "leif", params: { place: "gate_front_right" }, witnesses: [{ id: "olaf", distance: 8 }] });
  });

  test("rejects unknown kinds and keeps only plain params", () => {
    expect(parseVillageEvent({ type: "village_event", kind: "door_forced" })).toBeNull();
    expect(parseVillageEvent({ type: "village_event" })).toBeNull();
    expect(parseVillageEvent({ type: "other", kind: "day_started" })).toBeNull();
    expect(parseVillageEvent({ Type: "village_event", Kind: "villager_attacked", NPC: " sten ", Params: { Damage: 5, nested: { a: 1 }, list: [1] } })).toEqual({
      kind: "villager_attacked",
      npc: "sten",
      params: { damage: 5 },
    });
  });
});

test("lowerKeys lowers keys at every depth and leaves values alone", () => {
  expect(lowerKeys({ iD: "Olaf", List: [{ Who: "Player" }], n: null })).toEqual({ id: "Olaf", list: [{ who: "Player" }], n: null });
});

describe("statePayload", () => {
  test("has exactly the shape of the contract", () => {
    const payload = statePayload(makeSnapshot());
    expect(Object.keys(payload)).toEqual(["type", "revision", "day", "village", "npcs", "assignments", "gate"]);
    expect(payload).toMatchObject({ type: "village_state", revision: 12, day: 3, village: { id: "nidalheim", name: "Nidalheim" }, gate: null });
    expect(payload.npcs).toHaveLength(12);
    expect(payload.npcs.find((n) => n.id === "olaf")).toEqual({ id: "olaf", displayName: "Olaf", role: "guard", roleLabel: "garde", reportsTo: "gunnar", home: "home_olaf" });
    expect(payload.npcs.find((n) => n.id === "ragnvald")).toEqual({ id: "ragnvald", displayName: "Ragnvald", role: "chief", roleLabel: "dirigeant du village", reportsTo: null, home: "home_ragnvald" });
    expect(payload.assignments).toHaveLength(14);
    expect(payload.assignments.find((a) => a.npc === "olaf")).toEqual({ id: "s-olaf", npc: "olaf", place: "gate_front_right", from: 6, to: 12, label: "garde devant la grande porte" });
  });

  test("carries the gate decision when there is one", () => {
    expect(statePayload(makeSnapshot({ state: { day: 1, gate: "closed", revision: 2 } })).gate).toBe("closed");
  });
});

describe("viewFrom", () => {
  test("authority follows reports_to, one level only", () => {
    const chief = viewFrom(makeSnapshot(), "ragnvald", EMPTY_WORLD, []);
    expect(chief?.superior).toBeNull();
    expect(chief?.subordinates.map((v) => v.id)).toEqual(["gunnar"]);
    expect(chief?.others).toHaveLength(10);
    const second = viewFrom(makeSnapshot(), "gunnar", EMPTY_WORLD, []);
    expect(second?.superior?.id).toBe("ragnvald");
    expect(second?.subordinates).toHaveLength(10);
    expect(second?.others).toEqual([]);
    const guard = viewFrom(makeSnapshot(), "olaf", EMPTY_WORLD, []);
    expect(guard?.superior?.id).toBe("gunnar");
    expect(guard?.subordinates).toEqual([]);
    expect(guard?.others.map((v) => v.id)).toContain("ragnvald");
    expect(guard?.others.map((v) => v.id)).not.toContain("gunnar");
  });

  test("someone outside the village has no view", () => {
    expect(viewFrom(makeSnapshot(), "sigrid", EMPTY_WORLD, [])).toBeNull();
    expect(viewFrom(makeSnapshot(), "default", EMPTY_WORLD, [])).toBeNull();
  });
});

test("depthOf counts the links to the top and survives a loop", () => {
  expect(depthOf(VILLAGERS, VILLAGERS.find((v) => v.id === "ragnvald")!)).toBe(0);
  expect(depthOf(VILLAGERS, VILLAGERS.find((v) => v.id === "gunnar")!)).toBe(1);
  expect(depthOf(VILLAGERS, VILLAGERS.find((v) => v.id === "olaf")!)).toBe(2);
  const loop = [
    { ...VILLAGERS[0], reportsTo: "gunnar" },
    { ...VILLAGERS[1] },
  ];
  expect(depthOf(loop, loop[0])).toBe(1);
});

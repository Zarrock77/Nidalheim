import { parseWorldSync, type WorldSync } from "../src/villageTypes.js";
import { applyWorldSync, clearAttendance, closeAttendance, resetWorlds, trackAttendance, worldView, type AttendanceSlot } from "../src/villageWorld.js";
import { PLACES } from "./villageFixtures.js";

const SLOT: AttendanceSlot = { id: "s-olaf", npc: "olaf", place: "gate_front_right", from: 6, to: 12, label: "garde devant la grande porte" };
const NIGHT: AttendanceSlot = { id: "s-torvald", npc: "torvald", place: "gate_top_right", from: 20, to: 24, label: "veille" };
const DAWN: AttendanceSlot = { id: "s-bjorn", npc: "bjorn", place: "gate_top_right", from: 0, to: 6, label: "veille" };

function sync(fields: Record<string, unknown>): WorldSync {
  const parsed = parseWorldSync({ type: "world_sync", ...fields }, "olaf");
  if (!parsed) throw new Error("fixture");
  return parsed;
}

function at(userId: string, hour: number, place: string | null, npc = "olaf", alive = true): void {
  applyWorldSync(userId, sync({ hour, npcs: [{ id: npc, place, alive }] }));
}

beforeEach(() => resetWorlds());

describe("world registry", () => {
  test("an unknown player has an empty world", () => {
    expect(worldView("nobody", "olaf")).toEqual({ hour: null, isNight: null, gate: null, places: [], npcs: [], player: null, perception: null, sightings: [] });
  });

  test("the place registry is kept when later syncs omit it", () => {
    expect(applyWorldSync("u", sync({ hour: 8, places: PLACES }))).toEqual({ placesChanged: true });
    expect(applyWorldSync("u", sync({ hour: 9, gate: "open" }))).toEqual({ placesChanged: false });
    const view = worldView("u", "olaf");
    expect(view.places).toHaveLength(PLACES.length);
    expect(view.hour).toBe(9);
    expect(view.gate).toBe("open");
  });

  test("the same registry sent again is not a change, a different one replaces it", () => {
    applyWorldSync("u", sync({ places: PLACES }));
    expect(applyWorldSync("u", sync({ places: PLACES }))).toEqual({ placesChanged: false });
    expect(applyWorldSync("u", sync({ places: PLACES.slice(0, 2) }))).toEqual({ placesChanged: true });
    expect(worldView("u", null).places).toHaveLength(2);
  });

  test("absent fields never erase what is known", () => {
    applyWorldSync("u", sync({ hour: 7, isNight: false, gate: "closed", npcs: [{ id: "olaf", place: "yard" }], player: { zone: "village" } }));
    applyWorldSync("u", sync({}));
    const view = worldView("u", null);
    expect(view).toMatchObject({ hour: 7, isNight: false, gate: "closed", player: { place: null, zone: "village" } });
    expect(view.npcs).toEqual([{ id: "olaf", place: "yard", zone: null, activity: "idle", alive: true, around: null }]);
  });

  test("worlds are separate per player", () => {
    applyWorldSync("a", sync({ hour: 3 }));
    applyWorldSync("b", sync({ hour: 15 }));
    expect(worldView("a", null).hour).toBe(3);
    expect(worldView("b", null).hour).toBe(15);
  });

  test("a perception belongs to one villager and expires", () => {
    applyWorldSync("u", sync({ perception: { npc: "olaf", sees: [{ who: "player", distance: 3 }] } }), 1_000);
    expect(worldView("u", "olaf", 2_000).perception?.sees).toEqual([{ who: "player", distance: 3 }]);
    expect(worldView("u", "sten", 2_000).perception).toBeNull();
    expect(worldView("u", null, 2_000).perception).toBeNull();
    expect(worldView("u", "olaf", 40_000).perception).toBeNull();
  });
});

describe("attendance", () => {
  test("measures the share of the observed slot spent at the assigned place", () => {
    at("u", 6, "gate_front_right");
    expect(trackAttendance("u", [SLOT])).toEqual([]);
    at("u", 6.5, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 7, "yard");
    trackAttendance("u", [SLOT]);
    at("u", 7.5, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 8, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 12, "gate_front_right");
    const done = trackAttendance("u", [SLOT]);
    expect(done).toEqual([{ assignment: "s-olaf", npc: "olaf", place: "gate_front_right", from: 6, to: 12, label: "garde devant la grande porte", observedHours: 2, presentHours: 1.5, share: 0.75 }]);
  });

  test("time outside the slot is not counted", () => {
    at("u", 5.5, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 6.5, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 7, "gate_front_right");
    trackAttendance("u", [SLOT]);
    expect(closeAttendance("u")).toEqual([expect.objectContaining({ observedHours: 1, presentHours: 1, share: 1 })]);
  });

  test("a sync at each change of hour only is enough to measure a slot", () => {
    at("u", 6.01, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 7.02, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 8.03, "yard");
    trackAttendance("u", [SLOT]);
    expect(closeAttendance("u")).toEqual([expect.objectContaining({ observedHours: 2.02, presentHours: 1.01, share: 0.5 })]);
  });

  test("a jump in time is not credited", () => {
    at("u", 6, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 6.5, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 11, "gate_front_right");
    trackAttendance("u", [SLOT]);
    expect(closeAttendance("u")).toEqual([expect.objectContaining({ observedHours: 0.5 })]);
  });

  test("a dead or unknown villager is not measured", () => {
    at("u", 6, "gate_front_right", "olaf", false);
    trackAttendance("u", [SLOT]);
    at("u", 7, "gate_front_right", "olaf", false);
    trackAttendance("u", [SLOT]);
    at("u", 8, "gate_front_right", "sten");
    trackAttendance("u", [SLOT]);
    expect(closeAttendance("u")).toEqual([]);
  });

  test("a night slot closes when the clock passes midnight and the dawn slot starts", () => {
    applyWorldSync("u", sync({ hour: 23.5, npcs: [{ id: "torvald", place: "gate_top_right" }, { id: "bjorn", place: "gate_top_right" }] }));
    trackAttendance("u", [NIGHT, DAWN]);
    applyWorldSync("u", sync({ hour: 0.25 }));
    const done = trackAttendance("u", [NIGHT, DAWN]);
    expect(done).toEqual([expect.objectContaining({ assignment: "s-torvald", observedHours: 0.5, presentHours: 0.5, share: 1 })]);
    expect(closeAttendance("u")).toEqual([expect.objectContaining({ assignment: "s-bjorn", observedHours: 0.25 })]);
  });

  test("a slot that is no longer assigned is closed with what was measured", () => {
    at("u", 6, "yard");
    trackAttendance("u", [SLOT]);
    at("u", 7, "yard");
    trackAttendance("u", [SLOT]);
    at("u", 7.5, "yard");
    expect(trackAttendance("u", [])).toEqual([expect.objectContaining({ assignment: "s-olaf", observedHours: 1, presentHours: 0, share: 0 })]);
  });

  test("a measure too short to mean anything is dropped, and clearing forgets everything", () => {
    at("u", 6, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 6.01, "gate_front_right");
    trackAttendance("u", [SLOT]);
    expect(closeAttendance("u")).toEqual([]);
    at("u", 7, "gate_front_right");
    trackAttendance("u", [SLOT]);
    at("u", 8, "gate_front_right");
    trackAttendance("u", [SLOT]);
    clearAttendance("u");
    expect(closeAttendance("u")).toEqual([]);
  });

  test("nothing is measured without a clock or without a world", () => {
    expect(trackAttendance("nobody", [SLOT])).toEqual([]);
    applyWorldSync("u", sync({ npcs: [{ id: "olaf", place: "gate_front_right" }] }));
    expect(trackAttendance("u", [SLOT])).toEqual([]);
    expect(closeAttendance("u")).toEqual([]);
  });
});

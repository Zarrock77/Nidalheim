import {
  REFLEX_FACTS,
  REFLEX_FACT_CATALOG,
  REFLEX_TTL_MS,
  SUBJECT_REF,
  bindSubject,
  clearReflexes,
  describeReflex,
  factCatalogLines,
  reflexesOf,
  reflexesPayload,
  setReflexes,
  takeReflex,
  watchSignature,
  type ReflexSpec,
} from "../src/villageReflexes.js";
import { makeWorld, worldNpc } from "./villageFixtures.js";

const naming = {
  person: (id: string) => (id === "player" ? "le voyageur" : id.charAt(0).toUpperCase() + id.slice(1)),
  place: (id: string) => (id === "gate_winch" ? "le treuil de la grande porte" : id),
};

const seizeAtGate: ReflexSpec = {
  on: "gate_contact",
  who: "player",
  side: "exterieur",
  alone: true,
  then: [
    { verb: "say_aloud", to: SUBJECT_REF, text: "Halte !", loud: false },
    { verb: "seize", who: SUBJECT_REF },
  ],
};

const openForAnyone: ReflexSpec = { on: "gate_approach", who: null, side: null, alone: false, then: [{ verb: "set_gate", state: "open" }] };

beforeEach(() => clearReflexes());

describe("the facts a villager can watch for", () => {
  test("every fact is described, and listed for the prompt", () => {
    expect(Object.keys(REFLEX_FACT_CATALOG).sort()).toEqual([...REFLEX_FACTS].sort());
    for (const fact of REFLEX_FACTS) expect(REFLEX_FACT_CATALOG[fact]).toContain("{who}");
    expect(factCatalogLines()).toContain("- near : il arrive tout pres de toi, a moins de trois metres");
  });
});

describe("what a villager has prepared", () => {
  test("a new reflex on the same fact, person and side replaces the old one, others stay", () => {
    const first = setReflexes("u", "olaf", [seizeAtGate, openForAnyone], false, 1000);
    expect(first.list).toHaveLength(2);
    expect(first.added).toHaveLength(2);
    const again = setReflexes("u", "olaf", [{ ...seizeAtGate, alone: false }], false, 2000);
    expect(again.list.map((r) => [r.on, r.alone])).toEqual([["gate_approach", false], ["gate_contact", false]]);
    expect(again.dropped.map((r) => r.id)).toEqual([first.list[0].id]);
    expect(reflexesOf("u", "olaf", 2000)).toHaveLength(2);
    expect(reflexesOf("u", "sten", 2000)).toEqual([]);
  });

  test("preparing afresh replaces everything, even with nothing", () => {
    setReflexes("u", "olaf", [seizeAtGate, openForAnyone], false, 1000);
    const afresh = setReflexes("u", "olaf", [], true, 2000);
    expect(afresh.list).toEqual([]);
    expect(afresh.dropped).toHaveLength(2);
    expect(reflexesOf("u", "olaf", 2000)).toEqual([]);
  });

  test("a reflex serves once, and not once it is too old", () => {
    const { list } = setReflexes("u", "olaf", [seizeAtGate, openForAnyone], false, 1000);
    expect(takeReflex("u", "olaf", list[0].id, 2000)?.on).toBe("gate_contact");
    expect(takeReflex("u", "olaf", list[0].id, 2000)).toBeNull();
    expect(reflexesOf("u", "olaf", 1000 + REFLEX_TTL_MS + 1)).toEqual([]);
    expect(takeReflex("u", "olaf", list[1].id, 1000 + REFLEX_TTL_MS + 1)).toBeNull();
    expect(takeReflex("u", "sten", "r999")).toBeNull();
  });

  test("clearing one traveller's village leaves the others", () => {
    setReflexes("u", "olaf", [seizeAtGate], false);
    setReflexes("v", "olaf", [seizeAtGate], false);
    expect(clearReflexes("u")).toHaveLength(1);
    expect(reflexesOf("u", "olaf")).toEqual([]);
    expect(reflexesOf("v", "olaf")).toHaveLength(1);
  });
});

describe("a reflex in words and on the wire", () => {
  test("it reads as a sentence, with who it is about", () => {
    expect(describeReflex(seizeAtGate, naming)).toBe(
      "si le voyageur se colle a la grande porte alors qu'elle n'est pas ouverte (cote exterieur) : dire « Halte ! » (pour le voyageur) ; saisir le voyageur et l'ecarter de la grande porte [seulement si personne n'a deja reagi]",
    );
    expect(describeReflex(openForAnyone, naming)).toBe("si quelqu'un arrive de l'exterieur et s'approche de la grande porte : faire ouvrir la grande porte");
    const chase: ReflexSpec = { on: "sighted", who: null, side: "village", alone: false, then: [{ verb: "approach", who: SUBJECT_REF, text: null }, { verb: "go_to", place: "gate_winch", who: null, text: null }] };
    expect(describeReflex(chase, naming)).toBe(
      "si quelqu'un est apercu ailleurs que la ou on l'avait vu en dernier (cote village) : rejoindre cette personne ; aller ici : le treuil de la grande porte",
    );
  });

  test("the game receives gestures it already knows how to play", () => {
    const { list } = setReflexes("u", "olaf", [seizeAtGate, openForAnyone, { on: "near", who: "ulf", side: null, alone: false, then: [{ verb: "seize", who: "ulf", side: "exterieur" }, { verb: "go_to", place: "gate_winch", who: null, text: null }] }], false);
    expect(reflexesPayload("olaf", list, (text) => text.length * 10)).toEqual({
      type: "village_reflexes",
      npc: "olaf",
      reflexes: [
        { id: list[0].id, on: "gate_contact", who: "player", side: "exterieur", alone: true, acts: [{ act: "speak", who: SUBJECT_REF, ms: 70, loud: false }, { act: "seize", who: SUBJECT_REF }] },
        { id: list[1].id, on: "gate_approach", who: "", side: "", alone: false, acts: [{ act: "gate", state: "open" }] },
        { id: list[2].id, on: "near", who: "ulf", side: "", alone: false, acts: [{ act: "seize", who: "ulf", side: "exterieur" }, { act: "go", place: "gate_winch" }] },
      ],
    });
  });

  test("the person of the fact takes the place of « lui »", () => {
    expect(bindSubject({ verb: "say_aloud", to: SUBJECT_REF, text: "Halte !", loud: false }, "player")).toEqual({ verb: "say_aloud", to: "player", text: "Halte !", loud: false });
    expect(bindSubject({ verb: "say_aloud", to: null, text: "Alerte !", loud: true }, "player")).toEqual({ verb: "say_aloud", to: null, text: "Alerte !", loud: true });
    expect(bindSubject({ verb: "seize", who: SUBJECT_REF, side: "exterieur" }, "sten")).toEqual({ verb: "seize", who: "sten", side: "exterieur" });
    expect(bindSubject({ verb: "go_to", place: "yard", who: SUBJECT_REF, text: null }, "player")).toEqual({ verb: "go_to", place: "yard", who: "player", text: null });
    expect(bindSubject({ verb: "set_gate", state: "closed" }, "player")).toEqual({ verb: "set_gate", state: "closed" });
  });
});

describe("when a villager has reason to prepare", () => {
  const seeing = (around: Array<{ id: string; distance: number; view: boolean; voice: boolean }>, overrides = {}) =>
    makeWorld({ npcs: [worldNpc("olaf", "gate_front_right", { zone: "exterieur", around })], player: { place: null, zone: "exterieur", hears: null, audible: null }, ...overrides });

  test("only while the traveller is in his sight or within earshot", () => {
    expect(watchSignature(seeing([{ id: "player", distance: 20, view: true, voice: false }]), "olaf", null)).not.toBeNull();
    expect(watchSignature(seeing([{ id: "player", distance: 4, view: false, voice: true }]), "olaf", null)).not.toBeNull();
    expect(watchSignature(seeing([{ id: "player", distance: 30, view: false, voice: false }]), "olaf", null)).toBeNull();
    expect(watchSignature(seeing([{ id: "sten", distance: 3, view: true, voice: true }]), "olaf", null)).toBeNull();
    expect(watchSignature(seeing([]), "ulf", null)).toBeNull();
    const asleep = makeWorld({ npcs: [worldNpc("olaf", "home_olaf", { activity: "sleep", around: [{ id: "player", distance: 2, view: true, voice: true }] })] });
    expect(watchSignature(asleep, "olaf", null)).toBeNull();
  });

  test("his situation changes with where the traveller is, the gate, and whether the village knows him", () => {
    const near = [{ id: "player", distance: 20, view: true, voice: false }];
    const base = watchSignature(seeing(near), "olaf", { recognized: false, trials: [] });
    expect(watchSignature(seeing([{ id: "player", distance: 6, view: true, voice: true }]), "olaf", { recognized: false, trials: [] })).toBe(base);
    expect(watchSignature(seeing(near, { player: { place: null, zone: "village", hears: null, audible: null } }), "olaf", { recognized: false, trials: [] })).not.toBe(base);
    expect(watchSignature(seeing(near, { gate: "open" }), "olaf", { recognized: false, trials: [] })).not.toBe(base);
    expect(watchSignature(seeing(near, { gate: "opening" }), "olaf", { recognized: false, trials: [] })).toBe(base);
    expect(watchSignature(seeing(near), "olaf", { recognized: true, trials: [] })).not.toBe(base);
  });
});

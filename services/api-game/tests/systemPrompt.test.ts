import fs from "node:fs";
import path from "node:path";
import type { ClientInventoryItem, ClientMission, ClientPlayerProgress } from "../src/missionState.js";
import { buildSystemPrompt } from "../src/systemPrompt.js";
import { JOURNAL_HEADER, journalLines } from "../src/villagePrompt.js";
import type { Npc } from "../src/types.js";
import type { VillageFact, VillageMessage } from "../src/villageTypes.js";
import { EMPTY_WORLD, PLACES, makeSnapshot, makeView, makeWorld, seedAssignments, worldNpc } from "./villageFixtures.js";

interface LegacyCase {
  name: string;
  missions: ClientMission[];
  inventory?: ClientInventoryItem[];
  player?: ClientPlayerProgress;
  expected: string;
}

const legacy = JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests", "fixtures", "legacyPrompts.json"), "utf8")) as { npc: Npc; cases: LegacyCase[] };

const OLAF: Npc = { id: "olaf", name: "Olaf", systemPrompt: "PROMPT DE SECOURS", voiceId: null, ttsModel: null, llmModel: null };

const MISSION: ClientMission = {
  id: "retrieve_gold_ingot",
  name: "Le lingot d'or",
  objectiveItemId: "gold_ingot",
  objectiveQuantity: 1,
  objectiveDescription: "Rapporte le lingot d'or.",
  missionPrompt: "Tu es le gardien de la porte : exige le lingot.",
  hasObjectiveItem: false,
  started: false,
  completed: false,
};

const TECHNICAL = /gate_front|gate_top|gate_winch|home_|\bs-olaf\b|i-watch|village_state|world_sync|reports_to|gives_missions/;

describe("a character outside the village", () => {
  test.each(legacy.cases.map((c) => [c.name, c] as const))("gets exactly the prompt of before: %s", (_name, c) => {
    expect(buildSystemPrompt(legacy.npc, c.missions, c.inventory, c.player)).toBe(c.expected);
    expect(buildSystemPrompt(legacy.npc, c.missions, c.inventory, c.player, null)).toBe(c.expected);
  });

  test("nothing of the village leaks into it", () => {
    const prompt = buildSystemPrompt(legacy.npc, []);
    expect(prompt).not.toContain("ORGANISATION");
    expect(prompt).not.toContain("PLANNING");
    expect(prompt.startsWith("Tu es Olaf, gardien du village.")).toBe(true);
  });
});

describe("a guard of the village", () => {
  const perception = {
    npc: "olaf",
    sees: [{ who: "player", distance: 3 }, { who: "sten", distance: 6 }, { who: "bandit", distance: 9 }],
    nearby: [{ place: "gate_winch", distance: 9 }],
    reachable: ["gate_front_left", "home_olaf"],
    blocked: [{ place: "yard", reason: "gate_closed" }, { place: "hall", reason: "no_path" }],
  };
  const view = () => makeView("olaf", { world: makeWorld({ hour: 10.25, perception }) });
  const prompt = () => buildSystemPrompt(OLAF, [MISSION], [{ id: "sword", name: "Epee", qty: 1, dungeon: false, lore: "" }], { level: 2, maxLevel: 10 }, view());

  test("starts with persona then role, generated from the data and not from the stored prompt", () => {
    const text = prompt();
    expect(text.startsWith("PERSONA (qui tu es, immuable) :\nOlaf, garde.\n\nROLE :\nTu es Olaf, garde, a Nidalheim. Olaf, c'est toi : ne parle jamais d'Olaf a la troisieme personne.")).toBe(true);
    expect(text).toContain("Tu tiens ton poste.");
    const chief = buildSystemPrompt(OLAF, [], [], undefined, makeView("ragnvald"));
    expect(chief).toContain("Tu es Ragnvald, dirigeant du village, a Nidalheim.");
    expect(chief).not.toContain("du village du village");
    expect(text).not.toContain("PROMPT DE SECOURS");
  });

  test("describes the organisation around him", () => {
    const text = prompt();
    expect(text).toContain("- Ton superieur direct : Gunnar, bras droit du dirigeant.");
    expect(text).toContain("- Personne n'est sous tes ordres : tu ne commandes personne.");
    expect(text).toContain("Ragnvald (dirigeant du village)");
    expect(text).toContain("Sten (garde, sous les ordres de Gunnar)");
  });

  test("says where he is, what he sees and where he can go, in sentences", () => {
    const text = prompt();
    expect(text).toContain("- Nous sommes au jour 3. Il est environ 10 h 15. Il fait jour.");
    expect(text).toContain("- Tu te trouves ici : le poste de droite devant la grande porte, a l'exterieur du village.");
    expect(text).toContain("- La grande porte est fermee.");
    expect(text).toContain("- Tu vois : le voyageur (a 3 m) ; Sten (a 6 m), qui se tient ici : le poste de gauche devant la grande porte.");
    expect(text).toContain("- Tout pres de toi : le treuil de la grande porte (a 9 m).");
    expect(text).toContain("- Tu peux te rendre : le poste de gauche devant la grande porte ; chez toi.");
    expect(text).toContain("- Hors d'atteinte pour l'instant : la cour du village (la grande porte est fermee) ; la grande salle (aucun chemin n'y mene).");
  });

  test("gives his planning and what the planning expects right now", () => {
    const text = prompt();
    expect(text).toContain("- De 6 h a 12 h, garde devant la grande porte (le poste de droite devant la grande porte), creneau donne par Gunnar.");
    expect(text).toContain("- En dehors de ces heures, tu dors chez toi.");
    expect(text).toContain("- En ce moment (10 h 15), ton planning te veut a ce travail : garde devant la grande porte (le poste de droite devant la grande porte).");
    const night = buildSystemPrompt(OLAF, [], [], undefined, makeView("olaf", { world: makeWorld({ hour: 2, isNight: true }) }));
    expect(night).toContain("- En ce moment (2 h), tu n'as pas de creneau : ton planning te veut chez toi, a dormir.");
    expect(night).toContain("Il fait nuit.");
    expect(night).not.toContain("creneau precedent");
    const handover = buildSystemPrompt(OLAF, [], [], undefined, makeView("olaf", { world: makeWorld({ hour: 12.5 }) }));
    expect(handover).toContain("- Ton creneau precedent (garde devant la grande porte, le poste de droite devant la grande porte) a fini a 12 h ; Leif prend la suite a ce lieu et n'y est pas encore.");
  });

  test("lists the instructions of his superior that apply to him, and only those", () => {
    const text = prompt();
    expect(text).toContain("CONSIGNES DE TON SUPERIEUR :");
    expect(text).toContain("- Gunnar, a tous ceux qui exercent le metier de garde : « Observe qui approche de la porte. »");
    expect(text).not.toContain("Tiens la grande porte gardee jour et nuit.");
  });

  test("shows received messages, new ones flagged", () => {
    const at = new Date("2026-11-28T10:00:00Z");
    const messages: VillageMessage[] = [
      { id: "m1", from: "gunnar", to: "olaf", text: "Ouvre l'oeil ce matin.", day: 3, createdAt: at, handledAt: null },
      { id: "m2", from: "gunnar", to: "olaf", text: "Bon travail hier.", day: 2, createdAt: at, handledAt: at },
      { id: "m3", from: "gunnar", to: "sten", text: "Pas pour Olaf.", day: 3, createdAt: at, handledAt: null },
    ];
    const text = buildSystemPrompt(OLAF, [], [], undefined, makeView("olaf", { snapshot: makeSnapshot({ messages }) }));
    expect(text).toContain("MESSAGES RECUS :");
    expect(text).toContain("- [nouveau] Gunnar, jour 3 : « Ouvre l'oeil ce matin. »");
    expect(text).toContain("- Gunnar, jour 2 : « Bon travail hier. »");
    expect(text).not.toContain("Pas pour Olaf.");
  });

  test("carries his own journal", () => {
    const journal = [{ npc: "olaf", day: 2, text: "Un voyageur nomme Erik est passe.", createdAt: new Date() }];
    expect(buildSystemPrompt(OLAF, [], [], undefined, makeView("olaf", { journal }))).toContain(`${JOURNAL_HEADER}\n- Jour 2 : Un voyageur nomme Erik est passe.`);
    expect(prompt()).toContain(`${JOURNAL_HEADER}\n- (rien pour l'instant)`);
    expect(JOURNAL_HEADER).toContain("cela a pu changer depuis");
  });

  test("a note of today says how long ago it was written, so that an old fact is not taken for the present", () => {
    const now = Date.UTC(2026, 10, 30, 14, 0, 0);
    const today = makeView("olaf").snapshot.state.day;
    const ago = (minutes: number, text: string) => ({ npc: "olaf", day: today, text, createdAt: new Date(now - minutes * 60_000) });
    const journal = [ago(70, "Le voyageur etait contre la porte."), ago(12, "Sten l'a ecarte."), ago(3, "Il est reparti."), ago(0.2, "Il revient."), { ...ago(0, "Hier."), day: today - 1 }];
    const view = makeView("olaf", { journal });
    expect(journalLines(view, now).slice(1)).toEqual([
      "- Bien plus tot aujourd'hui : Le voyageur etait contre la porte.",
      "- Plus tot aujourd'hui : Sten l'a ecarte.",
      "- Il y a quelques instants : Il est reparti.",
      "- A l'instant : Il revient.",
      `- Jour ${today - 1} : Hier.`,
    ]);
  });

  test("gets the dungeon trials because his role gives missions, with his own identity kept", () => {
    const text = prompt();
    expect(text).toContain("tu restes Olaf et tu ne te presentes jamais sous un autre nom");
    expect(text).toContain("- « Le lingot d'or » [PAS ENCORE CONFIEE : tu ne la lui as jamais donnee] : Rapporte le lingot d'or.");
    expect(text).toContain("Regles des epreuves :");
    expect(text).toContain("AGUERRISSEMENT DU JOUEUR : niveau 2 sur 10");
    expect(text).toContain("- Epee x1 [equipement personnel]");
  });

  test("never shows a technical identifier", () => {
    expect(prompt()).not.toMatch(TECHNICAL);
    const unknownPlaces = buildSystemPrompt(OLAF, [MISSION], [], undefined, makeView("olaf", { world: { ...EMPTY_WORLD, hour: 7, npcs: [worldNpc("olaf", "gate_front_right")], perception } }));
    expect(unknownPlaces).not.toMatch(TECHNICAL);
    expect(unknownPlaces).toContain("- De 6 h a 12 h, garde devant la grande porte, creneau donne par Gunnar.");
  });

  test("puts the stable part before the moving part", () => {
    const text = prompt();
    const stable = text.indexOf("ORGANISATION DU VILLAGE :");
    const places = text.indexOf("LIEUX DU VILLAGE :");
    const rules = text.indexOf("REGLES DU VILLAGE :");
    const moving = text.indexOf("OU TU ES ET CE QUE TU VOIS :");
    expect(stable).toBeGreaterThan(0);
    expect(places).toBeGreaterThan(stable);
    expect(rules).toBeGreaterThan(places);
    expect(moving).toBeGreaterThan(rules);
    expect(text.indexOf("TON PLANNING :")).toBeGreaterThan(moving);
    const other = buildSystemPrompt(OLAF, [MISSION], [], undefined, makeView("olaf", { world: makeWorld({ hour: 23, isNight: true, gate: "open" }) }));
    expect(other.slice(0, moving)).toBe(text.slice(0, moving));
  });

  test("lists the places he knows, his home apart, without the homes of others", () => {
    const text = prompt();
    expect(text).toContain("- le treuil de la grande porte (poste, dans le village, d'ici on actionne la grande porte)");
    expect(text).toContain("- la maison d'Olaf : c'est chez toi, tu y dors");
    expect(text).not.toContain("la maison de Gunnar");
    expect(PLACES.some((p) => p.id === "home_gunnar")).toBe(true);
  });
});

describe("the second and the chief", () => {
  test("the second sees the planning, the measured facts and the reports of those under him", () => {
    const at = new Date("2026-11-28T10:00:00Z");
    const facts: VillageFact[] = [
      { id: "f1", npc: "sten", kind: "attendance", payload: { from: 6, to: 12, label: "garde devant la grande porte", place: "gate_front_left", share: 0.4, observedHours: 4.5, presentHours: 1.8 }, day: 2, createdAt: at },
      { id: "f2", npc: "sten", kind: "attacked", payload: { damage: 25 }, day: 3, createdAt: at },
      { id: "f3", npc: "leif", kind: "killed", payload: {}, day: 3, createdAt: at },
      { id: "f4", npc: "olaf", kind: "mystery", payload: {}, day: 3, createdAt: at },
    ];
    const messages: VillageMessage[] = [{ id: "m1", from: "olaf", to: "gunnar", text: "Un inconnu a rode cette nuit.", day: 3, createdAt: at, handledAt: null }];
    const world = makeWorld({ npcs: [worldNpc("sten", "gate_front_left", { activity: "talking" }), worldNpc("leif", null, { alive: false }), worldNpc("gunnar", "yard")] });
    const text = buildSystemPrompt(OLAF, [MISSION], [], undefined, makeView("gunnar", { snapshot: makeSnapshot({ facts, messages }), world }));
    expect(text).toContain("CEUX QUI SONT SOUS TES ORDRES DIRECTS :");
    expect(text).toContain("- Sten (garde) :\n  Planning : de 6 h a 12 h, garde devant la grande porte (le poste de gauche devant la grande porte).\n  En ce moment : le poste de gauche devant la grande porte, en conversation.");
    expect(text).toContain("  Faits mesures : jour 2, creneau de 6 h a 12 h (garde devant la grande porte) : present au lieu prevu 40 % du temps observe, 4,5 h observees sur 6 ; jour 3 : frappe par le voyageur (25 points de degats).");
    expect(text).toContain("- Leif (garde) :\n  Planning : de 12 h a 18 h, garde devant la grande porte (le poste de droite devant la grande porte).\n  En ce moment : mort.\n  Faits mesures : jour 3 : mort.");
    expect(text).toContain("  Compte rendu [nouveau] du jour 3 : « Un inconnu a rode cette nuit. »");
    expect(text).toContain("TES CONSIGNES EN VIGUEUR :\n- A tous ceux qui exercent le metier de garde : « Observe qui approche de la porte. »");
    expect(text).toContain("CONSIGNES DE TON SUPERIEUR :\n- Ragnvald, a toi : « Tiens la grande porte gardee jour et nuit. »");
    expect(text).not.toContain("mystery");
    expect(text).not.toMatch(TECHNICAL);
  });

  test("the second does not hand out the trials: his role does not give missions", () => {
    const text = buildSystemPrompt(OLAF, [MISSION], [], undefined, makeView("gunnar"));
    expect(text).not.toContain("Le lingot d'or");
    expect(text).not.toContain("Regles des epreuves :");
    expect(text).toContain("- Les epreuves qui ouvrent le village au voyageur sont l'affaire de ceux qui exercent ce metier : garde. Tu n'en confies et n'en valides aucune.");
    expect(text).toContain("INVENTAIRE DU JOUEUR");
  });

  test("the healer asks for her own errand without touching the admission trials, and the others send the traveller to her", () => {
    const seed = makeSnapshot();
    const snapshot = makeSnapshot({
      roles: [...seed.roles, { id: "healer", villageId: "nidalheim", label: "guerisseuse", description: "", givesMissions: false, reportsDaily: false }],
      villagers: [...seed.villagers, { id: "sigrid", villageId: "nidalheim", name: "Sigrid", role: "healer", reportsTo: null, persona: "Vieille sorciere.", home: "home_sigrid" }],
    });
    const hers = buildSystemPrompt(OLAF, [{ ...MISSION, giver: "sigrid" }], [], undefined, makeView("sigrid", { snapshot }));
    expect(hers).toContain("Le lingot d'or");
    expect(hers).toContain("Regles des epreuves :");
    expect(hers).not.toContain("le gardien de la porte en general");

    const traveller = { recognized: true, trials: [], errands: [{ giver: "sigrid", name: "Pour un malade" }] };
    const line = "- Sigrid cherche le voyageur : « Pour un malade ».";
    expect(buildSystemPrompt(OLAF, [], [], undefined, { ...makeView("olaf", { snapshot }), traveller })).toContain(line);
    expect(buildSystemPrompt(OLAF, [], [], undefined, { ...makeView("sigrid", { snapshot }), traveller })).not.toContain(line);
  });

  test("the sick man knows he is in bed at Sigrid's, the others know why his post is empty, and he remembers his cure", () => {
    const prompt = (self: string, healed: boolean) => {
      const traveller = { recognized: true, trials: [], patients: [{ npc: "olaf", illness: "Olaf brule de fievre.", healed }] };
      return buildSystemPrompt(OLAF, [], [], undefined, { ...makeView(self), traveller });
    };
    expect(prompt("olaf", false)).toContain("- Tu es malade, alite dans la hutte de Sigrid");
    expect(prompt("olaf", true)).toContain("te voila gueri. Ce que le voyageur a fait pour cela : « Olaf brule de fievre. »");
    expect(prompt("ragnvald", false)).toContain("est malade, alite dans la hutte de Sigrid : il ne tient plus son poste.");
    expect(prompt("ragnvald", true)).not.toContain("hutte de Sigrid");
  });

  test("the chief has no superior and commands only his second", () => {
    const text = buildSystemPrompt(OLAF, [], [], undefined, makeView("ragnvald"));
    expect(text).toContain("- Tu n'as pas de superieur : personne ne te donne d'ordre.");
    expect(text).toContain("- Sous tes ordres directs : Gunnar (bras droit du dirigeant). Tu n'as autorite que sur eux.");
    expect(text).toContain("Olaf (garde, sous les ordres de Gunnar)");
    expect(text).not.toContain("CONSIGNES DE TON SUPERIEUR :");
    expect(text).toContain("TES CONSIGNES EN VIGUEUR :\n- A Gunnar : « Tiens la grande porte gardee jour et nuit. »");
  });

  test("changing an assignment changes the prompt by itself", () => {
    const before = buildSystemPrompt(OLAF, [], [], undefined, makeView("olaf"));
    const moved = seedAssignments().map((a) => (a.id === "s-olaf" ? { ...a, place: "gate_winch", from: 14, to: 18, label: "service du treuil de la grande porte" } : a));
    const after = buildSystemPrompt(OLAF, [], [], undefined, makeView("olaf", { snapshot: makeSnapshot({ assignments: moved }) }));
    expect(before).toContain("- De 6 h a 12 h, garde devant la grande porte");
    expect(after).toContain("- De 14 h a 18 h, service du treuil de la grande porte (le treuil de la grande porte), creneau donne par Gunnar.");
    expect(after).not.toContain("- De 6 h a 12 h, garde devant la grande porte");
  });
});

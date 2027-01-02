import {
  viewFrom,
  type Assignment,
  type Instruction,
  type JournalNote,
  type VillagePlace,
  type VillageRole,
  type VillageSnapshot,
  type VillageView,
  type Villager,
  type WorldNpc,
  type WorldView,
} from "../src/villageTypes.js";

export const VILLAGE = { id: "nidalheim", name: "Nidalheim", lore: "Village du fjord.", customs: "On laisse parler celui a qui l'on s'adresse." };

export const ROLES: VillageRole[] = [
  { id: "chief", villageId: "nidalheim", label: "dirigeant du village", description: "Tu diriges le village.", givesMissions: false, reportsDaily: false },
  { id: "second", villageId: "nidalheim", label: "bras droit du dirigeant", description: "Tu organises le travail des gardes.", givesMissions: false, reportsDaily: true },
  { id: "guard", villageId: "nidalheim", label: "garde", description: "Tu tiens ton poste.", givesMissions: true, reportsDaily: false },
];

export const GUARD_IDS = ["olaf", "sten", "bjorn", "leif", "torvald", "eirik", "harald", "ivar", "ulf", "knut"];

function capital(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1);
}

export const VILLAGERS: Villager[] = [
  { id: "ragnvald", villageId: "nidalheim", name: "Ragnvald", role: "chief", reportsTo: null, persona: "Chef taiseux.", home: "home_ragnvald" },
  { id: "gunnar", villageId: "nidalheim", name: "Gunnar", role: "second", reportsTo: "ragnvald", persona: "Bras droit nerveux.", home: "home_gunnar" },
  ...GUARD_IDS.map((id) => ({ id, villageId: "nidalheim", name: capital(id), role: "guard", reportsTo: "gunnar", persona: `${capital(id)}, garde.`, home: `home_${id}` })),
];

export const PLACES: VillagePlace[] = [
  { id: "gate_front_right", name: "le poste de droite devant la grande porte", kind: "post", zone: "exterieur", tags: [] },
  { id: "gate_front_left", name: "le poste de gauche devant la grande porte", kind: "post", zone: "exterieur", tags: [] },
  { id: "gate_top_right", name: "la plateforme de droite au-dessus de la grande porte", kind: "post", zone: "remparts", tags: ["gate_control"] },
  { id: "gate_top_left", name: "la plateforme de gauche au-dessus de la grande porte", kind: "post", zone: "remparts", tags: ["gate_control"] },
  { id: "gate_winch", name: "le treuil de la grande porte", kind: "post", zone: "village", tags: ["gate_control"] },
  { id: "yard", name: "la cour du village", kind: "post", zone: "village", tags: [] },
  { id: "hall", name: "la grande salle", kind: "post", zone: "village", tags: [] },
  { id: "home_olaf", name: "la maison d'Olaf", kind: "home", zone: "village", tags: [] },
  { id: "home_gunnar", name: "la maison de Gunnar", kind: "home", zone: "village", tags: [] },
  { id: "home_ragnvald", name: "la maison de Ragnvald", kind: "home", zone: "village", tags: [] },
];

function slot(id: string, npc: string, place: string, from: number, to: number, label: string, issuedBy: string | null): Assignment {
  return { id, npc, place, from, to, label, issuedBy, source: "seed" };
}

export function seedAssignments(): Assignment[] {
  return [
    slot("s-bjorn", "bjorn", "gate_top_right", 0, 6, "veille de nuit sur la plateforme de la grande porte", "gunnar"),
    slot("s-olaf", "olaf", "gate_front_right", 6, 12, "garde devant la grande porte", "gunnar"),
    slot("s-leif", "leif", "gate_front_right", 12, 18, "garde devant la grande porte", "gunnar"),
    slot("s-torvald-1", "torvald", "gate_front_right", 18, 20, "garde devant la grande porte", "gunnar"),
    slot("s-torvald-2", "torvald", "gate_top_right", 20, 24, "veille de nuit sur la plateforme de la grande porte", "gunnar"),
    slot("s-eirik", "eirik", "gate_top_left", 0, 6, "veille de nuit sur la plateforme de la grande porte", "gunnar"),
    slot("s-sten", "sten", "gate_front_left", 6, 12, "garde devant la grande porte", "gunnar"),
    slot("s-harald", "harald", "gate_front_left", 12, 18, "garde devant la grande porte", "gunnar"),
    slot("s-ivar-1", "ivar", "gate_front_left", 18, 20, "garde devant la grande porte", "gunnar"),
    slot("s-ivar-2", "ivar", "gate_top_left", 20, 24, "veille de nuit sur la plateforme de la grande porte", "gunnar"),
    slot("s-ulf", "ulf", "gate_winch", 6, 13, "service du treuil de la grande porte", "gunnar"),
    slot("s-knut", "knut", "gate_winch", 13, 20, "service du treuil de la grande porte", "gunnar"),
    slot("s-gunnar", "gunnar", "yard", 6, 20, "conduite de la garde dans la cour", "ragnvald"),
    slot("s-ragnvald", "ragnvald", "hall", 8, 18, "affaires du village dans la grande salle", null),
  ];
}

/** Un second village : deux habitants sans chef, un seul lieu, loin de la grande porte. */
export const HRAFNBORG = {
  village: { id: "hrafnborg", name: "Hrafnborg", lore: "Bourg de marchands.", customs: "Un marche conclu ne se defait pas." },
  roles: [{ id: "hrafnborg_smith", villageId: "hrafnborg", label: "forgeron", description: "Tu tiens la forge.", givesMissions: false, reportsDaily: false }] as VillageRole[],
  villagers: ["asmund", "orm"].map((id): Villager => ({ id, villageId: "hrafnborg", name: capital(id), role: "hrafnborg_smith", reportsTo: null, persona: `${capital(id)}, forgeron.`, home: `home_${id}` })),
};
export const HRAFNBORG_PLACE: VillagePlace = { id: "hrafnborg_forge", name: "la forge", kind: "post", zone: "exterieur", tags: ["Village:hrafnborg"] };
export const HRAFNBORG_SLOTS: Assignment[] = [slot("s-asmund", "asmund", "hrafnborg_forge", 6, 18, "travail a la forge", null)];

export function seedInstructions(): Instruction[] {
  const at = new Date("2026-11-28T08:00:00Z");
  return [
    { id: "i-chief", issuedBy: "ragnvald", targetNpc: "gunnar", targetRole: null, text: "Tiens la grande porte gardee jour et nuit.", source: "seed", createdAt: at },
    { id: "i-watch", issuedBy: "gunnar", targetNpc: null, targetRole: "guard", text: "Observe qui approche de la porte.", source: "seed", createdAt: at },
    { id: "i-winch", issuedBy: "gunnar", targetNpc: null, targetRole: "guard", text: "Seul le garde au treuil ouvre ou ferme la grande porte.", source: "seed", createdAt: at },
  ];
}

export function makeSnapshot(overrides: Partial<VillageSnapshot> = {}): VillageSnapshot {
  return {
    village: VILLAGE,
    roles: ROLES,
    villagers: VILLAGERS.map((v) => ({ ...v })),
    state: { day: 3, gate: null, revision: 12 },
    assignments: seedAssignments(),
    instructions: seedInstructions(),
    messages: [],
    facts: [],
    ...overrides,
  };
}

export function worldNpc(id: string, place: string | null, overrides: Partial<WorldNpc> = {}): WorldNpc {
  return { id, place, zone: "village", activity: "work", alive: true, around: null, ...overrides };
}

export function makeWorld(overrides: Partial<WorldView> = {}): WorldView {
  return {
    hour: 10,
    isNight: false,
    gate: "closed",
    places: PLACES,
    npcs: [
      worldNpc("olaf", "gate_front_right", { zone: "exterieur" }),
      worldNpc("sten", "gate_front_left", { zone: "exterieur" }),
      worldNpc("ulf", "gate_winch"),
      worldNpc("gunnar", "yard"),
      worldNpc("ragnvald", "hall"),
    ],
    player: { place: null, zone: "exterieur", hears: null, audible: null },
    perception: null,
    sightings: [],
    ...overrides,
  };
}

export const EMPTY_WORLD: WorldView = { hour: null, isNight: null, gate: null, places: [], npcs: [], player: null, perception: null, sightings: [] };

export function makeView(
  npcId: string,
  options: { snapshot?: VillageSnapshot; world?: WorldView; journal?: JournalNote[] } = {},
): VillageView {
  const view = viewFrom(options.snapshot ?? makeSnapshot(), npcId, options.world ?? makeWorld(), options.journal ?? []);
  if (!view) throw new Error(`fixture: ${npcId} is not a villager`);
  return view;
}

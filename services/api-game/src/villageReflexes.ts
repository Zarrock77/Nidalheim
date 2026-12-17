import { listens, sensed } from "./villageSenses.js";
import { PLAYER_ID, type Traveller, type WorldView } from "./villageTypes.js";
import type { ReflexAction } from "./villageVerbs.js";

export const REFLEX_FACTS = ["gate_approach", "gate_contact", "gate_crossed", "gate_operated", "sighted", "near"] as const;
export type ReflexFact = (typeof REFLEX_FACTS)[number];

export const REFLEX_FACT_CATALOG: Record<ReflexFact, string> = {
  gate_approach: "{who} arrive de l'exterieur et s'approche de la grande porte",
  gate_contact: "{who} se colle a la grande porte alors qu'elle n'est pas ouverte (side : le cote ou il se tient)",
  gate_crossed: "{who} franchit la grande porte (side : le cote ou il arrive)",
  gate_operated: "{who} se met a tourner le treuil de la grande porte",
  sighted: "{who} est apercu ailleurs que la ou on l'avait vu en dernier (side : la zone ou il apparait)",
  near: "{who} arrive tout pres de toi, a moins de trois metres",
};

export const QUIET_FACTS: ReadonlySet<string> = new Set<ReflexFact>(["near"]);

export const REFLEX_ACTION_NAMES = ["say_aloud", "seize", "approach", "go_to", "set_gate"] as const;
export const REFLEX_ZONES = ["exterieur", "village", "remparts"] as const;
export const SUBJECT_REF = "@subject";
export const MAX_REFLEX_ACTIONS = 3;
export const MAX_REFLEXES = 6;
export const MAX_REFLEX_SPEECH_CHARS = 160;
export const REFLEX_TTL_MS = 10 * 60_000;

export interface ReflexSpec {
  on: ReflexFact;
  who: string | null;
  side: string | null;
  alone: boolean;
  then: ReflexAction[];
}

export interface Reflex extends ReflexSpec {
  id: string;
  npc: string;
  at: number;
}

const store = new Map<string, Map<string, Reflex[]>>();
let serial = 0;

function fresh(list: Reflex[], now: number): Reflex[] {
  return list.filter((r) => now - r.at <= REFLEX_TTL_MS);
}

export function reflexesOf(userId: string, npcId: string, now: number = Date.now()): Reflex[] {
  return fresh(store.get(userId)?.get(npcId) ?? [], now);
}

function sameTrigger(a: ReflexSpec, b: ReflexSpec): boolean {
  return a.on === b.on && a.who === b.who && a.side === b.side;
}

export function setReflexes(
  userId: string,
  npcId: string,
  specs: ReflexSpec[],
  replace: boolean,
  now: number = Date.now(),
): { list: Reflex[]; added: Reflex[]; dropped: Reflex[] } {
  let mine = store.get(userId);
  if (!mine) {
    mine = new Map();
    store.set(userId, mine);
  }
  const before = mine.get(npcId) ?? [];
  const added: Reflex[] = specs.map((spec) => ({ ...spec, id: `r${++serial}`, npc: npcId, at: now }));
  const kept = replace ? [] : fresh(before, now).filter((old) => !added.some((a) => sameTrigger(a, old)));
  const list = [...kept, ...added].slice(-MAX_REFLEXES);
  if (list.length) mine.set(npcId, list);
  else mine.delete(npcId);
  return { list, added: added.filter((a) => list.includes(a)), dropped: before.filter((old) => !list.includes(old)) };
}

export function takeReflex(userId: string, npcId: string, id: string, now: number = Date.now()): Reflex | null {
  const mine = store.get(userId);
  const list = mine?.get(npcId);
  const found = list?.find((r) => r.id === id) ?? null;
  if (!mine || !list || !found) return null;
  const rest = list.filter((r) => r !== found);
  if (rest.length) mine.set(npcId, rest);
  else mine.delete(npcId);
  return now - found.at <= REFLEX_TTL_MS ? found : null;
}

export function clearReflexes(userId?: string): Reflex[] {
  const users = userId === undefined ? [...store.keys()] : [userId];
  const gone: Reflex[] = [];
  for (const user of users) {
    for (const list of store.get(user)?.values() ?? []) gone.push(...list);
    store.delete(user);
  }
  return gone;
}

export function bindSubject(action: ReflexAction, subject: string): ReflexAction {
  const bound = (id: string | null): string | null => (id === SUBJECT_REF ? subject : id);
  if (action.verb === "say_aloud") return { ...action, to: bound(action.to) };
  if (action.verb === "seize" || action.verb === "approach") return { ...action, who: bound(action.who) ?? subject };
  if (action.verb === "go_to") return { ...action, who: bound(action.who) };
  return action;
}

export function isReflexFact(value: unknown): value is ReflexFact {
  return typeof value === "string" && (REFLEX_FACTS as readonly string[]).includes(value);
}

export function factText(fact: ReflexFact, who: string): string {
  return REFLEX_FACT_CATALOG[fact].replace("{who}", who).replace(/ \(side : [^)]*\)/, "");
}

export function factCatalogLines(): string[] {
  return REFLEX_FACTS.map((fact) => `- ${fact} : ${REFLEX_FACT_CATALOG[fact].replace("{who}", "il")}`);
}

const ZONE_SIDE: Record<string, string> = { exterieur: "cote exterieur", village: "cote village", remparts: "sur les remparts" };

interface Naming {
  person: (id: string) => string;
  place: (id: string) => string;
}

function actionText(action: ReflexAction, naming: Naming, subject: string): string {
  const person = (id: string): string => (id === SUBJECT_REF ? subject : naming.person(id));
  if (action.verb === "say_aloud") return `${action.loud ? "crier" : "dire"} « ${action.text} »${action.to ? ` (pour ${person(action.to)})` : ""}`;
  if (action.verb === "seize") {
    const where = action.side === "exterieur" ? " et le mettre dehors" : action.side === "village" ? " et le faire entrer" : " et l'ecarter de la grande porte";
    return `saisir ${person(action.who)}${where}`;
  }
  if (action.verb === "approach") return `rejoindre ${person(action.who)}`;
  if (action.verb === "go_to") return `aller ici : ${naming.place(action.place)}`;
  return `faire ${action.state === "open" ? "ouvrir" : "fermer"} la grande porte`;
}

export function describeReflex(reflex: ReflexSpec, naming: Naming): string {
  const who = reflex.who ? naming.person(reflex.who) : "quelqu'un";
  const side = reflex.side ? ` (${ZONE_SIDE[reflex.side] ?? reflex.side})` : "";
  const condition = reflex.alone ? " [seulement si personne n'a deja reagi]" : "";
  const subject = reflex.who ? naming.person(reflex.who) : "cette personne";
  return `si ${factText(reflex.on, who)}${side} : ${reflex.then.map((a) => actionText(a, naming, subject)).join(" ; ")}${condition}`;
}

function actPayload(action: ReflexAction, speechMs: (text: string) => number): Record<string, unknown> {
  if (action.verb === "say_aloud") return { act: "speak", who: action.to ?? "", ms: speechMs(action.text), loud: action.loud };
  if (action.verb === "seize") return { act: "seize", who: action.who, ...(action.side ? { side: action.side } : {}) };
  if (action.verb === "approach") return { act: "approach", who: action.who };
  if (action.verb === "go_to") return { act: "go", place: action.place };
  return { act: "gate", state: action.state };
}

export function reflexesPayload(npcId: string, list: Reflex[], speechMs: (text: string) => number): Record<string, unknown> {
  return {
    type: "village_reflexes",
    npc: npcId,
    reflexes: list.map((r) => ({
      id: r.id,
      on: r.on,
      who: r.who ?? "",
      side: r.side ?? "",
      alone: r.alone,
      acts: r.then.map((a) => actPayload(a, speechMs)),
    })),
  };
}

export function watchSignature(world: WorldView, npcId: string, traveller: Traveller | null): string | null {
  const me = world.npcs.find((n) => n.id === npcId);
  if (!me || !listens(world, npcId)) return null;
  const seen = sensed(world, npcId, PLAYER_ID);
  if (!seen || !(seen.view || seen.voice)) return null;
  const known = traveller ? (traveller.recognized ? "reconnu" : "inconnu") : "";
  return [world.player?.zone ?? "", world.gate === "open" ? "ouverte" : "fermee", known, me.zone ?? ""].join("|");
}

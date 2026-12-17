import {
  MAX_REFLEXES,
  MAX_REFLEX_ACTIONS,
  MAX_REFLEX_SPEECH_CHARS,
  REFLEX_ACTION_NAMES,
  REFLEX_FACTS,
  REFLEX_FACT_CATALOG,
  REFLEX_ZONES,
  SUBJECT_REF,
  isReflexFact,
  type ReflexFact,
} from "./villageReflexes.js";
import { soundsEnglish } from "./villageLanguage.js";
import { sensed, SHOUT_RANGE_M } from "./villageSenses.js";
import { GATE_CONTROL_TAG, PLAYER_ID, type Assignment, type GateDecision, type Instruction, type VillagePlace, type VillageRole, type VillageView, type Villager } from "./villageTypes.js";

export const VERB_NAMES = ["say_to", "assign", "unassign", "set_role", "instruct", "revoke_instruction", "set_gate", "say_aloud", "approach", "go_to", "seize", "reflex", "note"] as const;
export type VerbName = (typeof VERB_NAMES)[number];

export const MAX_VERBS_PER_DECISION = 8;
const MAX_MESSAGE_CHARS = 600;
const MAX_INSTRUCTION_CHARS = 400;
const MAX_NOTE_CHARS = 600;
const MAX_LABEL_CHARS = 120;
export const SEIZE_REACH_M = 40;
export const SEIZE_SIDES = ["exterieur", "village"] as const;
export type SeizeSide = (typeof SEIZE_SIDES)[number];
const TRAVELER = "voyageur";

export type ReflexAction =
  | { verb: "set_gate"; state: GateDecision }
  | { verb: "say_aloud"; to: string | null; text: string; loud: boolean }
  | { verb: "approach"; who: string; text: string | null }
  | { verb: "go_to"; place: string; who: string | null; text: string | null }
  | { verb: "seize"; who: string; side?: SeizeSide };

export type VillageVerb =
  | { verb: "say_to"; to: string; text: string }
  | { verb: "assign"; npc: string; place: string; from: number; to: number; label: string }
  | { verb: "unassign"; assignment: string }
  | { verb: "set_role"; npc: string; role: string }
  | { verb: "instruct"; targetNpc: string | null; targetRole: string | null; text: string }
  | { verb: "revoke_instruction"; id: string }
  | ReflexAction
  | { verb: "reflex"; on: ReflexFact; who: string | null; side: string | null; alone: boolean; then: ReflexAction[] }
  | { verb: "note"; text: string };

export interface VerbRefs {
  assignments: Map<string, string>;
  instructions: Map<string, string>;
}

export const NO_REFS: VerbRefs = { assignments: new Map(), instructions: new Map() };

export interface VerbCatalogEntry {
  shape: string;
  describe: string;
}

export const VERB_CATALOG: Record<VerbName, VerbCatalogEntry> = {
  say_to: {
    shape: `{"verb":"say_to","to":"<personne>","text":"..."}`,
    describe: "dire quelque chose a quelqu'un du village (ordre, compte rendu, remarque) : s'il est a portee de voix, tu le lui dis tout de suite ; sinon tu le lui diras quand vous vous croiserez, sans te deplacer pour autant. text : ce que tu dis a voix haute, quelques phrases (600 caracteres au plus)",
  },
  assign: {
    shape: `{"verb":"assign","npc":"<personne>","place":"<lieu>","from":6,"to":12,"label":"..."}`,
    describe: "donner un creneau de travail a un subordonne direct : heures entieres, 0 <= from < to <= 24 ; un creneau qui passe minuit se decoupe en deux ; un creneau qui chevauche un autre du meme subordonne le remplace",
  },
  unassign: {
    shape: `{"verb":"unassign","assignment":"<creneau>"} ou {"verb":"unassign","npc":"<personne>","place":"<lieu>","from":6}`,
    describe: "retirer un creneau de travail a un subordonne direct",
  },
  set_role: {
    shape: `{"verb":"set_role","npc":"<personne>","role":"<metier>"}`,
    describe: "muter un subordonne direct dans un autre metier",
  },
  instruct: {
    shape: `{"verb":"instruct","target":"<personne ou metier>","text":"..."}`,
    describe: "donner une consigne permanente a un subordonne direct, ou a tous tes subordonnes directs d'un metier",
  },
  revoke_instruction: {
    shape: `{"verb":"revoke_instruction","id":"<consigne>"}`,
    describe: "retirer une de tes consignes",
  },
  set_gate: {
    shape: `{"verb":"set_gate","state":"open"} ou {"verb":"set_gate","state":"closed"}`,
    describe: "ouvrir ou fermer la grande porte, une seule manoeuvre par decision ; possible seulement si quelqu'un de vivant se tient a un poste d'ou on la manoeuvre",
  },
  say_aloud: {
    shape: `{"verb":"say_aloud","to":"<personne, voyageur, ou null>","text":"...","loud":false}`,
    describe: `parler a voix haute, la ou tu es : seuls ceux qui sont a portee de voix t'entendent, le voyageur compris ; to designe a qui tu t'adresses (null : a tous ceux qui sont la) et doit etre a portee de voix. Avec "loud":true tu cries : on t'entend jusqu'a ${SHOUT_RANGE_M} m si rien ne vous separe, mais tu ne cries qu'a quelqu'un que tu vois, et seulement pour ce qui presse`,
  },
  approach: {
    shape: `{"verb":"approach","who":"<personne ou voyageur>","text":"..."}`,
    describe: "aller jusqu'a quelqu'un que tu vois, pour lui parler de pres ; text (facultatif) : ce que tu lui diras en arrivant, quelques phrases (600 caracteres au plus)",
  },
  go_to: {
    shape: `{"verb":"go_to","place":"<lieu>","who":"<personne ou null>","text":"..."}`,
    describe: "aller a un lieu, par exemple la ou tu penses trouver quelqu'un ; who et text (facultatifs) : qui tu y cherches et ce que tu as a lui dire, quelques phrases (600 caracteres au plus). Une fois sur place, tu decideras de la suite",
  },
  seize: {
    shape: `{"verb":"seize","who":"<personne ou voyageur>","side":"<exterieur, village ou null>"}`,
    describe: `saisir de force quelqu'un que tu vois, a moins de ${SEIZE_REACH_M} m (tu cours jusqu'a lui, impossible si la grande porte fermee vous separe), et l'emmener a une dizaine de pas de la grande porte : du cote ou il se trouve, ou de l'autre cote si side le demande ("exterieur" : le mettre hors du village, "village" : le faire entrer). Pour le faire passer de l'autre cote, il faut que la grande porte s'ouvre : tu l'y retiens en attendant`,
  },
  reflex: {
    shape: `{"verb":"reflex","on":"<fait>","who":"<personne, voyageur, ou quiconque>","side":"<exterieur, village, remparts ou null>","alone":false,"then":[ <une a ${MAX_REFLEX_ACTIONS} actions> ]}`,
    describe: `te preparer a une eventualite, comme on s'y prepare dans sa tete : si le fait on se produit avec la personne who (du cote side, ou null pour n'importe ou), tu fais aussitot les actions de then, a l'instant meme et sans reflechir ; tu decideras de la suite apres, en voyant ce qui se passe vraiment. then : une a ${MAX_REFLEX_ACTIONS} actions parmi ${REFLEX_ACTION_NAMES.join(", ")}, ecrites comme d'habitude, avec ton premier geste et tes premiers mots seulement (say_aloud : ${MAX_REFLEX_SPEECH_CHARS} caracteres au plus) ; "lui" y designe la personne du fait. alone : true si tu ne reagis que si personne d'autre n'a deja reagi a ce fait ni ne tient deja cette personne, false si tu reagis dans tous les cas. Un reflexe ne sert qu'une fois ; un nouveau reflexe sur le meme fait, la meme personne et le meme cote remplace l'ancien. Faits possibles pour on : ${REFLEX_FACTS.map((f) => `${f} (${REFLEX_FACT_CATALOG[f].replace("{who}", "il")})`).join(" ; ")}`,
  },
  note: {
    shape: `{"verb":"note","text":"..."}`,
    describe: "ecrire une note dans ton journal, pour t'en souvenir plus tard",
  },
};

export type VerbCheck = { ok: true; verb: VillageVerb } | { ok: false; reason: string };

export interface DecisionCheck {
  verbs: VillageVerb[];
  errors: string[];
}

export function isVerbName(value: unknown): value is VerbName {
  return typeof value === "string" && (VERB_NAMES as readonly string[]).includes(value);
}

export function ownInstructions(view: VillageView): Instruction[] {
  return view.snapshot.instructions.filter((i) => i.issuedBy === view.self.id);
}

export function permittedVerbs(view: VillageView): VerbName[] {
  const commands = view.subordinates.length > 0;
  const out: VerbName[] = ["say_to"];
  if (commands) out.push("assign", "unassign", "set_role", "instruct");
  if (ownInstructions(view).length > 0) out.push("revoke_instruction");
  out.push("set_gate", "approach", "go_to", "note");
  return out;
}

function ref(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function same(a: string, b: string): boolean {
  return a.localeCompare(b, "fr", { sensitivity: "base" }) === 0;
}

export function resolveVillager(view: VillageView, value: unknown): Villager | null {
  const wanted = ref(value);
  if (!wanted) return null;
  const villagers = view.snapshot.villagers;
  return villagers.find((v) => v.id === wanted) ?? villagers.find((v) => same(v.id, wanted)) ?? villagers.find((v) => same(v.name, wanted)) ?? null;
}

export function resolveRole(view: VillageView, value: unknown): VillageRole | null {
  const wanted = ref(value);
  if (!wanted) return null;
  const roles = view.snapshot.roles;
  return roles.find((r) => r.id === wanted) ?? roles.find((r) => same(r.id, wanted)) ?? roles.find((r) => same(r.label, wanted)) ?? null;
}

export function resolvePlace(view: VillageView, value: unknown): VillagePlace | null {
  const wanted = ref(value);
  if (!wanted) return null;
  const places = view.world.places;
  return places.find((p) => p.id === wanted) ?? places.find((p) => same(p.id, wanted)) ?? places.find((p) => p.name !== "" && same(p.name, wanted)) ?? null;
}

export function resolvePerson(view: VillageView, value: unknown): string | null {
  const wanted = ref(value);
  if (!wanted) return null;
  if (wanted === PLAYER_ID || same(wanted, TRAVELER) || same(wanted, `le ${TRAVELER}`)) return PLAYER_ID;
  return resolveVillager(view, wanted)?.id ?? null;
}

export function personName(view: VillageView, id: string): string {
  if (id === SUBJECT_REF) return "lui";
  return id === PLAYER_ID ? `le ${TRAVELER}` : nameOf(view, id);
}

function resolveTarget(view: VillageView, value: unknown, hypothetical: boolean): string | null {
  const wanted = ref(value);
  if (hypothetical && (wanted === SUBJECT_REF || same(wanted, "lui"))) return SUBJECT_REF;
  return resolvePerson(view, value);
}

export function reflexActionsFor(view: VillageView): VerbName[] {
  const atWinch = gateOperators(view).some((v) => v.id === view.self.id);
  return REFLEX_ACTION_NAMES.filter((v) => v !== "set_gate" || atWinch);
}

function seenDistance(view: VillageView, who: string): number | null | undefined {
  const around = sensed(view.world, view.self.id, who);
  if (around !== undefined) return around ? around.distance : undefined;
  const perception = view.world.perception;
  if (!perception || perception.npc !== view.self.id) return undefined;
  const seen = perception.sees.find((s) => s.who === who);
  return seen ? seen.distance : undefined;
}

function zoneOf(view: VillageView, id: string): string | null {
  return (id === PLAYER_ID ? view.world.player?.zone : view.world.npcs.find((n) => n.id === id)?.zone) ?? null;
}

function gateBetween(view: VillageView, who: string): boolean {
  const mine = zoneOf(view, view.self.id);
  const theirs = zoneOf(view, who);
  return mine !== null && theirs !== null && (mine === "exterieur") !== (theirs === "exterieur") && view.world.gate !== "open";
}

function isSubordinate(view: VillageView, villager: Villager): boolean {
  return view.subordinates.some((s) => s.id === villager.id);
}

function nameOf(view: VillageView, id: string | null): string {
  if (!id) return "personne";
  return view.snapshot.villagers.find((v) => v.id === id)?.name ?? id;
}

function notUnderOrders(view: VillageView, villager: Villager): string {
  if (villager.id === view.self.id) return "tu ne peux pas te viser toi-meme";
  const chief = villager.reportsTo ? `c'est ${nameOf(view, villager.reportsTo)} qui le commande, passe par lui` : "personne ne le commande";
  return `${villager.name} n'est pas sous tes ordres directs : ${chief}`;
}

function checkText(verb: VerbName, field: string, value: unknown, max: number): { ok: true; text: string } | { ok: false; reason: string } {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return { ok: false, reason: `${verb} : ${field} est vide` };
  if (text.length > max)
    return { ok: false, reason: `${verb} : ${field} depasse ${max} caracteres (il en fait ${text.length}) ; dis l'essentiel en deux ou trois phrases courtes` };
  if (text.includes("_")) return { ok: false, reason: `${verb} : ${field} contient un identifiant technique ; ecris les noms des personnes et des lieux en clair` };
  if (soundsEnglish(text)) return { ok: false, reason: `${verb} : ${field} est en anglais ; au village on ne parle que francais : redis-le en francais` };
  return { ok: true, text };
}

function optionalText(verb: VerbName, value: unknown): { ok: true; text: string | null } | { ok: false; reason: string } {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return { ok: true, text: null };
  return checkText(verb, "text", value, MAX_MESSAGE_CHARS);
}

function speechObstacle(view: VillageView, to: string, loud: boolean): string | null {
  const seen = sensed(view.world, view.self.id, to);
  if (seen === undefined) return null;
  const name = personName(view, to);
  const far = seen?.distance != null ? ` (a ${Math.round(seen.distance)} m)` : "";
  if (loud) {
    if (!seen?.view) return `tu ne vois pas ${name} ; on ne crie qu'a quelqu'un qu'on voit`;
    return seen.distance !== null && seen.distance > SHOUT_RANGE_M ? `${name} est trop loin pour t'entendre, meme en criant${far}` : null;
  }
  if (seen?.voice) return null;
  if (seen?.view) return `${name} n'est pas a portee de voix${far} : va jusqu'a lui (approach), ou crie (loud) si c'est urgent`;
  return `${name} n'est pas a portee de voix et tu ne le vois pas : demande autour de toi, ou va la ou tu penses le trouver (go_to)`;
}

function isHour(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 24;
}

function findAssignment(view: VillageView, raw: Record<string, unknown>, refs: VerbRefs): Assignment | null {
  const assignments = view.snapshot.assignments;
  const wanted = ref(raw.assignment) || ref(raw.id);
  if (wanted) {
    const id = refs.assignments.get(wanted) ?? wanted;
    return assignments.find((a) => a.id === id) ?? null;
  }
  const villager = resolveVillager(view, raw.npc);
  if (!villager) return null;
  const place = resolvePlace(view, raw.place);
  const candidates = assignments.filter((a) => a.npc === villager.id);
  return (
    candidates.find((a) => (!place || a.place === place.id) && a.from === raw.from) ??
    (typeof raw.from === "number" ? null : candidates.find((a) => place !== null && a.place === place.id) ?? null)
  );
}

function gateControls(view: VillageView): Set<string> {
  return new Set(view.world.places.filter((p) => p.tags.includes(GATE_CONTROL_TAG)).map((p) => p.id));
}

function gateCrewOnDuty(view: VillageView): boolean {
  const controls = gateControls(view);
  const hour = view.world.hour;
  if (hour === null || controls.size === 0) return false;
  return view.snapshot.assignments.some(
    (a) => controls.has(a.place) && a.from <= hour && hour < a.to && view.world.npcs.some((n) => n.id === a.npc && n.alive),
  );
}

export function gateOperators(view: VillageView): Villager[] {
  const controls = gateControls(view);
  if (controls.size === 0) return [];
  const out: Villager[] = [];
  for (const npc of view.world.npcs) {
    if (!npc.alive || !npc.place || !controls.has(npc.place)) continue;
    const villager = view.snapshot.villagers.find((v) => v.id === npc.id);
    if (villager) out.push(villager);
  }
  return out;
}

export function validateVerb(raw: unknown, view: VillageView, allowed: readonly VerbName[], refs: VerbRefs = NO_REFS, hypothetical = false): VerbCheck {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "chaque action doit etre un objet JSON" };
  const r = raw as Record<string, unknown>;
  if (!isVerbName(r.verb)) return { ok: false, reason: `verbe inconnu : ${String(r.verb)}` };
  const verb = r.verb;
  if (!allowed.includes(verb)) return { ok: false, reason: `${verb} : ${view.self.name} ne peut pas faire cela ici` };

  if (verb === "say_to") {
    const target = resolveVillager(view, r.to);
    if (!target) return { ok: false, reason: `say_to : "${ref(r.to) || "(vide)"}" n'est pas un membre du village` };
    if (target.id === view.self.id) return { ok: false, reason: "say_to : tu ne peux pas t'adresser un message a toi-meme" };
    const text = checkText(verb, "text", r.text, MAX_MESSAGE_CHARS);
    return text.ok ? { ok: true, verb: { verb, to: target.id, text: text.text } } : text;
  }

  if (verb === "assign") {
    const target = resolveVillager(view, r.npc);
    if (!target) return { ok: false, reason: `assign : "${ref(r.npc) || "(vide)"}" n'est pas un membre du village` };
    if (!isSubordinate(view, target)) return { ok: false, reason: `assign : ${notUnderOrders(view, target)}` };
    if (view.world.places.length === 0) return { ok: false, reason: "assign : aucun lieu du village n'est connu pour l'instant" };
    const place = resolvePlace(view, r.place);
    if (!place) return { ok: false, reason: `assign : le lieu "${ref(r.place) || "(vide)"}" n'existe pas dans le village` };
    if (!isHour(r.from) || !isHour(r.to) || r.from >= r.to) {
      return { ok: false, reason: "assign : les heures doivent etre entieres avec 0 <= from < to <= 24 ; un creneau qui passe minuit se decoupe en deux" };
    }
    const label = typeof r.label === "string" && r.label.trim() ? checkText(verb, "label", r.label, MAX_LABEL_CHARS) : { ok: true as const, text: place.name || "travail" };
    return label.ok ? { ok: true, verb: { verb, npc: target.id, place: place.id, from: r.from, to: r.to, label: label.text } } : label;
  }

  if (verb === "unassign") {
    const assignment = findAssignment(view, r, refs);
    if (!assignment) return { ok: false, reason: "unassign : ce creneau n'existe pas" };
    const target = view.snapshot.villagers.find((v) => v.id === assignment.npc);
    if (!target || !isSubordinate(view, target)) {
      return { ok: false, reason: `unassign : ${target ? notUnderOrders(view, target) : "ce creneau n'appartient a personne que tu commandes"}` };
    }
    return { ok: true, verb: { verb, assignment: assignment.id } };
  }

  if (verb === "set_role") {
    const target = resolveVillager(view, r.npc);
    if (!target) return { ok: false, reason: `set_role : "${ref(r.npc) || "(vide)"}" n'est pas un membre du village` };
    if (!isSubordinate(view, target)) return { ok: false, reason: `set_role : ${notUnderOrders(view, target)}` };
    const role = resolveRole(view, r.role);
    if (!role) return { ok: false, reason: `set_role : le metier "${ref(r.role) || "(vide)"}" n'existe pas` };
    return { ok: true, verb: { verb, npc: target.id, role: role.id } };
  }

  if (verb === "instruct") {
    const text = checkText(verb, "text", r.text, MAX_INSTRUCTION_CHARS);
    if (!text.ok) return text;
    const target = resolveVillager(view, r.target);
    if (target) {
      if (!isSubordinate(view, target)) return { ok: false, reason: `instruct : ${notUnderOrders(view, target)}` };
      return { ok: true, verb: { verb, targetNpc: target.id, targetRole: null, text: text.text } };
    }
    const role = resolveRole(view, r.target);
    if (!role) return { ok: false, reason: `instruct : "${ref(r.target) || "(vide)"}" n'est ni un membre du village ni un metier` };
    if (!view.subordinates.some((s) => s.role === role.id)) {
      return { ok: false, reason: `instruct : aucun de tes subordonnes directs n'exerce ce metier : ${role.label}` };
    }
    return { ok: true, verb: { verb, targetNpc: null, targetRole: role.id, text: text.text } };
  }

  if (verb === "revoke_instruction") {
    const wanted = ref(r.id) || ref(r.instruction);
    const id = refs.instructions.get(wanted) ?? wanted;
    const instruction = view.snapshot.instructions.find((i) => i.id === id);
    if (!instruction) return { ok: false, reason: "revoke_instruction : cette consigne n'existe pas ou n'est plus en vigueur" };
    if (instruction.issuedBy !== view.self.id) {
      return { ok: false, reason: `revoke_instruction : cette consigne vient de ${nameOf(view, instruction.issuedBy)} ; tu ne peux retirer que les tiennes` };
    }
    return { ok: true, verb: { verb, id: instruction.id } };
  }

  if (verb === "set_gate") {
    if (r.state !== "open" && r.state !== "closed") return { ok: false, reason: `set_gate : state doit valoir "open" ou "closed"` };
    if (view.world.gate === "none") return { ok: false, reason: "set_gate : il n'y a pas de grande porte ici" };
    if (!hypothetical && gateOperators(view).length === 0 && !gateCrewOnDuty(view)) {
      return { ok: false, reason: "set_gate : personne de vivant ne se tient ni n'est de service a un poste d'ou l'on manoeuvre la grande porte ; elle ne peut pas bouger" };
    }
    return { ok: true, verb: { verb, state: r.state } };
  }

  if (verb === "say_aloud") {
    const text = checkText(verb, "text", r.text, hypothetical ? MAX_REFLEX_SPEECH_CHARS : MAX_MESSAGE_CHARS);
    if (!text.ok) return text;
    const loud = r.loud === true;
    if (!ref(r.to) || same(ref(r.to), "null")) return { ok: true, verb: { verb, to: null, text: text.text, loud } };
    const to = resolveTarget(view, r.to, hypothetical);
    if (!to) return { ok: false, reason: `say_aloud : "${ref(r.to)}" n'est ni le voyageur ni un membre du village` };
    if (to === view.self.id) return { ok: false, reason: "say_aloud : tu ne peux pas te parler a toi-meme" };
    const obstacle = hypothetical ? null : speechObstacle(view, to, loud);
    if (obstacle) return { ok: false, reason: `say_aloud : ${obstacle}` };
    return { ok: true, verb: { verb, to, text: text.text, loud } };
  }

  if (verb === "approach") {
    const who = resolveTarget(view, r.who, hypothetical);
    if (!who) return { ok: false, reason: `approach : "${ref(r.who) || "(vide)"}" n'est ni le voyageur ni un membre du village` };
    if (who === view.self.id) return { ok: false, reason: "approach : tu ne peux pas aller vers toi-meme" };
    const seen = hypothetical ? undefined : sensed(view.world, view.self.id, who);
    if (seen !== undefined && !seen?.view) {
      return { ok: false, reason: `approach : tu ne vois pas ${personName(view, who)} en ce moment ; demande autour de toi, ou va la ou tu penses le trouver (go_to)` };
    }
    if (seen?.voice) return { ok: false, reason: `approach : ${personName(view, who)} est deja a portee de voix ; parle-lui avec say_aloud` };
    const text = optionalText(verb, r.text);
    if (!text.ok) return text;
    return { ok: true, verb: { verb, who, text: text.text } };
  }

  if (verb === "go_to") {
    const place = resolvePlace(view, r.place);
    if (!place) return { ok: false, reason: `go_to : "${ref(r.place) || "(vide)"}" n'est pas un lieu connu` };
    if (!hypothetical && view.world.npcs.find((n) => n.id === view.self.id)?.place === place.id) return { ok: false, reason: `go_to : tu es deja ici : ${place.name || place.id}` };
    const named = ref(r.who) !== "" && !same(ref(r.who), "null");
    const who = named ? resolveTarget(view, r.who, hypothetical) : null;
    if (named && !who) return { ok: false, reason: `go_to : "${ref(r.who)}" n'est ni le voyageur ni un membre du village` };
    if (who === view.self.id) return { ok: false, reason: "go_to : tu ne peux pas te chercher toi-meme" };
    const text = optionalText(verb, r.text);
    if (!text.ok) return text;
    return { ok: true, verb: { verb, place: place.id, who, text: text.text } };
  }

  if (verb === "seize") {
    const who = resolveTarget(view, r.who, hypothetical);
    if (!who) return { ok: false, reason: `seize : "${ref(r.who) || "(vide)"}" n'est ni le voyageur ni un membre du village` };
    if (who === view.self.id) return { ok: false, reason: "seize : tu ne peux pas te saisir toi-meme" };
    const distance = hypothetical ? null : seenDistance(view, who);
    if (distance === undefined) return { ok: false, reason: `seize : tu ne vois pas ${personName(view, who)} en ce moment` };
    if (distance !== null && distance > SEIZE_REACH_M) {
      return { ok: false, reason: `seize : ${personName(view, who)} est a ${Math.round(distance)} m, trop loin pour que tu le saisisses` };
    }
    if (!hypothetical && gateBetween(view, who)) return { ok: false, reason: `seize : la grande porte, qui n'est pas ouverte, vous separe, toi et ${personName(view, who)}` };
    const side = ref(r.side);
    if (!side || side === "null") return { ok: true, verb: { verb, who } };
    const known = SEIZE_SIDES.find((s) => same(side, s));
    if (!known) return { ok: false, reason: `seize : side vaut "exterieur", "village" ou null, pas "${side}"` };
    return { ok: true, verb: { verb, who, side: known } };
  }

  if (verb === "reflex") {
    if (hypothetical) return { ok: false, reason: "reflex : un reflexe ne peut pas en contenir un autre" };
    if (!isReflexFact(r.on)) return { ok: false, reason: `reflex : on doit valoir l'un de ces faits : ${REFLEX_FACTS.join(", ")}` };
    const anyone = !ref(r.who) || same(ref(r.who), "quiconque") || same(ref(r.who), "null");
    const who = anyone ? null : resolvePerson(view, r.who);
    if (!anyone && !who) return { ok: false, reason: `reflex : "${ref(r.who)}" n'est ni le voyageur, ni un membre du village, ni quiconque` };
    if (who === view.self.id) return { ok: false, reason: "reflex : who ne peut pas etre toi-meme" };
    const wantedSide = ref(r.side);
    const side = !wantedSide || same(wantedSide, "null") ? null : REFLEX_ZONES.find((z) => same(z, wantedSide));
    if (side === undefined) return { ok: false, reason: `reflex : side vaut ${REFLEX_ZONES.join(", ")} ou null, pas "${wantedSide}"` };
    if (!Array.isArray(r.then) || r.then.length === 0 || r.then.length > MAX_REFLEX_ACTIONS) {
      return { ok: false, reason: `reflex : then doit contenir une a ${MAX_REFLEX_ACTIONS} actions` };
    }
    const nested = reflexActionsFor(view);
    const then: ReflexAction[] = [];
    for (const entry of r.then) {
      const check = validateVerb(entry, view, nested, refs, true);
      if (!check.ok) return { ok: false, reason: `reflex (${r.on}) : ${check.reason}` };
      then.push(check.verb as ReflexAction);
    }
    return { ok: true, verb: { verb, on: r.on, who, side, alone: r.alone === true, then } };
  }

  const text = checkText(verb, "text", r.text, MAX_NOTE_CHARS);
  return text.ok ? { ok: true, verb: { verb: "note", text: text.text } } : text;
}

export function validateDecision(parsed: unknown, view: VillageView, allowed: readonly VerbName[], refs: VerbRefs = NO_REFS): DecisionCheck {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { verbs: [], errors: ["le JSON doit etre un objet de la forme {\"actions\":[...]}"] };
  const raw = (parsed as Record<string, unknown>).actions;
  if (raw === undefined || raw === null) return { verbs: [], errors: [] };
  if (!Array.isArray(raw)) return { verbs: [], errors: ["actions doit etre une liste"] };
  if (raw.length > MAX_VERBS_PER_DECISION) return { verbs: [], errors: [`au plus ${MAX_VERBS_PER_DECISION} actions par decision, tu en proposes ${raw.length}`] };
  const verbs: VillageVerb[] = [];
  const errors: string[] = [];
  for (const entry of raw) {
    const check = validateVerb(entry, view, allowed, refs);
    if (check.ok) verbs.push(check.verb);
    else errors.push(check.reason);
  }
  if (verbs.filter((v) => v.verb === "reflex").length > MAX_REFLEXES) {
    errors.push(`reflex : au plus ${MAX_REFLEXES} reflexes a la fois, garde ceux qui comptent`);
    return { verbs: verbs.filter((v) => v.verb !== "reflex"), errors };
  }
  if (verbs.filter((v) => v.verb === "set_gate").length > 1) {
    errors.push("set_gate : une seule manoeuvre de la grande porte par decision, tes actions s'executent toutes en meme temps");
    return { verbs: verbs.filter((v) => v.verb !== "set_gate"), errors };
  }
  return { verbs, errors };
}

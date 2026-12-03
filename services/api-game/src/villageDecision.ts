import OpenAI from "openai";
import { resolveChatModels } from "./chatModels.js";
import { FRENCH_ONLY } from "./villageLanguage.js";
import { de, formatHour, placeName, villageDecisionContextLines } from "./villagePrompt.js";
import type { VillageView } from "./villageTypes.js";
import {
  MAX_VERBS_PER_DECISION,
  VERB_CATALOG,
  gateOperators,
  ownInstructions,
  permittedVerbs,
  reflexActionsFor,
  validateDecision,
  type DecisionCheck,
  type VerbName,
  type VerbRefs,
  type VillageVerb,
} from "./villageVerbs.js";

export type DecisionKind = "turn" | "day" | "night_report" | "night_decision" | "scene" | "arrived" | "anticipate" | "memory";

export interface DecisionRequest {
  kind: DecisionKind;
  view: VillageView;
  userText?: string;
  npcReply?: string;
  scene?: string[];
}

export interface DecisionProvider {
  client: { chat: { completions: { create: (args: any, options?: any) => Promise<any> } } };
  model: string;
  label: string;
  params?: Record<string, unknown>;
}

const FIXED_SAMPLING = { temperature: 0, seed: 7 };

export interface DecisionDeps {
  providers?: DecisionProvider[];
  spend?: () => boolean;
}

export interface DecisionResult {
  verbs: VillageVerb[];
  errors: string[];
  calls: number;
  answered: boolean;
}

export interface DecisionMessages {
  system: string;
  user: string;
  refs: VerbRefs;
  allowed: VerbName[];
}

const MAX_ATTEMPTS = 3;
const CALL_TIMEOUT_MS = 30_000;
export const JSON_ONLY = "Tu generes UNIQUEMENT du JSON strict conforme au schema demande. Aucun texte hors JSON.";
const GATE_FR: Record<string, string> = { open: "ouverte", closed: "fermee", opening: "en train de s'ouvrir", closing: "en train de se fermer" };

let cachedProviders: { key: string; providers: DecisionProvider[] } | null = null;

export function defaultProviders(): DecisionProvider[] {
  const models = resolveChatModels(null);
  const openaiKey = process.env.OPENAI_API_KEY || "";
  const groqKey = process.env.LLM_API_KEY || process.env.GROQ_API_KEY || "";
  const groqBase = process.env.LLM_BASE_URL || "https://api.groq.com/openai/v1";
  const openaiModel = process.env.VILLAGE_LLM_MODEL || models.openaiModel;
  const reasoning = process.env.VILLAGE_LLM_REASONING?.trim() || "";
  const tier = process.env.VILLAGE_LLM_SERVICE_TIER?.trim() || "";
  const key = [openaiKey, groqKey, groqBase, openaiModel, reasoning, tier, models.groqModel].join("|");
  if (cachedProviders && cachedProviders.key === key) return cachedProviders.providers;
  const providers: DecisionProvider[] = [];
  const params = { ...(reasoning ? { reasoning_effort: reasoning } : FIXED_SAMPLING), ...(tier ? { service_tier: tier } : {}) };
  if (openaiKey) providers.push({ client: new OpenAI({ apiKey: openaiKey }), model: openaiModel, label: "openai", params });
  if (groqKey) providers.push({ client: new OpenAI({ apiKey: groqKey, baseURL: groqBase }), model: models.groqModel, label: "groq" });
  cachedProviders = { key, providers };
  return providers;
}

export function allowedVerbsFor(kind: DecisionKind, view: VillageView): VerbName[] {
  const permitted = permittedVerbs(view);
  if (kind === "night_report") return permitted.filter((v) => v === "say_to" || v === "approach" || v === "go_to" || v === "note");
  if (kind === "memory") return ["note"];
  if (kind === "anticipate") return ["reflex"];
  const atWinch = gateOperators(view).some((v) => v.id === view.self.id);
  const present = (verbs: VerbName[]): VerbName[] => (atWinch ? verbs : verbs.filter((v) => v !== "set_gate"));
  if (kind === "turn") return present([...permitted.filter((v) => v !== "note"), "seize"]);
  if (kind === "scene" || kind === "arrived") return present([...permitted, "say_aloud", "seize"]);
  return permitted;
}

function roleLabel(view: VillageView, roleId: string): string {
  return view.snapshot.roles.find((r) => r.id === roleId)?.label ?? roleId;
}

export function buildReferences(view: VillageView, allowed: readonly VerbName[]): { lines: string[]; refs: VerbRefs } {
  const refs: VerbRefs = { assignments: new Map(), instructions: new Map() };
  const commands = view.subordinates.length > 0;
  const lines = ["REFERENCES (identifiants a recopier tels quels dans le JSON, jamais dans un texte) :", "Personnes :"];
  if (allowed.includes("say_aloud") || allowed.includes("seize") || allowed.includes("approach") || allowed.includes("reflex")) lines.push("- voyageur : le voyageur");
  for (const v of view.snapshot.villagers) {
    if (v.id === view.self.id) continue;
    const link = view.superior?.id === v.id ? "ton superieur direct" : view.subordinates.some((s) => s.id === v.id) ? "sous tes ordres directs" : "hors de ton autorite";
    lines.push(`- ${v.id} : ${v.name}, ${roleLabel(view, v.role)} (${link})`);
  }
  if (commands) lines.push(`Metiers : ${view.snapshot.roles.map((r) => `${r.id} (${r.label})`).join(", ")}`);
  if (commands || allowed.includes("go_to") || allowed.includes("reflex")) {
    lines.push("Lieux :");
    if (view.world.places.length) for (const p of view.world.places) lines.push(`- ${p.id} : ${p.name || p.id}`);
    else lines.push("- (aucun lieu connu pour l'instant)");
  }
  if (commands) {
    const subordinateIds = new Set(view.subordinates.map((s) => s.id));
    const slots = view.snapshot.assignments.filter((a) => subordinateIds.has(a.npc));
    lines.push("Creneaux de tes subordonnes directs :");
    if (slots.length === 0) lines.push("- (aucun)");
    slots.forEach((a, index) => {
      const alias = `a${index + 1}`;
      refs.assignments.set(alias, a.id);
      const who = view.snapshot.villagers.find((v) => v.id === a.npc)?.name ?? a.npc;
      lines.push(`- ${alias} : ${who} (${a.npc}), de ${a.from} h a ${a.to} h, ${a.label || "travail"}, lieu ${a.place}`);
    });
  }
  if (allowed.includes("revoke_instruction")) {
    lines.push("Tes consignes en vigueur :");
    ownInstructions(view).forEach((i, index) => {
      const alias = `c${index + 1}`;
      refs.instructions.set(alias, i.id);
      lines.push(`- ${alias} : pour ${i.targetNpc ?? i.targetRole ?? "?"} : « ${i.text} »`);
    });
  }
  return { lines, refs };
}

function verbLines(allowed: readonly VerbName[]): string[] {
  return allowed.map((v) => `- ${VERB_CATALOG[v].shape} : ${VERB_CATALOG[v].describe}`);
}

function nestedLines(view: VillageView, allowed: readonly VerbName[]): string[] {
  if (!allowed.includes("reflex")) return [];
  const nested = reflexActionsFor(view).filter((v) => !allowed.includes(v));
  return nested.length ? ["", "ACTIONS QU'UN REFLEXE PEUT CONTENIR DANS then :", ...verbLines(nested)] : [];
}

function formatLines(view: VillageView): string[] {
  return [
    `Reponds avec ce JSON strict : {"actions":[ ... ]}. Reponds {"actions":[]} si aucune action. Au plus ${MAX_VERBS_PER_DECISION} actions.`,
    `Dans les champs text et label, ecris en francais, comme ${view.self.name} le dirait, en nommant les personnes et les lieux en clair : jamais d'identifiant technique ni d'underscore.`,
  ];
}

function situationLine(view: VillageView): string {
  const parts = [`jour ${view.snapshot.state.day}`];
  if (view.world.hour !== null) parts.push(`il est environ ${formatHour(view.world.hour)}`);
  if (view.world.isNight !== null) parts.push(view.world.isNight ? "il fait nuit" : "il fait jour");
  if (view.world.gate && GATE_FR[view.world.gate]) parts.push(`la grande porte est ${GATE_FR[view.world.gate]}`);
  return `SITUATION : ${parts.join(" ; ")}.`;
}

function turnPrompt(req: DecisionRequest, allowed: readonly VerbName[], references: string[]): string {
  const { view } = req;
  const name = view.self.name;
  const me = view.world.npcs.find((n) => n.id === view.self.id);
  const here = placeName(view, me?.place ?? null);
  const operators = gateOperators(view);
  const lines = [
    `Tu observes le village de ${view.snapshot.village.name}. Voici la fin d'un echange entre le voyageur et ${name}, ${view.role.label}.`,
    "",
    situationLine(view),
  ];
  if (here) lines.push(`${name} se trouve ici : ${here.replace(/^chez toi$/, "chez lui")}.`);
  if (view.world.gate && GATE_FR[view.world.gate]) {
    lines.push(`A un poste d'ou l'on manoeuvre la grande porte en ce moment : ${operators.length ? operators.map((o) => o.name).join(", ") : "personne"}.`);
  }
  lines.push(
    "",
    `Dans les listes ci-dessous, « tu », « ton » et « tes » designent ${name}.`,
    ...references,
    "",
    `ACTIONS POSSIBLES POUR ${name.toUpperCase()} :`,
    ...verbLines(allowed),
    "",
    `Dernier message du voyageur : « ${req.userText ?? ""} »`,
    `Reponse ${de(name)} : « ${req.npcReply ?? ""} »`,
    "",
    `Extrais UNIQUEMENT les actions EFFECTIVEMENT decidees ou accomplies par ${name} dans cette reponse. Ce qu'il annonce faire lui-meme maintenant ou dans l'instant (« j'ouvre », « je vais appeler Untel », « j'y vais ») est decide : c'est une action, a executer tout de suite. Ignore ce qu'il refuse, envisage, soumet a une condition pas encore remplie ou remet a plus tard, et ce qu'il se contente de decrire ou de rappeler. Un ordre deja en vigueur qu'il ne fait que repeter n'est pas une nouvelle action.`,
    "Ce qu'il dit au voyageur est deja dit par cette reponse : n'en fais jamais une action.",
    ...formatLines(view),
  );
  return lines.join("\n");
}

function momentInstruction(req: DecisionRequest): string[] {
  const { view, kind } = req;
  const day = view.snapshot.state.day;
  if (kind === "day") {
    return [
      `C'est l'aube du jour ${day}. Personne ne te parle : tu fais le point seul avant que la journee commence.`,
      "Relis ce que tu sais (consignes, messages, comptes rendus, faits mesures, plannings, ton journal) et decide de ce que tu fais maintenant. C'est toi qui juges : tu peux aussi ne rien changer.",
    ];
  }
  if (kind === "scene") {
    return [
      ...(req.scene ?? []),
      "",
      "Personne ne te demande rien : decide toi-meme de ce que tu fais maintenant, selon ton caractere, tes consignes, les usages du village et ce que tu sais. Tu peux aussi ne rien faire.",
      "Si tu parles, c'est a voix haute avec say_aloud, en une ou deux phrases, comme tu parlerais vraiment. Reste coherent avec ce qui vient de se dire et de se faire autour de toi.",
      "Une parole ne fait rien d'elle-meme : ce que tu fais, c'est l'action correspondante qui le fait. Tes actions s'executent toutes maintenant, en meme temps ; ce qui ne doit arriver que plus tard, tu le decideras le moment venu.",
    ];
  }
  if (kind === "arrived") {
    return [
      ...(req.scene ?? []),
      "",
      "Decide toi-meme de la suite, selon ton caractere, tes consignes et ce que tu sais. Tu peux aussi ne rien faire.",
      "Si tu parles, c'est a voix haute avec say_aloud, en une ou deux phrases, et seuls ceux qui sont a portee de voix t'entendent.",
    ];
  }
  if (kind === "anticipate") {
    return [
      ...(req.scene ?? []),
      "",
      "Rien ne se passe encore, et personne ne te demande rien. Comme le ferait n'importe qui a ta place, prepare-toi dans ta tete : imagine ce qui peut arriver dans les instants qui viennent, et decide d'avance de ta reaction immediate a chaque eventualite qui compte pour toi, selon ton caractere, tes consignes, les usages du village et ce que tu sais.",
      "Un reflexe part tout seul a l'instant ou le fait se produit, avant que tu aies le temps de reflechir : n'y mets que ton premier geste et tes premiers mots, une phrase courte. Tu decideras de la suite ensuite, en voyant ce qui se passe vraiment.",
      "Tiens compte de ce que les autres ont prevu : si ta reaction ferait double emploi avec la leur, mets alone a true, prevois autre chose, ou ne prevois rien. Si elle reste utile quoi qu'ils fassent, mets alone a false.",
      "Ne prevois rien pour ce qui ne te regarde pas ou n'appelle aucune reaction de ta part. Les reflexes que tu donnes maintenant remplacent tous ceux que tu avais.",
    ];
  }
  if (kind === "memory") {
    return [
      ...(req.scene ?? []),
      "",
      "Personne ne te demande rien. Ecris avec note ce que tu voudras te rappeler plus tard de ce que tu viens d'entendre et de voir, a ta facon et en peu de mots : un nom, qui est qui, ce que quelqu'un a fait, promis ou annonce, une nouvelle qui compte.",
      "N'ecris que ce que tu as reellement entendu ou vu, sans rien supposer ni ajouter. Si rien ne merite d'etre retenu, ou si ton journal le dit deja, ne fais rien.",
    ];
  }
  if (kind === "night_report") {
    return [
      `La nuit tombe sur le jour ${day}. C'est l'heure de rendre compte a ${view.superior?.name ?? "ton superieur"}.`,
      "Redige ton compte rendu de la journee avec say_to : ce que tu as fait, ce que tu as constate, ce dont tu as besoin. Appuie-toi uniquement sur ce que tu sais (ton planning, les faits mesures, les messages recus, ton journal) ; n'invente rien.",
      "Il ne l'entendra que lorsque vous serez a portee de voix l'un de l'autre. Si tu veux qu'il le sache plus tot, va le trouver : approach s'il est en vue, go_to la ou tu penses le trouver.",
    ];
  }
  return [
    `La nuit tombe sur le jour ${day}. Personne ne te parle : tu fais le point seul avant la nuit.`,
    "Relis ce que tu sais (comptes rendus et messages recus, consignes, plannings, faits mesures, ton journal) et decide de ce que tu fais maintenant. C'est toi qui juges : tu peux aussi ne rien changer.",
  ];
}

export function buildDecisionMessages(req: DecisionRequest): DecisionMessages {
  const { view } = req;
  const allowed = allowedVerbsFor(req.kind, view);
  const { lines: references, refs } = buildReferences(view, allowed);
  if (req.kind === "turn") {
    return { system: JSON_ONLY, user: turnPrompt(req, allowed, references), refs, allowed };
  }
  const system = [
    ...villageDecisionContextLines(view),
    "",
    `Tu prends tes decisions toi-meme, selon ton caractere et ce que tu sais. ${FRENCH_ONLY} ${JSON_ONLY}`,
  ].join("\n");
  const user = [
    ...momentInstruction(req),
    "",
    ...references,
    "",
    "CE QUE TU PEUX FAIRE :",
    ...verbLines(allowed),
    ...nestedLines(view, allowed),
    "",
    ...formatLines(view),
  ].join("\n");
  return { system, user, refs, allowed };
}

export async function callProviders(
  providers: DecisionProvider[],
  convo: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  spend: () => boolean,
): Promise<{ text: string; label: string } | null> {
  for (const p of providers) {
    if (!spend()) return null;
    try {
      const started = Date.now();
      const res = await p.client.chat.completions.create(
        {
          model: p.model,
          messages: convo,
          response_format: { type: "json_object" },
          ...(p.params ?? FIXED_SAMPLING),
        },
        { timeout: CALL_TIMEOUT_MS, maxRetries: 0 },
      );
      const u = res.usage;
      const tokens = u
        ? ` entree=${u.prompt_tokens} cache=${u.prompt_tokens_details?.cached_tokens ?? 0} sortie=${u.completion_tokens} raisonnement=${u.completion_tokens_details?.reasoning_tokens ?? 0}`
        : "";
      console.log(`[village-usage] ${p.model} duree=${Date.now() - started}ms${tokens}`);
      return { text: res.choices?.[0]?.message?.content ?? "", label: p.label };
    } catch (err) {
      console.error(`[village-decision] appel LLM echoue (${p.label}):`, (err as Error)?.message ?? err);
    }
  }
  return null;
}

export async function runDecision(req: DecisionRequest, deps: DecisionDeps = {}): Promise<DecisionResult> {
  const { system, user, refs, allowed } = buildDecisionMessages(req);
  const providers = deps.providers ?? defaultProviders();
  let calls = 0;
  let answered = false;
  if (allowed.length === 0 || providers.length === 0) return { verbs: [], errors: [], calls, answered };
  const budget = deps.spend ?? (() => true);
  const spend = (): boolean => {
    if (!budget()) return false;
    calls++;
    return true;
  };
  const convo: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
  let last: DecisionCheck = { verbs: [], errors: [] };
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const answer = await callProviders(providers, convo, spend);
    if (!answer) break;
    let check: DecisionCheck;
    try {
      const parsed: unknown = JSON.parse(answer.text);
      check = validateDecision(parsed, req.view, allowed, refs);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) answered = true;
    } catch {
      check = { verbs: [], errors: ["JSON illisible (syntaxe invalide)"] };
    }
    last = check;
    if (check.errors.length === 0) {
      if (check.verbs.length) {
        console.log(`[village-decision] ${req.view.self.id} ${req.kind} (${answer.label}, essai ${attempt}) : ${check.verbs.map((v) => v.verb).join(", ")}`);
      }
      return { verbs: check.verbs, errors: [], calls, answered };
    }
    console.warn(`[village-decision] ${req.view.self.id} ${req.kind} essai ${attempt} (${answer.label}) refuse : ${check.errors.join(" | ")}`);
    convo.push({ role: "assistant", content: answer.text });
    convo.push({
      role: "user",
      content: [
        "Certaines actions ont ete REFUSEES par le village :",
        ...check.errors.map((e) => `- ${e}`),
        "Renvoie le JSON COMPLET corrige (meme forme) : garde les actions valables, corrige celles qui peuvent l'etre et retire ce qui est impossible.",
      ].join("\n"),
    });
  }
  return { verbs: last.verbs, errors: last.errors, calls, answered };
}

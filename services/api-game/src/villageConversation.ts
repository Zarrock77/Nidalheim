import { randomUUID } from "node:crypto";
import { SpeechTurn } from "nidalheim-voice-turn-pipeline";
import { chatProviders } from "./chatModels.js";
import { ConversationStore } from "./conversationStore.js";
import { respondWithEmotion, type ExpressiveTTS, type NpcEmotion } from "./emotionTag.js";
import { applyDeterministicMissionActions } from "./missionTool.js";
import type { MissionState } from "./missionState.js";
import { getNpc } from "./npcStore.js";
import { ChatEngine, type ChatPromptMessage } from "./providers/chatEngine.js";
import { buildSystemPrompt } from "./systemPrompt.js";
import { callProviders, defaultProviders, JSON_ONLY, type DecisionProvider } from "./villageDecision.js";
import { customsLines, de, formatHour, instructionsFor, placeName } from "./villagePrompt.js";
import { soundsEnglish } from "./villageLanguage.js";
import { pushToUser } from "./villagePush.js";
import { hearersOf } from "./villageSenses.js";
import { afterVillageTurn, decisionsEnabled, loadSnapshot, loadVillageView, rememberScene, resolveMembership } from "./villageService.js";
import { listJournal } from "./villageStore.js";
import { asDict, asDistance, asId, PLAYER_ID, viewFrom, type VillageMembership, type VillageSnapshot, type VillageView } from "./villageTypes.js";
import { worldView } from "./villageWorld.js";
import type { Npc } from "./types.js";

export const VOYAGEUR = "voyageur";

const MAX_HEARERS = 16;
const MAX_SAY_LENGTH = 1000;
const SCENE_MAX_LINES = 24;
const SCENE_TTL_MS = 15 * 60_000;
const SCENE_PROMPT_LINES = 10;
const ROUTING_TTL_MS = 120_000;
const MAX_INTERJECTIONS = 2;
const STAGE_HOLD_MS = 90_000;
const JOURNAL_NOTES = 4;
const PERSONA_CHARS = 240;
const DEFAULT_FLOOR_CALLS_PER_DAY = 80;
const MEMORY_QUIET_MS = 20_000;
const INTERJECTION_GESTURE_MS = 6_000;

export interface Hearer {
  id: string;
  distance: number | null;
}

export interface Routing {
  to: string | null;
  hearers: Hearer[];
  at: number;
}

export interface SceneLine {
  at: number;
  speaker: string;
  to: string | null;
  text: string;
  hearers: string[];
  storedFor: string | null;
  act?: boolean;
}

export interface VoiceTts {
  tts: ExpressiveTTS;
  persistent: boolean;
}

export interface VoiceOutlet {
  send: (event: Record<string, unknown>) => void;
  ttsFor: (npc: Npc) => VoiceTts;
  spareTtsFor?: (npc: Npc) => VoiceTts;
}

export interface PreparedSpeech {
  events: Array<Record<string, unknown>>;
}

export interface FloorDecision {
  speaker: string | null;
  to: string | null;
  reason: string;
}

export interface TurnChannel {
  userId: string;
  missionState: MissionState;
  sendEvent: (event: Record<string, unknown>) => void;
  kind: "text" | "audio";
}

export interface PreparedReply {
  npc: Npc;
  member: VillageMembership | null;
  messages: ChatPromptMessage[];
  events: Array<Record<string, unknown>>;
}

export interface RoutedTurn {
  responder: string | null;
  epoch: number;
  routing: Routing;
}

export interface Replier {
  respond: (messages: ChatPromptMessage[], opts: { stream?: boolean; onDelta?: (delta: string) => void }) => Promise<string>;
}

export interface ConversationDeps {
  replier?: (npc: Npc) => Replier;
  providers?: DecisionProvider[];
}

interface PlayerConversation {
  routing: Routing | null;
  scene: SceneLine[];
  epoch: number;
  tail: Promise<void>;
  budget: { day: number; calls: number };
  remembered: Map<string, number>;
  memoryTimer: ReturnType<typeof setTimeout> | null;
}

interface Stage {
  outlet: VoiceOutlet | null;
  tail: Promise<void>;
}

const conversations = new Map<string, PlayerConversation>();
const stages = new Map<string, Stage>();
const store = new ConversationStore({ maxHistory: 20 });
let deps: ConversationDeps = {};

export function setConversationDeps(next: ConversationDeps | null): void {
  deps = next ?? {};
}

export function resetConversations(): void {
  for (const conversation of conversations.values()) if (conversation.memoryTimer) clearTimeout(conversation.memoryTimer);
  conversations.clear();
  stages.clear();
  deps = {};
}

function fail(scope: string, err: unknown): void {
  console.error(`[village-conversation] ${scope}:`, (err as Error)?.message ?? err);
}

function conversationOf(userId: string): PlayerConversation {
  let conversation = conversations.get(userId);
  if (!conversation) {
    conversation = { routing: null, scene: [], epoch: 0, tail: Promise.resolve(), budget: { day: 0, calls: 0 }, remembered: new Map(), memoryTimer: null };
    conversations.set(userId, conversation);
  }
  return conversation;
}

function stageOf(userId: string): Stage {
  let stage = stages.get(userId);
  if (!stage) {
    stage = { outlet: null, tail: Promise.resolve() };
    stages.set(userId, stage);
  }
  return stage;
}

export function replierFor(npc: Npc): Replier {
  if (deps.replier) return deps.replier(npc);
  return new ChatEngine(chatProviders(npc));
}

export function parseRouting(raw: unknown, now: number = Date.now()): Routing | null {
  const r = asDict(raw);
  if (!r) return null;
  const to = asId(r.to);
  const hearers: Hearer[] = [];
  for (const entry of Array.isArray(r.hearers) ? r.hearers : []) {
    const e = asDict(entry);
    const id = asId(e?.id);
    if (!id || id === VOYAGEUR || hearers.some((h) => h.id === id)) continue;
    hearers.push({ id, distance: asDistance(e?.distance) });
    if (hearers.length >= MAX_HEARERS) break;
  }
  if (to && !hearers.some((h) => h.id === to)) hearers.unshift({ id: to, distance: null });
  return { to, hearers, at: now };
}

export function parseSay(raw: unknown, now: number = Date.now()): { text: string; routing: Routing } | null {
  const r = asDict(raw);
  const routing = parseRouting(raw, now);
  const text = typeof r?.text === "string" ? r.text.trim().slice(0, MAX_SAY_LENGTH) : "";
  return text && routing ? { text, routing } : null;
}

export function setRouting(userId: string, routing: Routing): void {
  conversationOf(userId).routing = routing;
}

export function currentRouting(userId: string, now: number = Date.now()): Routing | null {
  const routing = conversations.get(userId)?.routing ?? null;
  return routing && now - routing.at <= ROUTING_TTL_MS ? routing : null;
}

export function clearConversation(userId: string): void {
  const conversation = conversations.get(userId);
  if (!conversation) return;
  conversation.scene = [];
  conversation.routing = null;
  conversation.epoch++;
  conversation.remembered.clear();
  if (conversation.memoryTimer) clearTimeout(conversation.memoryTimer);
  conversation.memoryTimer = null;
}

export function addLine(userId: string, line: Omit<SceneLine, "at">, now: number = Date.now()): void {
  const conversation = conversationOf(userId);
  conversation.scene = conversation.scene.filter((l) => now - l.at <= SCENE_TTL_MS);
  conversation.scene.push({ ...line, at: now });
  const dropped = conversation.scene.slice(0, -SCENE_MAX_LINES);
  // Une discussion sans pause n'atteint jamais MEMORY_QUIET_MS : sans ca, ses premieres repliques sortiraient sans etre notees.
  if (dropped.some((l) => [l.speaker, ...l.hearers].some((id) => id !== VOYAGEUR && l.at > (conversation.remembered.get(id) ?? 0)))) flushMemories(userId, now);
  conversation.scene.splice(0, dropped.length);
  if (conversation.memoryTimer) clearTimeout(conversation.memoryTimer);
  conversation.memoryTimer = setTimeout(() => flushMemories(userId), MEMORY_QUIET_MS);
  conversation.memoryTimer.unref?.();
}

function involves(line: SceneLine, id: string): boolean {
  return line.speaker === id || line.hearers.includes(id);
}

function voiceOf(userId: string, speaker: string, fallback: string[]): string[] {
  const heard = hearersOf(worldView(userId, null), speaker, false);
  return heard ? heard.map((a) => a.id).filter((id) => id !== PLAYER_ID) : fallback;
}

function heardSpeaker(userId: string, speaker: string, group: Hearer[]): Hearer[] {
  const heard = hearersOf(worldView(userId, null), speaker, false);
  return heard ? group.filter((h) => heard.some((a) => a.id === h.id)) : group;
}

export function flushMemories(userId: string, now: number = Date.now()): void {
  const conversation = conversations.get(userId);
  if (!conversation) return;
  if (conversation.memoryTimer) clearTimeout(conversation.memoryTimer);
  conversation.memoryTimer = null;
  const recent = conversation.scene.filter((l) => now - l.at <= SCENE_TTL_MS);
  const ids = new Set<string>();
  for (const line of recent) for (const id of [line.speaker, line.to, ...line.hearers]) if (id && id !== VOYAGEUR) ids.add(id);
  for (const id of ids) {
    const since = conversation.remembered.get(id) ?? 0;
    const lived = recent.filter((l) => l.at > since && involves(l, id));
    if (!lived.length) continue;
    conversation.remembered.set(id, now);
    rememberScene(userId, id, lived);
  }
}

function heardBy(userId: string, ids: string[], keep: (line: SceneLine) => boolean = () => true, now: number = Date.now()): SceneLine[] {
  return (conversations.get(userId)?.scene ?? [])
    .filter((l) => now - l.at <= SCENE_TTL_MS && keep(l))
    .filter((l) => ids.some((id) => involves(l, id)))
    .slice(-SCENE_PROMPT_LINES);
}

export function sceneFor(userId: string, npcId: string, now: number = Date.now()): SceneLine[] {
  return heardBy(userId, [npcId], (l) => l.storedFor !== npcId, now);
}

function nameIn(snapshot: VillageSnapshot, id: string): string {
  if (id === VOYAGEUR) return "le voyageur";
  return snapshot.villagers.find((v) => v.id === id)?.name ?? id;
}

function formatMeters(distance: number): string {
  return String(Math.round(distance * 10) / 10).replace(".", ",");
}

function speakerLabel(snapshot: VillageSnapshot, id: string, self: string | null): string {
  if (id === self) return "Toi";
  const name = nameIn(snapshot, id);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function audienceLabel(snapshot: VillageSnapshot, to: string | null, self: string | null): string {
  if (!to) return "a tous ceux qui l'entendent";
  if (to === self) return "a toi";
  if (to === VOYAGEUR) return "au voyageur";
  return `a ${nameIn(snapshot, to)}`;
}

function lineText(snapshot: VillageSnapshot, line: SceneLine, self: string | null): string {
  if (line.act) return `- ${speakerLabel(snapshot, line.speaker, self)} (geste) : ${line.text}.`;
  return `- ${speakerLabel(snapshot, line.speaker, self)}, ${audienceLabel(snapshot, line.to, self)} : « ${line.text} »`;
}

export function sceneSection(view: VillageView, lines: SceneLine[], company: Hearer[]): string[] {
  const snapshot = view.snapshot;
  const self = view.self.id;
  const out: string[] = [];
  if (lines.length) {
    out.push("CE QUI SE DIT ET SE FAIT AUTOUR DE TOI (ce que tu as entendu et vu, du plus ancien au plus recent) :");
    for (const line of lines) out.push(lineText(snapshot, line, self));
  }
  const others = company.filter((h) => h.id !== self && snapshot.villagers.some((v) => v.id === h.id));
  if (others.length) {
    const described = others.map((h) => `${nameIn(snapshot, h.id)}${h.distance === null ? "" : ` (a ${formatMeters(h.distance)} m du voyageur)`}`);
    out.push(`Entendent aussi ce qui se dit ici : ${described.join(", ")}.`);
  }
  return out;
}

export function attachVoiceOutlet(userId: string, outlet: VoiceOutlet): () => void {
  const stage = stageOf(userId);
  stage.outlet = outlet;
  return () => {
    if (stage.outlet === outlet) stage.outlet = null;
  };
}

export function acquireStage(userId: string): Promise<() => void> {
  const stage = stageOf(userId);
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const previous = stage.tail;
  stage.tail = previous.then(() => gate);
  return previous.then(() => {
    let done = false;
    const release = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      open();
    };
    const timer = setTimeout(release, STAGE_HOLD_MS);
    return release;
  });
}

export async function speak(
  userId: string,
  npc: Npc,
  produce: (write: (delta: string) => void, setEmotion: ((emotion: NpcEmotion | null) => void) | null) => Promise<string>,
  subtitled = true,
): Promise<string> {
  const release = await acquireStage(userId);
  let turn: SpeechTurn | null = null;
  let setEmotion: ((emotion: NpcEmotion | null) => void) | null = null;
  try {
    const outlet = stageOf(userId).outlet;
    if (outlet) {
      try {
        const { tts, persistent } = outlet.ttsFor(npc);
        // Remise a null : la voix est reutilisee et garderait l'humeur de la replique precedente.
        tts.setEmotion?.(null);
        if (tts.setEmotion) setEmotion = (emotion) => void tts.setEmotion?.(emotion);
        turn = new SpeechTurn(tts, (event) => outlet.send(event.type === "audio_start" ? { ...event, speaker: npc.id } : event), !persistent);
      } catch (err) {
        fail(`voix de ${npc.id}`, err);
      }
    }
    const full = (await produce((delta) => turn?.write(delta), setEmotion)).trim();
    if (soundsEnglish(full)) console.warn(`[village-conversation] ${npc.id} a parle anglais : ${full}`);
    if (full && subtitled) pushToUser(userId, { type: "npc_say", npc: npc.id, text: full });
    await turn?.finishText();
    return full;
  } catch (err) {
    turn?.cancel();
    throw err;
  } finally {
    release();
  }
}

export async function prepareSpeech(userId: string, npc: Npc, text: string): Promise<PreparedSpeech | null> {
  const outlet = stageOf(userId).outlet;
  if (!outlet?.spareTtsFor) return null;
  const events: Array<Record<string, unknown>> = [];
  try {
    const turn = new SpeechTurn(outlet.spareTtsFor(npc).tts, (event) => events.push(event), true);
    turn.write(text);
    await turn.finishText();
  } catch (err) {
    fail(`voix preparee de ${npc.id}`, err);
    return null;
  }
  const last = events[events.length - 1];
  return last?.type === "audio_end" && last.status === "ok" ? { events } : null;
}

export async function speakPrepared(userId: string, npc: Npc, speech: PreparedSpeech, text: string, subtitled = true): Promise<boolean> {
  const release = await acquireStage(userId);
  try {
    const outlet = stageOf(userId).outlet;
    if (!outlet) return false;
    const id = randomUUID();
    for (const event of speech.events) outlet.send({ ...event, request_id: id, ...(event.type === "audio_start" ? { speaker: npc.id } : {}) });
    if (subtitled) pushToUser(userId, { type: "npc_say", npc: npc.id, text });
    return true;
  } finally {
    release();
  }
}

function floorCap(): number {
  const raw = process.env.VILLAGE_FLOOR_CALLS_PER_DAY;
  const value = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : DEFAULT_FLOOR_CALLS_PER_DAY;
}

function spendFloor(userId: string, day: number): boolean {
  const budget = conversationOf(userId).budget;
  if (budget.day !== day) {
    budget.day = day;
    budget.calls = 0;
  }
  if (budget.calls >= floorCap()) return false;
  budget.calls++;
  return true;
}

async function villagersOf(userId: string, ids: string[]): Promise<Array<{ id: string; member: VillageMembership }>> {
  const found = await Promise.all(ids.map(async (id) => ({ id, member: await resolveMembership(userId, id) })));
  return found.filter((f): f is { id: string; member: VillageMembership } => f.member !== null);
}

function available(userId: string, id: string): boolean {
  const seen = worldView(userId, null).npcs.find((n) => n.id === id);
  return !seen || (seen.alive && seen.activity !== "sleep");
}

const ACTIVITY_FR: Record<string, string> = {
  work: "au travail",
  moving: "en chemin",
  talking: "en conversation",
  combat: "en plein combat",
  idle: "sans occupation",
};

function candidateLines(view: VillageView, distance: number | null): string[] {
  const self = view.self;
  const me = view.world.npcs.find((n) => n.id === self.id);
  const details = [
    view.superior ? `sous les ordres ${de(view.superior.name)}` : null,
    distance !== null ? `a ${formatMeters(distance)} m du voyageur` : null,
    me ? placeName(view, me.place) : null,
    me ? ACTIVITY_FR[me.activity] ?? null : null,
  ].filter((x): x is string => !!x);
  const lines = [`- ${self.id} : ${self.name}, ${view.role.label}${details.length ? `, ${details.join(", ")}` : ""}.`];
  const persona = self.persona.trim();
  if (persona) lines.push(`  Son caractere : ${persona.length > PERSONA_CHARS ? `${persona.slice(0, PERSONA_CHARS)}...` : persona}`);
  const orders = instructionsFor(view, self);
  if (orders.length) lines.push(`  Ses consignes : ${orders.map((i) => `« ${i.text} »`).join(" ; ")}`);
  if (view.journal.length) lines.push(`  Ce qu'il a note : ${view.journal.map((n) => n.text).join(" ; ")}`);
  return lines;
}

export function buildFloorMessages(
  mode: "answer" | "interject",
  views: Array<{ view: VillageView; distance: number | null }>,
  scene: SceneLine[],
  addressee: string | null = null,
): { system: string; user: string } {
  const first = views[0].view;
  const snapshot = first.snapshot;
  const world = first.world;
  const situation = [`jour ${snapshot.state.day}`];
  if (world.hour !== null) situation.push(`il est environ ${formatHour(world.hour)}`);
  if (world.isNight !== null) situation.push(world.isNight ? "il fait nuit" : "il fait jour");
  const customs = customsLines(first);
  const question =
    mode === "answer"
      ? [
          addressee
            ? `Le voyageur vient de s'adresser a ${nameIn(snapshot, addressee)}, qui ne peut pas lui repondre en ce moment.`
            : "Le voyageur vient de parler sans regarder personne en particulier : il s'adresse a tous ceux qui l'entendent.",
          "Decide qui lui repond. Chacun agit selon son caractere, ses consignes et les valeurs du village. Si personne n'a de raison de lui repondre, personne ne repond.",
        ]
      : [
          "Personne ne s'est adresse a ceux qui sont listes ci-dessus : ils ne font qu'entendre.",
          "Decide si l'un d'eux prend la parole maintenant, de lui-meme. Chacun agit selon son caractere, ses consignes et les valeurs du village. Par defaut personne ne parle : on laisse repondre celui a qui l'on s'adresse. Il faut une vraie raison de parler maintenant ; l'envie d'ajouter un commentaire n'en est pas une.",
          "Ce qui vient d'etre dit ou demande n'est jamais une raison de le redire : une consigne que quelqu'un vient d'appliquer est deja appliquee. Quand une question vient d'etre posee au voyageur, on le laisse repondre. Dans le doute, personne ne parle.",
        ];
  const user = [
    `Tu observes ce qui se dit au village de ${snapshot.village.name}. Tu ne parles pas toi-meme : tu decides seulement qui prend la parole.`,
    "",
    `SITUATION : ${situation.join(" ; ")}.`,
    ...(customs.length ? ["", ...customs] : []),
    "",
    "CE QUI VIENT DE SE DIRE (du plus ancien au plus recent) :",
    ...(scene.length ? scene.map((l) => lineText(snapshot, l, null)) : ["- (rien)"]),
    "",
    mode === "answer" ? "CEUX QUI ENTENDENT ET POURRAIENT REPONDRE :" : "CEUX QUI ENTENDENT ET POURRAIENT PRENDRE LA PAROLE :",
    ...views.flatMap((v) => candidateLines(v.view, v.distance)),
    "",
    ...question,
    `Reponds avec ce JSON strict : {"speaker": null} si personne ne parle, sinon {"speaker": "<identifiant>", "to": "<identifiant de celui a qui il s'adresse, ou ${VOYAGEUR}>", "reason": "<sa raison de parler, et ce qu'il apporte que personne n'a encore dit, en une phrase>"}.`,
  ].join("\n");
  return { system: JSON_ONLY, user };
}

export function parseFloorDecision(raw: unknown, views: VillageView[], group: string[]): FloorDecision | null {
  const r = asDict(raw);
  if (!r || !("speaker" in r)) return null;
  const said = asId(r.speaker);
  if (!said) return { speaker: null, to: null, reason: "" };
  const match = views.find((v) => v.self.id === said || v.self.name.toLowerCase() === said.toLowerCase());
  if (!match) return null;
  const speaker = match.self.id;
  const toRaw = asId(r.to);
  let to: string | null = null;
  if (toRaw && toRaw.toLowerCase() === VOYAGEUR) {
    to = VOYAGEUR;
  } else if (toRaw) {
    const named = match.snapshot.villagers.find((v) => v.id === toRaw || v.name.toLowerCase() === toRaw.toLowerCase());
    if (named && named.id !== speaker && group.includes(named.id)) to = named.id;
  }
  const reason = typeof r.reason === "string" ? r.reason.trim().slice(0, 300) : "";
  return { speaker, to, reason };
}

function nearest(views: Array<{ view: VillageView; distance: number | null }>): FloorDecision {
  const sorted = [...views].sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  return { speaker: sorted[0].view.self.id, to: VOYAGEUR, reason: "" };
}

export async function decideFloor(userId: string, mode: "answer" | "interject", group: Hearer[], exclude: string | null): Promise<FloorDecision | null> {
  const ids = group.map((h) => h.id).filter((id) => id !== exclude && available(userId, id));
  const villagers = await villagersOf(userId, ids);
  if (villagers.length === 0) return null;
  const villageId = villagers[0].member.villageId;
  const snapshot = await loadSnapshot(userId, villageId);
  if (!snapshot) return null;
  const journals = await Promise.all(villagers.map((v) => listJournal(userId, villageId, v.id, JOURNAL_NOTES).catch(() => [])));
  const views: Array<{ view: VillageView; distance: number | null }> = [];
  villagers.forEach((v, i) => {
    const view = viewFrom(snapshot, v.id, worldView(userId, v.id), journals[i]);
    if (view) views.push({ view, distance: group.find((h) => h.id === v.id)?.distance ?? null });
  });
  if (views.length === 0) return null;
  const fallback = mode === "answer" ? nearest(views) : null;
  if (fallback && exclude === null && views.length === 1) return fallback;
  const providers = deps.providers ?? defaultProviders();
  if (!decisionsEnabled() || providers.length === 0) return fallback;
  const heard = heardBy(userId, views.map((v) => v.view.self.id));
  const { system, user } = buildFloorMessages(mode, views, heard, mode === "answer" ? exclude : null);
  const answer = await callProviders(
    providers,
    [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    () => spendFloor(userId, snapshot.state.day),
  );
  if (!answer) return fallback;
  let decision: FloorDecision | null = null;
  try {
    decision = parseFloorDecision(JSON.parse(answer.text), views.map((v) => v.view), group.map((h) => h.id));
  } catch {
    decision = null;
  }
  if (decision?.speaker) console.log(`[village-conversation ${userId}] ${decision.speaker} prend la parole (${mode}) : ${decision.reason}`);
  return decision ?? fallback;
}

export async function prepareReply(
  userId: string,
  npcId: string,
  userText: string | null,
  company: Hearer[],
  missionState: MissionState,
  opts: { note?: string; applyMissions: boolean; channel: "text" | "audio" },
): Promise<PreparedReply | null> {
  const npc = await getNpc(npcId);
  if (npc.id !== npcId) return null;
  const member = await resolveMembership(userId, npcId);
  const [view, history] = await Promise.all([
    loadVillageView(userId, member),
    store.loadRecent(userId, npcId).catch((err) => {
      fail(`historique de ${npcId}`, err);
      return [];
    }),
  ]);
  // Apres la lecture de l'historique (sinon la replique y serait en double), avant l'appel au LLM.
  if (userText) void store.append(userId, npcId, "user", userText, opts.channel);
  const givesMissions = view ? view.role.givesMissions : member?.givesMissions ?? false;
  const actions = opts.applyMissions && givesMissions ? applyDeterministicMissionActions(missionState) : { events: [], notes: [] };
  const scene = view ? sceneSection(view, sceneFor(userId, npcId), company) : [];
  const system = buildSystemPrompt(npc, givesMissions ? missionState.all() : [], missionState.getInventory(), missionState.getPlayer(), view, scene);
  const messages: ChatPromptMessage[] = [
    { role: "system", content: system },
    ...history,
    ...(userText ? [{ role: "user" as const, content: userText }] : []),
    ...actions.notes.map((n) => ({ role: "system" as const, content: n })),
    ...(opts.note ? [{ role: "system" as const, content: opts.note }] : []),
  ];
  return { npc, member, messages, events: actions.events.map((e) => ({ ...e })) };
}

export async function beginRoutedTurn(userId: string, routing: Routing, text: string): Promise<RoutedTurn> {
  const conversation = conversationOf(userId);
  const epoch = ++conversation.epoch;
  let responder: string | null = null;
  if (routing.to && available(userId, routing.to) && (await resolveMembership(userId, routing.to))) {
    responder = routing.to;
  } else if (routing.hearers.length) {
    responder = (await decideFloor(userId, "answer", routing.hearers, routing.to))?.speaker ?? null;
  }
  addLine(userId, { speaker: VOYAGEUR, to: routing.to, text, hearers: routing.hearers.map((h) => h.id), storedFor: responder });
  console.log(
    `[village-conversation ${userId}] le voyageur parle ${routing.to ? `a ${routing.to}` : "a la cantonade"} (entendent : ${routing.hearers.map((h) => h.id).join(", ") || "personne"}) -> ${responder ?? "personne ne repond"}`,
  );
  return { responder, epoch, routing };
}

export function finishRoutedTurn(channel: TurnChannel, turn: RoutedTurn, prepared: PreparedReply, userText: string, reply: string): void {
  const { userId } = channel;
  const responder = prepared.npc.id;
  void store.append(userId, responder, "assistant", reply, channel.kind);
  addLine(userId, { speaker: responder, to: VOYAGEUR, text: reply, hearers: voiceOf(userId, responder, turn.routing.hearers.map((h) => h.id)), storedFor: responder });
  afterVillageTurn(userId, prepared.member, userText, reply);
  scheduleInterjections(channel, turn, responder);
}

export async function handleSay(channel: TurnChannel, raw: unknown): Promise<boolean> {
  const say = parseSay(raw);
  if (!say) return false;
  const { userId } = channel;
  setRouting(userId, say.routing);
  const turn = await beginRoutedTurn(userId, say.routing, say.text);
  if (!turn.responder) return true;
  const prepared = await prepareReply(userId, turn.responder, say.text, say.routing.hearers, channel.missionState, { applyMissions: true, channel: channel.kind });
  if (!prepared) return true;
  for (const event of prepared.events) channel.sendEvent(event);
  const replier = replierFor(prepared.npc);
  const reply = await speak(userId, prepared.npc, (write, setEmotion) => respondWithEmotion(replier, prepared.messages, write, setEmotion));
  if (reply) finishRoutedTurn(channel, turn, prepared, say.text, reply);
  return true;
}

function interjectionNote(snapshot: VillageSnapshot | null, decision: FloorDecision): string {
  let audience = "a ceux qui sont la";
  if (decision.to === VOYAGEUR) audience = "au voyageur";
  else if (decision.to) audience = `a ${snapshot ? nameIn(snapshot, decision.to) : decision.to}`;
  return [
    "NOTE : personne ne t'a adresse la parole. Tu prends la parole de toi-meme dans ce qui se dit autour de toi (voir CE QUI SE DIT ET SE FAIT AUTOUR DE TOI)",
    decision.reason ? `, parce que : ${decision.reason}` : "",
    `. Tu t'adresses ${audience}. Une ou deux phrases courtes, avec tes propres mots : ne reprends jamais ce que quelqu'un vient de dire.`,
  ].join("");
}

function scheduleInterjections(channel: TurnChannel, turn: RoutedTurn, lastSpeaker: string): void {
  if (!decisionsEnabled() || turn.routing.hearers.length < 2) return;
  const conversation = conversationOf(channel.userId);
  conversation.tail = conversation.tail
    .then(() => runInterjections(channel, turn, lastSpeaker))
    .catch((err) => fail(`interventions pour ${channel.userId}`, err));
}

export function whenConversationIdle(userId: string): Promise<void> {
  return conversations.get(userId)?.tail ?? Promise.resolve();
}

async function runInterjections(channel: TurnChannel, turn: RoutedTurn, firstSpeaker: string): Promise<void> {
  const { userId } = channel;
  let last = firstSpeaker;
  for (let round = 0; round < MAX_INTERJECTIONS; round++) {
    if (conversationOf(userId).epoch !== turn.epoch) return;
    const decision = await decideFloor(userId, "interject", heardSpeaker(userId, last, turn.routing.hearers), last);
    if (!decision?.speaker || conversationOf(userId).epoch !== turn.epoch) return;
    const member = await resolveMembership(userId, decision.speaker);
    const snapshot = member ? await loadSnapshot(userId, member.villageId) : null;
    const prepared = await prepareReply(userId, decision.speaker, null, turn.routing.hearers, channel.missionState, {
      note: interjectionNote(snapshot, decision),
      applyMissions: false,
      channel: channel.kind,
    });
    if (!prepared) return;
    const heard = heardBy(userId, [decision.speaker]).at(-1);
    const replier = replierFor(prepared.npc);
    const who = decision.to === VOYAGEUR ? PLAYER_ID : (decision.to ?? "");
    const speaker = decision.speaker;
    const line = await speak(userId, prepared.npc, (write, setEmotion) => {
      pushToUser(userId, { type: "village_act", act: "speak", npc: speaker, who, ms: INTERJECTION_GESTURE_MS, loud: false });
      return respondWithEmotion(replier, prepared.messages, write, setEmotion);
    });
    if (!line) return;
    addLine(userId, { speaker, to: decision.to, text: line, hearers: voiceOf(userId, speaker, turn.routing.hearers.map((h) => h.id)), storedFor: null });
    if (heard && snapshot) afterVillageTurn(userId, prepared.member, `${speakerLabel(snapshot, heard.speaker, null)} : ${heard.text}`, line);
    last = decision.speaker;
  }
}

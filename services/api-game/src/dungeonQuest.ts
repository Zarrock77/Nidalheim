import type OpenAI from "openai";
import { resolveChatModels } from "./chatModels.js";
import type { ClientMission, ClientPlayerProgress } from "./missionState.js";
import { llmProviders } from "./providers/llmProviders.js";

/**
 * Quete d'un garde (un objet au fond d'un donjon de montagne) ou de Sigrid (des plantes pour un remede, `quantity`). Le client
 * choisit le lieu et ce qu'il faut rapporter ; ici on n'ecrit que l'histoire. La quete rejoint ensuite les missions du client (`mission_sync`), donc elle est
 * confiee et validee par les memes regles deterministes que les autres.
 */

export interface DungeonQuestSite {
  id: string;
  name: string;
  lore: string;
  level: number;
}

export interface QuestLook {
  id: string;
  name: string;
}

export interface DungeonQuestRequest {
  site: DungeonQuestSite;
  /** Item du catalogue qui prete son modele 3D a l'objet de la quete, tire par le client. */
  look: QuestLook;
  /** Cueillette : rapporter autant de `look`, un vrai item, et non un objet unique. */
  quantity?: number;
  /** Nom du villageois que ce remede soigne ; absent avec un ancien client. */
  patient?: string;
}

export interface DungeonQuest {
  name: string;
  lookItemId: string;
  objectiveItemName: string;
  objectiveDescription: string;
  missionPrompt: string;
}

export interface QuestProvider {
  label: string;
  model: string;
  client: { chat: { completions: { create(body: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming, options?: { timeout?: number; maxRetries?: number }): Promise<{ choices: Array<{ message?: { content?: string | null } }> }> } } };
}

const MAX_LENGTH = { name: 60, objectiveItemName: 40, objectiveDescription: 300, missionPrompt: 900 } as const;
/** Tire au sort : laisse libre, le modele donne presque toujours une plaie a un chasseur. */
/** Le malade marche jusqu'à la hutte et le joueur lui parle : ni muet, ni inconscient. */
const AILMENTS = [
  "un sommeil qui épuise au lieu de reposer", "un froid qui ne quitte plus les os", "une toux noire", "des cauchemars que tout un foyer partage",
  "une fièvre qui revient chaque nuit", "une voix qui s'éteint dans un râle", "des mains qui tremblent et lâchent tout", "un ventre qui refuse toute nourriture",
  "une morsure de bête qui noircit", "des yeux qui ne supportent plus la lumière", "des voix de morts qu'on est seul à entendre", "des jambes qui flanchent à chaque pas",
];
const ATTEMPTS = 2;
const TIMEOUT_MS = 20_000;

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Ces textes viennent du client et partent dans un prompt : ils sont bornes. null = demande inexploitable. */
export function parseDungeonQuestRequest(raw: { site?: unknown; look?: unknown; quantity?: unknown; patient?: unknown }): DungeonQuestRequest | null {
  const s = (raw.site && typeof raw.site === "object" ? raw.site : {}) as Record<string, unknown>;
  const site = {
    id: text(s.id, 40),
    name: text(s.name, 60),
    lore: text(s.lore, 300),
    level: typeof s.level === "number" && Number.isFinite(s.level) ? Math.max(1, Math.floor(s.level)) : 1,
  };
  const l = (raw.look && typeof raw.look === "object" ? raw.look : {}) as Record<string, unknown>;
  const look = { id: text(l.id, 40), name: text(l.name, 60) };
  if (!site.id || !site.name || !look.id || !look.name) return null;
  if (raw.quantity === undefined) return { site, look };
  const quantity = raw.quantity;
  if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) return null;
  const patient = text(raw.patient, 40);
  return { site, look, quantity, ...(patient ? { patient } : {}) };
}

/** Quete toute faite, quand aucun fournisseur ne rend de texte valable. */
export function fallbackQuest({ site, look, quantity, patient }: DungeonQuestRequest): DungeonQuest {
  if (quantity) {
    const who = patient ?? "Un malade";
    return {
      name: `Cueillette : ${look.name}`,
      lookItemId: look.id,
      objectiveItemName: look.name,
      objectiveDescription: `${who} brûle de fièvre${patient ? ", alité dans la hutte de Sigrid" : " au village"}. Cueille ${quantity} ${look.name.toLowerCase()} parmi les plantes du village et rapporte-les à Sigrid.`,
      missionPrompt: `Tu envoies le voyageur cueillir ${quantity} ${look.name.toLowerCase()} au village, pour un remède. ${who} brûle de fièvre${patient ? ", alité dans ta hutte" : ""}. Dis-lui de te les rapporter.`,
    };
  }
  return {
    name: site.name,
    lookItemId: look.id,
    objectiveItemName: look.name,
    objectiveDescription: `Un bien volé au village est caché dans la salle la plus profonde du donjon « ${site.name} ». Rapporte-le à un garde.`,
    missionPrompt: `Tu envoies le voyageur dans la montagne, au donjon « ${site.name} », reprendre un bien volé au village (${look.name}). Préviens-le du danger et dis-lui de te le rapporter.`,
  };
}

function buildPrompt({ site, look, quantity, patient }: DungeonQuestRequest, missions: ClientMission[], player: ClientPlayerProgress): string {
  const past = missions.slice(-8).map((m) => `« ${m.name} » (${m.completed ? "accomplie" : "en cours"}) : ${m.objectiveDescription}`);
  if (quantity) {
    return [
      "Tu écris une quête pour Nidalheim, un jeu dark fantasy nordique. Sigrid, vieille sorcière et guérisseuse du village, la confie au voyageur : il lui manque une plante pour soigner un malade.",
      `À RAPPORTER : ${quantity} « ${look.name} ». ${site.lore}`,
      `LE MAL À SOIGNER : ${AILMENTS[Math.floor(Math.random() * AILMENTS.length)]}. Donne-lui un détail à toi.`,
      patient ? `LE MALADE : ${patient}, un garde du village. Il a quitté son poste et il est alité chez Sigrid, dans sa hutte en lisière de la forêt ; le voyageur l'y verra.` : "",
      past.length ? `QUÊTES DÉJÀ DONNÉES (fais-y suite si c'est naturel, ne répète pas leur intrigue) :\n- ${past.join("\n- ")}` : "",
      "",
      "Réponds par un objet JSON avec exactement ces champs :",
      '- "name" : le titre de la quête, 60 caractères au plus.',
      `- "objectiveDescription" : une ou deux phrases pour le journal du joueur, en le tutoyant, 300 caractères au plus. Elles contiennent « ${look.name} » et le nombre ${quantity} en chiffres, disent qui est malade et de quoi, où cueillir, et qu'il faut les rapporter à Sigrid.`,
      `- "missionPrompt" : une consigne à Sigrid, pas une réplique : deux ou trois phrases, 900 caractères au plus, qui commencent par « Tu envoies le voyageur ». Elles contiennent « ${look.name} » et le nombre ${quantity} en chiffres, décrivent le mal, ce que la plante y peut, et qu'il doit te les rapporter.`,
      "",
      `${patient ? `Les deux textes nomment ${patient}. Son mal ne le tue pas et ne le défigure pas : le remède le remettra sur pied.` : "Le malade reste sans nom : dis plutôt son métier, son âge ou sa maison. Le voyageur ne le rencontre pas."} N'invente ni danger sur le chemin, ni autre lieu, ni autre plante, ni récompense, ni délai. Français correct, avec les accents.`,
    ].filter(Boolean).join("\n");
  }
  return [
    "Tu écris une quête pour Nidalheim, un jeu dark fantasy nordique. Un garde du village la confie au voyageur, déjà admis au village.",
    `LIEU : le donjon de montagne « ${site.name} ». ${site.lore}`,
    `DIFFICULTÉ du lieu : ${site.level} sur 4. Le voyageur est au niveau ${player.level} sur ${player.maxLevel}.`,
    past.length ? `QUÊTES DÉJÀ DONNÉES (fais-y suite si c'est naturel, ne répète ni leur objet ni leur intrigue) :\n- ${past.join("\n- ")}` : "",
    `OBJET À RAPPORTER : un objet unique qui, dans le jeu, a l'apparence de « ${look.name} ».`,
    "",
    "Réponds par un objet JSON avec exactement ces champs :",
    `- "objectiveItemName" : le nom de cet objet, du même genre que son apparence (une dague reste une dague) mais avec une histoire : un ancien propriétaire, un usage, une marque. Pas « ${look.name} » tel quel. 40 caractères au plus.`,
    '- "name" : le titre de la quête, 60 caractères au plus.',
    `- "objectiveDescription" : une ou deux phrases pour le journal du joueur, en le tutoyant, 300 caractères au plus. Elles nomment l'objet et « ${site.name} », et disent qu'il est dans la salle la plus profonde.`,
    `- "missionPrompt" : une consigne au garde, pas une réplique : deux à quatre phrases, 900 caractères au plus, qui commencent par « Tu envoies le voyageur ». Elles disent où, pourquoi le village veut cet objet, ce qui attend le voyageur sur place, et qu'il doit le rapporter à un garde. Elles nomment « ${site.name} ». Aucun nom de villageois.`,
    "",
    "N'invente ni personnage à rencontrer, ni piège, ni autre lieu, ni récompense : seuls l'objet et ce que dit LIEU existent dans le jeu. Français correct, avec les accents ; contracte l'article du lieu (« aux Gardiens », jamais « à Les Gardiens »).",
  ].filter(Boolean).join("\n");
}

const plain = (value: string): string => value.toLowerCase().replaceAll("’", "'");

/** null = quete valable, sinon ce qui ne va pas (renvoye au modele). */
function problemWith(quest: Record<string, unknown>, { site, look, quantity, patient }: DungeonQuestRequest): string | null {
  for (const [field, max] of Object.entries(MAX_LENGTH)) {
    const value = quest[field];
    if (typeof value !== "string" || !value.trim()) return `${field} manquant`;
    if (value.trim().length > max) return `${field} dépasse ${max} caractères`;
  }
  if (quantity) {
    for (const field of ["objectiveDescription", "missionPrompt"]) {
      const written = plain(String(quest[field]));
      if (!written.includes(plain(look.name))) return `${field} ne nomme pas « ${look.name} »`;
      if (!new RegExp(`\\b${quantity}\\b`).test(written)) return `${field} ne donne pas le nombre ${quantity} en chiffres`;
      if (patient && !written.includes(plain(patient))) return `${field} ne nomme pas ${patient}`;
    }
    return null;
  }
  // Sans le nom du lieu, le joueur ne sait pas ou aller. L'article peut se contracter : « aux Gardiens ».
  const place = plain(site.name).replace(/^(les? |la |l')/, "");
  for (const field of ["objectiveDescription", "missionPrompt"]) {
    if (!plain(String(quest[field])).includes(place)) return `${field} ne nomme pas « ${site.name} »`;
  }
  return null;
}

function defaultProviders(): QuestProvider[] {
  const chat = resolveChatModels(null);
  const models = { ...chat, groq: process.env.DUNGEON_LLM_MODEL || chat.groq };
  return llmProviders().map((p) => ({ client: p.client, model: models[p.id], label: p.id }));
}

export async function generateDungeonQuest(
  request: DungeonQuestRequest,
  missions: ClientMission[],
  player: ClientPlayerProgress,
  providers: QuestProvider[] = defaultProviders(),
): Promise<DungeonQuest> {
  const prompt = buildPrompt(request, missions, player);
  for (const p of providers) {
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [{ role: "user", content: prompt }];
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        const res = await p.client.chat.completions.create(
          { model: p.model, messages, response_format: { type: "json_object" }, temperature: 0.8 }, // deux parties, deux histoires
          { timeout: TIMEOUT_MS, maxRetries: 0 },
        );
        const answer = res.choices[0]?.message?.content ?? "";
        let quest: Record<string, unknown> = {};
        try {
          quest = Object(JSON.parse(answer)) as Record<string, unknown>;
        } catch { /* reste vide : refusee juste en dessous */ }
        if (request.quantity) quest.objectiveItemName = request.look.name; // une vraie plante du jeu : le modele ne la renomme pas
        const problem = problemWith(quest, request);
        if (!problem) {
          return {
            name: text(quest.name, MAX_LENGTH.name),
            lookItemId: request.look.id,
            objectiveItemName: text(quest.objectiveItemName, MAX_LENGTH.objectiveItemName),
            objectiveDescription: text(quest.objectiveDescription, MAX_LENGTH.objectiveDescription),
            missionPrompt: text(quest.missionPrompt, MAX_LENGTH.missionPrompt),
          };
        }
        console.warn(`[dungeon-quest] ${p.label}, essai ${attempt} refuse : ${problem}`);
        messages.push({ role: "assistant", content: answer }, { role: "user", content: `Refusé : ${problem}. Renvoie le JSON complet corrigé.` });
      } catch (err) {
        console.error(`[dungeon-quest] ${p.label} en echec :`, (err as Error)?.message ?? err);
        break; // panne ou quota : le fournisseur suivant, sans attendre
      }
    }
  }
  console.warn(`[dungeon-quest] quete de secours pour ${request.site.id}`);
  return fallbackQuest(request);
}

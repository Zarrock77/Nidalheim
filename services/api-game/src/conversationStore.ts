import { randomUUID } from "node:crypto";
import { getPool } from "./db.js";
import type { ChatChannel, ChatMessage, ChatRole } from "./types.js";

export interface ConversationStoreOptions {
  maxHistory?: number;
  /** Attente avant chaque nouvel essai d'une ecriture ; la longueur borne le nombre d'essais. */
  retryDelaysMs?: number[];
}

interface ChatMessageRow {
  role: ChatRole;
  content: string;
}

const DEFAULT_NPC_ID = "default";
const RETRY_DELAYS_MS = [250, 1_000, 4_000];

// Ecritures en cours par joueur, partagees par tous les stores (texte, vocal, groupe) : created_at suit
// l'ordre reel des repliques meme pendant un nouvel essai, et un reset passe apres elles.
const writes = new Map<string, Promise<void>>();

function inOrder(userId: string, write: () => Promise<void>): Promise<void> {
  const run = (writes.get(userId) ?? Promise.resolve()).then(write);
  const settled = run.catch(() => {}).then(() => {
    if (writes.get(userId) === settled) writes.delete(userId);
  });
  writes.set(userId, settled);
  return run;
}

export class ConversationStore {
  private readonly maxHistory: number;
  private readonly retryDelaysMs: number[];

  constructor({ maxHistory = 20, retryDelaysMs = RETRY_DELAYS_MS }: ConversationStoreOptions = {}) {
    this.maxHistory = maxHistory;
    this.retryDelaysMs = retryDelaysMs;
  }

  async loadRecent(
    userId: string | null | undefined,
    npcId: string | null | undefined,
    limit: number = this.maxHistory,
  ): Promise<ChatMessage[]> {
    if (!userId) return [];
    const npc = npcId || DEFAULT_NPC_ID;
    const pool = getPool();
    const { rows } = await pool.query<ChatMessageRow>(
      `SELECT role, content
         FROM chat_messages
        WHERE user_id = $1 AND npc_id = $2
        ORDER BY created_at DESC
        LIMIT $3`,
      [userId, npc, limit],
    );
    return rows.reverse().map((r) => ({ role: r.role, content: r.content }));
  }

  /**
   * Ecrit une replique, avec nouveaux essais. Ne rejette jamais : une base en panne ne doit ni couper ni
   * retarder la reponse au joueur, l'abandon est journalise ici.
   */
  async append(
    userId: string | null | undefined,
    npcId: string | null | undefined,
    role: ChatRole,
    content: string,
    channel: ChatChannel = null,
  ): Promise<void> {
    if (!userId || !content) return;
    const npc = npcId || DEFAULT_NPC_ID;
    // Id fixe pour tous les essais : si la base a ecrit sans que la reponse nous parvienne, pas de doublon.
    const id = randomUUID();
    await inOrder(userId, async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          await this.insert(id, userId, npc, role, content, channel);
          return;
        } catch (err) {
          if (attempt >= this.retryDelaysMs.length) {
            console.error(`[conversation ${userId}/${npc}] replique '${role}' perdue apres ${attempt + 1} essais:`, (err as Error)?.message ?? err);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, this.retryDelaysMs[attempt]));
        }
      }
    });
  }

  private async insert(id: string, userId: string, npc: string, role: ChatRole, content: string, channel: ChatChannel): Promise<void> {
    const pool = getPool();
    await pool.query(
      `INSERT INTO chat_messages (id, user_id, npc_id, role, content, channel)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO NOTHING`,
      [id, userId, npc, role, content, channel],
    );
    if (role !== "assistant") return;
    // Glossaire : la premiere reponse d'un PNJ le decouvre. INSERT ... SELECT sur npcs : un id inconnu
    // n'insere rien au lieu de violer la cle etrangere. ON CONFLICT : les tours suivants ne dupliquent rien.
    await pool.query(
      `INSERT INTO npc_discoveries (user_id, npc_id)
       SELECT $1::uuid, id FROM npcs WHERE id = $2
       ON CONFLICT (user_id, npc_id) DO NOTHING`,
      [userId, npc],
    );
  }

  /** Supprime TOUT l'historique de chat d'un joueur ET ses PNJ decouverts (reset du jeu cote client). */
  async clearHistory(userId: string | null | undefined): Promise<void> {
    if (!userId) return;
    await inOrder(userId, async () => {
      const pool = getPool();
      await pool.query(`DELETE FROM chat_messages WHERE user_id = $1`, [userId]);
      // Un reset repart d'un glossaire vide : sans ca, les fiches resteraient debloquees sans aucune conversation.
      await pool.query(`DELETE FROM npc_discoveries WHERE user_id = $1`, [userId]);
    });
  }
}

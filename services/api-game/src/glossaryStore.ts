import { getPool } from "./db.js";
import type { GlossaryEntry } from "./types.js";

interface GlossaryRow {
  npc_id: string;
  codex_title: string;
  codex_description: string;
  first_met_at: string;
  last_reply: string | null;
  last_reply_at: string | null;
}

/** Evenement envoye au client en reponse a `glossary_request` (canal /text). */
export interface GlossaryEvent {
  type: "glossary";
  entries: GlossaryEntry[];
  error?: string;
}

export function toGlossaryEntry(row: GlossaryRow): GlossaryEntry {
  return {
    npcId: row.npc_id,
    title: row.codex_title,
    description: row.codex_description,
    firstMetAt: row.first_met_at,
    lastReply: row.last_reply,
    lastReplyAt: row.last_reply_at,
  };
}

export class GlossaryStore {
  /**
   * Entrees du glossaire d'un joueur : les PNJ qu'il a deja rencontres ET qui ont une fiche (titre et
   * texte non vides). Un PNJ sans fiche n'est jamais liste, mais sa decouverte est bien enregistree :
   * ecrire sa fiche plus tard le fait apparaitre pour ceux qui l'ont deja rencontre.
   *
   * Les dates sortent de SQL en ISO 8601 UTC, sans passer par un objet Date : `timestamp` sans fuseau est
   * lu par pg dans le fuseau du processus, et la valeur changerait avec la machine. L'hypothese est que
   * Postgres tourne en UTC (cas du conteneur du compose).
   */
  async list(userId: string | null | undefined): Promise<GlossaryEntry[]> {
    if (!userId) return [];
    const pool = getPool();
    const { rows } = await pool.query<GlossaryRow>(
      `SELECT d.npc_id,
              n.codex_title,
              n.codex_description,
              to_char(d.first_met_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS first_met_at,
              lm.content AS last_reply,
              to_char(lm.created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_reply_at
         FROM npc_discoveries d
         JOIN npcs n ON n.id = d.npc_id
         LEFT JOIN LATERAL (
                SELECT m.content, m.created_at
                  FROM chat_messages m
                 WHERE m.user_id = d.user_id AND m.npc_id = d.npc_id AND m.role = 'assistant'
                 ORDER BY m.created_at DESC
                 LIMIT 1
              ) lm ON true
        WHERE d.user_id = $1
          AND COALESCE(n.codex_title, '') <> ''
          AND COALESCE(n.codex_description, '') <> ''
        ORDER BY d.first_met_at ASC`,
      [userId],
    );
    return rows.map(toGlossaryEntry);
  }
}

/**
 * Construit l'evenement `glossary`. Une erreur de base ne doit jamais casser la connexion : le client recoit
 * une liste vide avec un message, et peut reessayer.
 */
export async function loadGlossaryEvent(
  store: Pick<GlossaryStore, "list">,
  userId: string,
): Promise<GlossaryEvent> {
  try {
    return { type: "glossary", entries: await store.list(userId) };
  } catch (err) {
    console.error(`[glossary ${userId}] list failed:`, (err as Error)?.message ?? err);
    return { type: "glossary", entries: [], error: "erreur interne" };
  }
}

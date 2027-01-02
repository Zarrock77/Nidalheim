export interface AuthenticatedUser {
  id: string;
  sub: string;
  username: string;
  role: string;
  iat?: number;
  exp?: number;
}

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export type ChatChannel = "text" | "audio" | null;

/** Une entree du glossaire en jeu (page Personnages) : un PNJ rencontre et sa fiche. Dates en ISO 8601 UTC. */
export interface GlossaryEntry {
  npcId: string;
  title: string;
  description: string;
  firstMetAt: string;
  lastReply: string | null;
  lastReplyAt: string | null;
}

export interface Npc {
  id: string;
  name: string;
  systemPrompt: string;
  voiceId: string | null;
  ttsModel: string | null;
  llmModel: string | null;
  /** Jeu de grognements joué à la place de la synthèse vocale (gruntVoice.ts). null = vraie voix. */
  grunt?: string | null;
}

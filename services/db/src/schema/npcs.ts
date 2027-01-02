import { pgTable, varchar, text, timestamp, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { villages, villageRoles } from './villages';

export const npcs = pgTable('npcs', {
  id: varchar('id', { length: 100 }).primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  systemPrompt: text('system_prompt').notNull(),
  voiceId: varchar('voice_id', { length: 100 }),
  ttsModel: varchar('tts_model', { length: 50 }),
  llmModel: varchar('llm_model', { length: 100 }),
  // Habitant secondaire : jeu de grognements (api-game/sounds/grunts/<nom>) joué à la place de la synthèse. NULL = vraie voix.
  grunt: varchar('grunt', { length: 20 }),
  // Fiche du glossaire en jeu (onglet Glossaire, page Personnages). Un PNJ sans titre ET sans texte n'a pas d'entrée.
  codexTitle: varchar('codex_title', { length: 120 }),
  codexDescription: text('codex_description'),
  villageId: varchar('village_id', { length: 100 }).references(() => villages.id),
  role: varchar('role', { length: 40 }).references(() => villageRoles.id),
  reportsTo: varchar('reports_to', { length: 100 }).references((): AnyPgColumn => npcs.id, { onDelete: 'set null' }),
  displayName: varchar('display_name', { length: 100 }),
  persona: text('persona').default('').notNull(),
  home: varchar('home', { length: 100 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

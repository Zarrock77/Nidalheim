import { pgTable, uuid, varchar, timestamp, primaryKey } from 'drizzle-orm/pg-core';
import { users } from './users';
import { npcs } from './npcs';

// Glossaire en jeu : un PNJ est « découvert » par un joueur à son premier tour de conversation.
// La clé est l'identifiant RÉSOLU du PNJ (npcStore.getNpc retombe sur 'default' pour un id inconnu).
export const npcDiscoveries = pgTable(
  'npc_discoveries',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    npcId: varchar('npc_id', { length: 100 }).notNull().references(() => npcs.id, { onDelete: 'cascade' }),
    firstMetAt: timestamp('first_met_at').defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.npcId] })],
);

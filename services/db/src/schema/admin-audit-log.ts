import { pgTable, uuid, varchar, jsonb, timestamp, text, index } from 'drizzle-orm/pg-core';

// Journal de toutes les écritures faites depuis le dashboard d'administration.
// Volontairement sans FK sur users : l'audit doit survivre à la suppression
// RGPD de l'acteur comme de la cible.
export const adminAuditLog = pgTable(
  'admin_audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').notNull(),
    actorUsername: varchar('actor_username', { length: 50 }).notNull(),
    action: varchar('action', { length: 60 }).notNull(),
    targetType: varchar('target_type', { length: 30 }).notNull(),
    targetId: varchar('target_id', { length: 100 }),
    targetLabel: varchar('target_label', { length: 255 }),
    metadata: jsonb('metadata').default({}).notNull(),
    ip: varchar('ip', { length: 45 }),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('idx_admin_audit_created').on(t.createdAt),
    index('idx_admin_audit_target').on(t.targetType, t.targetId),
    index('idx_admin_audit_actor').on(t.actorId, t.createdAt),
  ],
);

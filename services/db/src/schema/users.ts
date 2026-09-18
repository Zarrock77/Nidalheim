import { pgTable, uuid, varchar, text, timestamp, index } from 'drizzle-orm/pg-core';

// status : 'active' | 'suspended' | 'banned'
// - suspended : sanction temporaire, levée par suspendedUntil ou par un unban explicite
// - banned    : sanction définitive, levée uniquement par un unban explicite
// deletedAt marque une suppression RGPD : la ligne survit (les FK en cascade
// emporteraient quêtes et historique), mais username/email/passwordHash sont
// anonymisés par la route d'administration.
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    username: varchar('username', { length: 50 }).unique().notNull(),
    email: varchar('email', { length: 255 }).unique().notNull(),
    passwordHash: text('password_hash').notNull(),
    role: varchar('role', { length: 20 }).default('player').notNull(),
    status: varchar('status', { length: 20 }).default('active').notNull(),
    statusReason: text('status_reason'),
    statusChangedAt: timestamp('status_changed_at', { withTimezone: true }),
    statusChangedBy: uuid('status_changed_by'),
    suspendedUntil: timestamp('suspended_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_users_status').on(t.status),
    index('idx_users_created_at').on(t.createdAt),
  ],
);

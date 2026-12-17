import { index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './users';
import { npcs } from './npcs';
import { villages, villageRoles } from './villages';

export const villageState = pgTable(
  'village_state',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    villageId: varchar('village_id', { length: 100 }).notNull().references(() => villages.id),
    day: integer('day').default(1).notNull(),
    gate: varchar('gate', { length: 10 }),
    revision: integer('revision').default(1).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.villageId] })],
);

export const villageMembers = pgTable(
  'village_members',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    npcId: varchar('npc_id', { length: 100 }).notNull().references(() => npcs.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 40 }).notNull().references(() => villageRoles.id),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.npcId] })],
);

export const villageAssignments = pgTable(
  'village_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    villageId: varchar('village_id', { length: 100 }).notNull().references(() => villages.id),
    npcId: varchar('npc_id', { length: 100 }).notNull().references(() => npcs.id, { onDelete: 'cascade' }),
    place: varchar('place', { length: 100 }).notNull(),
    fromHour: integer('from_hour').notNull(),
    toHour: integer('to_hour').notNull(),
    label: text('label').default('').notNull(),
    issuedBy: varchar('issued_by', { length: 100 }).references(() => npcs.id, { onDelete: 'set null' }),
    source: varchar('source', { length: 10 }).default('seed').notNull(),
    status: varchar('status', { length: 20 }).default('active').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [index('idx_village_assignments_user_village_status').on(t.userId, t.villageId, t.status)],
);

export const villageInstructions = pgTable(
  'village_instructions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    villageId: varchar('village_id', { length: 100 }).notNull().references(() => villages.id),
    issuedBy: varchar('issued_by', { length: 100 }).notNull().references(() => npcs.id, { onDelete: 'cascade' }),
    targetNpc: varchar('target_npc', { length: 100 }).references(() => npcs.id, { onDelete: 'cascade' }),
    targetRole: varchar('target_role', { length: 40 }).references(() => villageRoles.id),
    text: text('text').notNull(),
    source: varchar('source', { length: 10 }).default('seed').notNull(),
    status: varchar('status', { length: 20 }).default('active').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [index('idx_village_instructions_user_village_status').on(t.userId, t.villageId, t.status)],
);

export const villageMessages = pgTable(
  'village_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    villageId: varchar('village_id', { length: 100 }).notNull().references(() => villages.id),
    fromNpc: varchar('from_npc', { length: 100 }).notNull().references(() => npcs.id, { onDelete: 'cascade' }),
    toNpc: varchar('to_npc', { length: 100 }).notNull().references(() => npcs.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    day: integer('day').default(1).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    handledAt: timestamp('handled_at'),
  },
  (t) => [index('idx_village_messages_user_village_created').on(t.userId, t.villageId, t.createdAt)],
);

export const villageFacts = pgTable(
  'village_facts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    villageId: varchar('village_id', { length: 100 }).notNull().references(() => villages.id),
    npcId: varchar('npc_id', { length: 100 }).notNull().references(() => npcs.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 40 }).notNull(),
    payload: jsonb('payload').default({}).notNull(),
    day: integer('day').default(1).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_village_facts_user_village_day').on(t.userId, t.villageId, t.day)],
);

export const villageJournal = pgTable(
  'village_journal',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    villageId: varchar('village_id', { length: 100 }).notNull().references(() => villages.id),
    npcId: varchar('npc_id', { length: 100 }).notNull().references(() => npcs.id, { onDelete: 'cascade' }),
    day: integer('day').default(1).notNull(),
    text: text('text').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_village_journal_user_npc_created').on(t.userId, t.npcId, t.createdAt)],
);

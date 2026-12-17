import { boolean, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';

export const villages = pgTable('villages', {
  id: varchar('id', { length: 100 }).primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  lore: text('lore').default('').notNull(),
  customs: text('customs').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const villageRoles = pgTable('village_roles', {
  id: varchar('id', { length: 40 }).primaryKey(),
  villageId: varchar('village_id', { length: 100 }).notNull().references(() => villages.id),
  label: varchar('label', { length: 100 }).notNull(),
  description: text('description').default('').notNull(),
  givesMissions: boolean('gives_missions').default(false).notNull(),
  reportsDaily: boolean('reports_daily').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

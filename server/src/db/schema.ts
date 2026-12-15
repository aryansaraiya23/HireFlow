import { pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Minimal system metadata table used to verify Drizzle schema generation
 * and database migrations before domain tables are introduced in later milestones.
 */
export const systemMetadata = pgTable('system_metadata', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type SystemMetadataRow = typeof systemMetadata.$inferSelect;
export type NewSystemMetadataRow = typeof systemMetadata.$inferInsert;

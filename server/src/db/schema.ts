import { pgEnum, pgTable, serial, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Minimal system metadata table used to verify Drizzle schema generation
 * and database migrations.
 */
export const systemMetadata = pgTable('system_metadata', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const userRoleEnum = pgEnum('user_role', ['candidate', 'recruiter']);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  fullName: text('full_name').notNull(),
  role: userRoleEnum('role').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type SystemMetadataRow = typeof systemMetadata.$inferSelect;
export type NewSystemMetadataRow = typeof systemMetadata.$inferInsert;

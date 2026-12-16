import { sql } from 'drizzle-orm';
import {
  index,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export interface EducationEntry {
  institution: string;
  degree: string;
  fieldOfStudy?: string;
  startYear: string;
  endYear?: string;
}

export interface ExperienceEntry {
  company: string;
  title: string;
  startDate: string;
  endDate?: string;
  description?: string;
}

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

export const candidateProfiles = pgTable('candidate_profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  phone: text('phone'),
  location: text('location').notNull(),
  summary: text('summary').notNull(),
  skills: text('skills')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  education: jsonb('education')
    .$type<EducationEntry[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  experience: jsonb('experience')
    .$type<ExperienceEntry[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  resumeUrl: text('resume_url'),
  portfolioUrl: text('portfolio_url'),
  linkedinUrl: text('linkedin_url'),
  githubUrl: text('github_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const recruiterProfiles = pgTable('recruiter_profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  phone: text('phone'),
  designation: text('designation').notNull(),
  linkedinUrl: text('linkedin_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const companyMemberRoleEnum = pgEnum('company_member_role', ['admin', 'member']);
export const companyMemberStatusEnum = pgEnum('company_member_status', [
  'pending',
  'active',
  'rejected',
]);

export const companies = pgTable('companies', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  normalizedName: text('normalized_name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  logoUrl: text('logo_url'),
  industry: text('industry').notNull(),
  description: text('description').notNull(),
  websiteUrl: text('website_url'),
  linkedinUrl: text('linkedin_url'),
  headquarters: text('headquarters'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const companyMembers = pgTable(
  'company_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: companyMemberRoleEnum('role').notNull(),
    status: companyMemberStatusEnum('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('company_members_company_user_uidx').on(table.companyId, table.userId),
    uniqueIndex('company_members_one_active_or_pending_per_user_idx')
      .on(table.userId)
      .where(sql`${table.status} IN ('active', 'pending')`),
    index('company_members_user_id_idx').on(table.userId),
    index('company_members_company_status_idx').on(table.companyId, table.status),
  ],
);

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type CompanyMemberRole = (typeof companyMemberRoleEnum.enumValues)[number];
export type CompanyMemberStatus = (typeof companyMemberStatusEnum.enumValues)[number];
export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type CandidateProfileRow = typeof candidateProfiles.$inferSelect;
export type NewCandidateProfileRow = typeof candidateProfiles.$inferInsert;
export type RecruiterProfileRow = typeof recruiterProfiles.$inferSelect;
export type NewRecruiterProfileRow = typeof recruiterProfiles.$inferInsert;
export type CompanyRow = typeof companies.$inferSelect;
export type NewCompanyRow = typeof companies.$inferInsert;
export type CompanyMemberRow = typeof companyMembers.$inferSelect;
export type NewCompanyMemberRow = typeof companyMembers.$inferInsert;
export type SystemMetadataRow = typeof systemMetadata.$inferSelect;
export type NewSystemMetadataRow = typeof systemMetadata.$inferInsert;

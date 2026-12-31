import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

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
  tokenVersion: integer('token_version').notNull().default(1),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const embeddingStatusEnum = pgEnum('embedding_status', ['pending', 'ready', 'failed']);
export const candidateAvailabilityEnum = pgEnum('candidate_availability', [
  'actively_looking',
  'open_to_opportunities',
  'not_looking',
]);
export const invitationStatusEnum = pgEnum('invitation_status', [
  'pending',
  'accepted',
  'declined',
  'expired',
]);

export const candidateResumes = pgTable(
  'candidate_resumes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    candidateUserId: uuid('candidate_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    originalFilename: text('original_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    contentHash: text('content_hash').notNull(),
    fileData: bytea('file_data').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'candidate_resumes_filename_len_chk',
      sql`char_length(${table.originalFilename}) BETWEEN 1 AND 255`,
    ),
    check('candidate_resumes_mime_type_chk', sql`${table.mimeType} = 'application/pdf'`),
    check('candidate_resumes_size_chk', sql`${table.sizeBytes} > 0 AND ${table.sizeBytes} <= 2097152`),
    check('candidate_resumes_content_hash_chk', sql`${table.contentHash} ~ '^[0-9a-f]{64}$'`),
    unique('candidate_resumes_candidate_id_uidx').on(table.candidateUserId, table.id),
    index('candidate_resumes_candidate_created_idx').on(table.candidateUserId, table.createdAt),
  ],
);

export const candidateProfiles = pgTable(
  'candidate_profiles',
  {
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
    currentResumeVersionId: uuid('current_resume_version_id'),
    portfolioUrl: text('portfolio_url'),
    linkedinUrl: text('linkedin_url'),
    githubUrl: text('github_url'),
    availability: candidateAvailabilityEnum('availability')
      .notNull()
      .default('not_looking'),
    isDiscoverable: boolean('is_discoverable').notNull().default(false),
    allowInvitations: boolean('allow_invitations').notNull().default(false),
    availabilityUpdatedAt: timestamp('availability_updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    embedding: vector('embedding', { dimensions: 768 }),
    embeddingHash: text('embedding_hash'),
    embeddingModel: text('embedding_model'),
    embeddingStatus: embeddingStatusEnum('embedding_status').notNull().default('pending'),
    embeddingUpdatedAt: timestamp('embedding_updated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId, table.currentResumeVersionId],
      foreignColumns: [candidateResumes.candidateUserId, candidateResumes.id],
      name: 'candidate_profiles_current_resume_fk',
    }).onDelete('no action'),
    index('candidate_profiles_availability_discoverable_idx').on(
      table.availability,
      table.isDiscoverable,
    ),
    index('candidate_profiles_embedding_hnsw_idx')
      .using('hnsw', table.embedding.op('vector_cosine_ops'))
      .where(sql`${table.embedding} IS NOT NULL`),
  ],
);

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
  isVerified: boolean('is_verified').notNull().default(false),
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

export const jobStatusEnum = pgEnum('job_status', ['draft', 'open', 'closed']);
export const employmentTypeEnum = pgEnum('employment_type', [
  'full_time',
  'part_time',
  'internship',
  'contract',
]);
export const workModeEnum = pgEnum('work_mode', ['onsite', 'remote', 'hybrid']);
export const applicationStatusEnum = pgEnum('application_status', [
  'applied',
  'shortlisted',
  'interviewing',
  'offered',
  'rejected',
  'withdrawn',
]);
export const conversationTypeEnum = pgEnum('conversation_type', [
  'candidate_recruiter',
  'recruiter_internal',
]);
export const notificationTypeEnum = pgEnum('notification_type', [
  'new_message',
  'application_update',
  'job_invitation',
  'system',
]);

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    location: text('location').notNull(),
    workMode: workModeEnum('work_mode').notNull().default('onsite'),
    employmentType: employmentTypeEnum('employment_type').notNull().default('full_time'),
    experienceMinYears: integer('experience_min_years').notNull().default(0),
    experienceMaxYears: integer('experience_max_years'),
    salaryMin: integer('salary_min'),
    salaryMax: integer('salary_max'),
    salaryCurrency: text('salary_currency').notNull().default('INR'),
    skillsRequired: text('skills_required')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    totalVacancies: integer('total_vacancies').notNull().default(1),
    status: jobStatusEnum('status').notNull().default('draft'),
    embedding: vector('embedding', { dimensions: 768 }),
    embeddingHash: text('embedding_hash'),
    embeddingModel: text('embedding_model'),
    embeddingStatus: embeddingStatusEnum('embedding_status').notNull().default('pending'),
    embeddingUpdatedAt: timestamp('embedding_updated_at', { withTimezone: true }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('jobs_exp_min_non_negative', sql`${table.experienceMinYears} >= 0`),
    check(
      'jobs_exp_max_gte_min',
      sql`${table.experienceMaxYears} IS NULL OR ${table.experienceMaxYears} >= ${table.experienceMinYears}`,
    ),
    check('jobs_salary_min_non_negative', sql`${table.salaryMin} IS NULL OR ${table.salaryMin} >= 0`),
    check('jobs_salary_max_non_negative', sql`${table.salaryMax} IS NULL OR ${table.salaryMax} >= 0`),
    check(
      'jobs_salary_max_gte_min',
      sql`${table.salaryMin} IS NULL OR ${table.salaryMax} IS NULL OR ${table.salaryMax} >= ${table.salaryMin}`,
    ),
    check('jobs_total_vacancies_min_one', sql`${table.totalVacancies} >= 1`),
    uniqueIndex('jobs_id_company_uidx').on(table.id, table.companyId),
    index('jobs_company_status_idx').on(table.companyId, table.status),
    index('jobs_status_created_idx').on(table.status, table.createdAt),
    index('jobs_work_mode_type_idx').on(table.workMode, table.employmentType),
    index('jobs_open_embedding_hnsw_idx')
      .using('hnsw', table.embedding.op('vector_cosine_ops'))
      .where(sql`${table.status} = 'open' AND ${table.embedding} IS NOT NULL`),
  ],
);

export const applications = pgTable(
  'applications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'restrict' }),
    candidateUserId: uuid('candidate_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    coverNote: text('cover_note'),
    resumeUrlSnapshot: text('resume_url_snapshot'),
    resumeVersionId: uuid('resume_version_id'),
    status: applicationStatusEnum('status').notNull().default('applied'),
    version: integer('version').notNull().default(1),
    appliedAt: timestamp('applied_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.candidateUserId, table.resumeVersionId],
      foreignColumns: [candidateResumes.candidateUserId, candidateResumes.id],
      name: 'applications_candidate_resume_fk',
    }).onDelete('no action'),
    uniqueIndex('applications_job_candidate_uidx').on(table.jobId, table.candidateUserId),
    index('applications_job_status_idx').on(table.jobId, table.status),
    index('applications_candidate_applied_idx').on(table.candidateUserId, table.appliedAt),
    index('applications_resume_version_idx').on(table.resumeVersionId),
  ],
);

export const applicationStatusHistory = pgTable(
  'application_status_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    previousStatus: applicationStatusEnum('previous_status'),
    newStatus: applicationStatusEnum('new_status').notNull(),
    changedByUserId: uuid('changed_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('application_status_history_app_created_idx').on(table.applicationId, table.createdAt),
  ],
);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    type: conversationTypeEnum('type').notNull(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    participantPairKey: text('participant_pair_key').notNull(),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('conversations_type_company_pair_uidx').on(
      table.type,
      table.companyId,
      table.participantPairKey,
    ),
    index('conversations_company_id_idx').on(table.companyId),
    index('conversations_last_message_idx').on(table.lastMessageAt),
  ],
);

export const conversationApplications = pgTable(
  'conversation_applications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    linkedAt: timestamp('linked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('conversation_applications_conv_app_uidx').on(
      table.conversationId,
      table.applicationId,
    ),
    index('conversation_applications_conv_idx').on(table.conversationId),
    index('conversation_applications_app_idx').on(table.applicationId),
  ],
);

export const conversationParticipants = pgTable(
  'conversation_participants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('conversation_participants_conv_user_uidx').on(table.conversationId, table.userId),
    index('conversation_participants_user_id_idx').on(table.userId),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('messages_conversation_created_idx').on(table.conversationId, table.createdAt),
    index('messages_sender_id_idx').on(table.senderId),
  ],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: notificationTypeEnum('type').notNull().default('new_message'),
    title: text('title').notNull(),
    body: text('body').notNull(),
    linkPath: text('link_path'),
    referenceId: uuid('reference_id'),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('notifications_user_read_created_idx').on(table.userId, table.isRead, table.createdAt),
  ],
);

export const jobInvitations = pgTable(
  'job_invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    candidateUserId: uuid('candidate_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    invitedByUserId: uuid('invited_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    message: text('message'),
    status: invitationStatusEnum('status').notNull().default('pending'),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .default(sql`now() + interval '30 days'`)
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.jobId, table.companyId],
      foreignColumns: [jobs.id, jobs.companyId],
      name: 'job_invitations_job_company_fk',
    }).onDelete('cascade'),
    uniqueIndex('job_invitations_pending_uidx')
      .on(table.jobId, table.candidateUserId)
      .where(sql`${table.status} = 'pending'`),
    index('job_invitations_candidate_status_created_idx').on(
      table.candidateUserId,
      table.status,
      table.createdAt,
    ),
    index('job_invitations_company_job_status_idx').on(table.companyId, table.jobId, table.status),
  ],
);

export type EmbeddingStatus = (typeof embeddingStatusEnum.enumValues)[number];
export type CandidateAvailability = (typeof candidateAvailabilityEnum.enumValues)[number];
export type InvitationStatus = (typeof invitationStatusEnum.enumValues)[number];

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type CompanyMemberRole = (typeof companyMemberRoleEnum.enumValues)[number];
export type CompanyMemberStatus = (typeof companyMemberStatusEnum.enumValues)[number];
export type JobStatus = (typeof jobStatusEnum.enumValues)[number];
export type EmploymentType = (typeof employmentTypeEnum.enumValues)[number];
export type WorkMode = (typeof workModeEnum.enumValues)[number];
export type ApplicationStatus = (typeof applicationStatusEnum.enumValues)[number];
export type ConversationType = (typeof conversationTypeEnum.enumValues)[number];
export type NotificationType = (typeof notificationTypeEnum.enumValues)[number];
export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type CandidateResumeRow = typeof candidateResumes.$inferSelect;
export type NewCandidateResumeRow = typeof candidateResumes.$inferInsert;
export type CandidateProfileRow = typeof candidateProfiles.$inferSelect;
export type NewCandidateProfileRow = typeof candidateProfiles.$inferInsert;
export type RecruiterProfileRow = typeof recruiterProfiles.$inferSelect;
export type NewRecruiterProfileRow = typeof recruiterProfiles.$inferInsert;
export type CompanyRow = typeof companies.$inferSelect;
export type NewCompanyRow = typeof companies.$inferInsert;
export type CompanyMemberRow = typeof companyMembers.$inferSelect;
export type NewCompanyMemberRow = typeof companyMembers.$inferInsert;
export type JobRow = typeof jobs.$inferSelect;
export type NewJobRow = typeof jobs.$inferInsert;
export type ApplicationRow = typeof applications.$inferSelect;
export type NewApplicationRow = typeof applications.$inferInsert;
export type ApplicationStatusHistoryRow = typeof applicationStatusHistory.$inferSelect;
export type NewApplicationStatusHistoryRow = typeof applicationStatusHistory.$inferInsert;
export type ConversationRow = typeof conversations.$inferSelect;
export type NewConversationRow = typeof conversations.$inferInsert;
export type ConversationApplicationRow = typeof conversationApplications.$inferSelect;
export type NewConversationApplicationRow = typeof conversationApplications.$inferInsert;
export type ConversationParticipantRow = typeof conversationParticipants.$inferSelect;
export type NewConversationParticipantRow = typeof conversationParticipants.$inferInsert;
export type MessageRow = typeof messages.$inferSelect;
export type NewMessageRow = typeof messages.$inferInsert;
export type NotificationRow = typeof notifications.$inferSelect;
export type NewNotificationRow = typeof notifications.$inferInsert;
export type JobInvitationRow = typeof jobInvitations.$inferSelect;
export type NewJobInvitationRow = typeof jobInvitations.$inferInsert;
export type SystemMetadataRow = typeof systemMetadata.$inferSelect;
export type NewSystemMetadataRow = typeof systemMetadata.$inferInsert;

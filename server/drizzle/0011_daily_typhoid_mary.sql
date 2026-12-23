CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TYPE "public"."candidate_availability" AS ENUM('actively_looking', 'open_to_opportunities', 'not_looking');--> statement-breakpoint
CREATE TYPE "public"."embedding_status" AS ENUM('pending', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."invitation_status" AS ENUM('pending', 'accepted', 'declined', 'expired');--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'job_invitation' BEFORE 'system';--> statement-breakpoint
CREATE TABLE "job_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"candidate_user_id" uuid NOT NULL,
	"invited_by_user_id" uuid,
	"message" text,
	"status" "invitation_status" DEFAULT 'pending' NOT NULL,
	"responded_at" timestamp with time zone,
	"expires_at" timestamp with time zone DEFAULT now() + interval '30 days' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "availability" "candidate_availability" DEFAULT 'not_looking' NOT NULL;--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "is_discoverable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "allow_invitations" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "availability_updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "embedding" vector(768);--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "embedding_hash" text;--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "embedding_status" "embedding_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "embedding_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "embedding" vector(768);--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "embedding_hash" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "embedding_status" "embedding_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "embedding_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_invitations" ADD CONSTRAINT "job_invitations_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_invitations" ADD CONSTRAINT "job_invitations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_invitations" ADD CONSTRAINT "job_invitations_candidate_user_id_users_id_fk" FOREIGN KEY ("candidate_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_invitations" ADD CONSTRAINT "job_invitations_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_id_company_uidx" ON "jobs" USING btree ("id","company_id");--> statement-breakpoint
ALTER TABLE "job_invitations" ADD CONSTRAINT "job_invitations_job_company_fk" FOREIGN KEY ("job_id","company_id") REFERENCES "public"."jobs"("id","company_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_invitations_pending_uidx" ON "job_invitations" USING btree ("job_id","candidate_user_id") WHERE "job_invitations"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "job_invitations_candidate_status_created_idx" ON "job_invitations" USING btree ("candidate_user_id","status","created_at");--> statement-breakpoint
CREATE INDEX "job_invitations_company_job_status_idx" ON "job_invitations" USING btree ("company_id","job_id","status");--> statement-breakpoint
CREATE INDEX "candidate_profiles_availability_discoverable_idx" ON "candidate_profiles" USING btree ("availability","is_discoverable");--> statement-breakpoint
CREATE INDEX "candidate_profiles_embedding_hnsw_idx" ON "candidate_profiles" USING hnsw ("embedding" vector_cosine_ops) WHERE "candidate_profiles"."embedding" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "jobs_open_embedding_hnsw_idx" ON "jobs" USING hnsw ("embedding" vector_cosine_ops) WHERE "jobs"."status" = 'open' AND "jobs"."embedding" IS NOT NULL;
CREATE TABLE "candidate_resumes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_user_id" uuid NOT NULL,
	"original_filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"content_hash" text NOT NULL,
	"file_data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_resumes_candidate_id_uidx" UNIQUE("candidate_user_id","id"),
	CONSTRAINT "candidate_resumes_filename_len_chk" CHECK (char_length("candidate_resumes"."original_filename") BETWEEN 1 AND 255),
	CONSTRAINT "candidate_resumes_mime_type_chk" CHECK ("candidate_resumes"."mime_type" = 'application/pdf'),
	CONSTRAINT "candidate_resumes_size_chk" CHECK ("candidate_resumes"."size_bytes" > 0 AND "candidate_resumes"."size_bytes" <= 2097152),
	CONSTRAINT "candidate_resumes_content_hash_chk" CHECK ("candidate_resumes"."content_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "resume_version_id" uuid;--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD COLUMN "current_resume_version_id" uuid;--> statement-breakpoint
ALTER TABLE "candidate_resumes" ADD CONSTRAINT "candidate_resumes_candidate_user_id_users_id_fk" FOREIGN KEY ("candidate_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "candidate_resumes_candidate_created_idx" ON "candidate_resumes" USING btree ("candidate_user_id","created_at");--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_candidate_resume_fk" FOREIGN KEY ("candidate_user_id","resume_version_id") REFERENCES "public"."candidate_resumes"("candidate_user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidate_profiles" ADD CONSTRAINT "candidate_profiles_current_resume_fk" FOREIGN KEY ("user_id","current_resume_version_id") REFERENCES "public"."candidate_resumes"("candidate_user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "applications_resume_version_idx" ON "applications" USING btree ("resume_version_id");
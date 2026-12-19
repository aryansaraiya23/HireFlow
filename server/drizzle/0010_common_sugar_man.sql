ALTER TYPE "public"."application_status" ADD VALUE 'shortlisted';--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'interviewing';--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'offered';--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'rejected';--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'withdrawn';--> statement-breakpoint
CREATE TABLE "application_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"previous_status" "application_status",
	"new_status" "application_status" NOT NULL,
	"changed_by_user_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "application_status_history" ADD CONSTRAINT "application_status_history_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_status_history" ADD CONSTRAINT "application_status_history_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_status_history_app_created_idx" ON "application_status_history" USING btree ("application_id","created_at");--> statement-breakpoint
INSERT INTO "application_status_history" ("application_id", "previous_status", "new_status", "changed_by_user_id", "created_at")
SELECT a."id", NULL, 'applied'::"public"."application_status", a."candidate_user_id", a."applied_at"
FROM "applications" a
WHERE NOT EXISTS (
  SELECT 1 FROM "application_status_history" h WHERE h."application_id" = a."id"
);
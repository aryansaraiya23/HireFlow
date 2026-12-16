CREATE TYPE "public"."company_member_role" AS ENUM('admin', 'member');--> statement-breakpoint
CREATE TYPE "public"."company_member_status" AS ENUM('pending', 'active', 'rejected');--> statement-breakpoint
CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"slug" text NOT NULL,
	"logo_url" text,
	"industry" text NOT NULL,
	"description" text NOT NULL,
	"website_url" text,
	"linkedin_url" text,
	"headquarters" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_normalized_name_unique" UNIQUE("normalized_name"),
	CONSTRAINT "companies_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "company_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "company_member_role" NOT NULL,
	"status" "company_member_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_members_company_user_uidx" ON "company_members" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "company_members_one_active_or_pending_per_user_idx" ON "company_members" USING btree ("user_id") WHERE "company_members"."status" IN ('active', 'pending');--> statement-breakpoint
CREATE INDEX "company_members_user_id_idx" ON "company_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "company_members_company_status_idx" ON "company_members" USING btree ("company_id","status");--> statement-breakpoint
INSERT INTO "companies" ("name", "normalized_name", "slug", "industry", "description", "website_url")
SELECT DISTINCT ON (lower(trim(rp."company_name")))
  trim(rp."company_name"),
  lower(trim(rp."company_name")),
  trim(both '-' from regexp_replace(lower(trim(rp."company_name")), '[^a-z0-9]+', '-', 'g')),
  rp."industry",
  rp."company_description",
  rp."website_url"
FROM "recruiter_profiles" rp
WHERE trim(rp."company_name") <> ''
ORDER BY lower(trim(rp."company_name")), rp."created_at" ASC, rp."id" ASC
ON CONFLICT ("normalized_name") DO NOTHING;--> statement-breakpoint
INSERT INTO "company_members" ("company_id", "user_id", "role", "status")
SELECT
  c."id",
  rp."user_id",
  CASE
    WHEN row_number() OVER (PARTITION BY c."id" ORDER BY rp."created_at" ASC, rp."id" ASC) = 1
      THEN 'admin'::"public"."company_member_role"
    ELSE 'member'::"public"."company_member_role"
  END,
  'active'::"public"."company_member_status"
FROM "recruiter_profiles" rp
JOIN "companies" c ON c."normalized_name" = lower(trim(rp."company_name"))
ON CONFLICT ("company_id", "user_id") DO NOTHING;
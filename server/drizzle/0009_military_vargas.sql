CREATE TABLE "conversation_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_applications" ADD CONSTRAINT "conversation_applications_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_applications" ADD CONSTRAINT "conversation_applications_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_applications_conv_app_uidx" ON "conversation_applications" USING btree ("conversation_id","application_id");--> statement-breakpoint
CREATE INDEX "conversation_applications_conv_idx" ON "conversation_applications" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "conversation_applications_app_idx" ON "conversation_applications" USING btree ("application_id");--> statement-breakpoint
INSERT INTO "conversation_applications" ("conversation_id", "application_id", "linked_at")
SELECT "id", "application_id", "created_at"
FROM "conversations"
WHERE "application_id" IS NOT NULL
ON CONFLICT ("conversation_id", "application_id") DO NOTHING;--> statement-breakpoint
WITH ranked AS (
  SELECT
    "id",
    "type",
    "participant_pair_key",
    FIRST_VALUE("id") OVER (
      PARTITION BY "type", "participant_pair_key"
      ORDER BY "created_at" ASC, "id" ASC
    ) AS "canonical_id",
    MAX("last_message_at") OVER (
      PARTITION BY "type", "participant_pair_key"
    ) AS "max_last_message_at"
  FROM "conversations"
),
dups AS (
  SELECT "id" AS "dup_id", "canonical_id", "max_last_message_at"
  FROM ranked
  WHERE "id" <> "canonical_id"
),
moved_messages AS (
  UPDATE "messages" m
  SET "conversation_id" = d."canonical_id"
  FROM dups d
  WHERE m."conversation_id" = d."dup_id"
),
copied_apps AS (
  INSERT INTO "conversation_applications" ("conversation_id", "application_id", "linked_at")
  SELECT d."canonical_id", ca."application_id", ca."linked_at"
  FROM "conversation_applications" ca
  JOIN dups d ON ca."conversation_id" = d."dup_id"
  ON CONFLICT ("conversation_id", "application_id") DO NOTHING
),
updated_reads AS (
  UPDATE "conversation_participants" cp
  SET "last_read_at" = GREATEST(cp."last_read_at", dup_cp."last_read_at")
  FROM dups d
  JOIN "conversation_participants" dup_cp
    ON dup_cp."conversation_id" = d."dup_id"
  WHERE cp."conversation_id" = d."canonical_id"
    AND cp."user_id" = dup_cp."user_id"
    AND dup_cp."last_read_at" IS NOT NULL
),
updated_notifs AS (
  UPDATE "notifications" n
  SET
    "reference_id" = d."canonical_id",
    "link_path" = CASE
      WHEN n."link_path" = '/messages?conversationId=' || d."dup_id"::text
      THEN '/messages?conversationId=' || d."canonical_id"::text
      ELSE n."link_path"
    END
  FROM dups d
  WHERE n."reference_id" = d."dup_id"
),
updated_canonical_ts AS (
  UPDATE "conversations" c
  SET "last_message_at" = GREATEST(c."last_message_at", d."max_last_message_at")
  FROM (SELECT DISTINCT "canonical_id", "max_last_message_at" FROM dups) d
  WHERE c."id" = d."canonical_id"
)
DELETE FROM "conversations" c
USING dups d
WHERE c."id" = d."dup_id";--> statement-breakpoint
ALTER TABLE "conversations" DROP CONSTRAINT "conversations_application_id_applications_id_fk";--> statement-breakpoint
DROP INDEX "conversations_general_pair_uidx";--> statement-breakpoint
DROP INDEX "conversations_application_pair_uidx";--> statement-breakpoint
ALTER TABLE "conversations" DROP COLUMN "application_id";--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_type_pair_uidx" ON "conversations" USING btree ("type","participant_pair_key");

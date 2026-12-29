CREATE OR REPLACE FUNCTION "public"."prevent_candidate_resume_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'candidate_resumes rows are immutable and cannot be updated; insert a new version instead.'
    USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "candidate_resumes_immutable_trg"
BEFORE UPDATE ON "public"."candidate_resumes"
FOR EACH ROW
EXECUTE FUNCTION "public"."prevent_candidate_resume_update"();

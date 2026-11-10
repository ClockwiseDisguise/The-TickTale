ALTER TABLE "invitation_codes" ADD COLUMN IF NOT EXISTS "used_at" bigint;
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD COLUMN IF NOT EXISTS "used_by" text;
--> statement-breakpoint
ALTER TABLE "invitation_codes" DROP CONSTRAINT "invitation_codes_limits";
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD CONSTRAINT "invitation_codes_limits" CHECK (
  (kind = 'usage' AND max_uses IS NOT NULL AND max_uses BETWEEN 1 AND 10000
    AND (expires_at IS NULL OR expires_at BETWEEN created_at + 1 AND 9007199254740991))
  OR (kind = 'time' AND max_uses IS NULL AND expires_at IS NOT NULL AND expires_at BETWEEN 0 AND 9007199254740991)
  OR (kind = 'permanent' AND max_uses IS NULL AND expires_at IS NULL)
);
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD CONSTRAINT "invitation_codes_usage_audit" CHECK (
  (used_at IS NULL AND used_by IS NULL)
  OR (used_at IS NOT NULL AND used_by IS NOT NULL AND length(used_by) > 0 AND used_count > 0
    AND used_at BETWEEN created_at AND 9007199254740991 AND (expires_at IS NULL OR used_at < expires_at))
);

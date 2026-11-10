ALTER TABLE "invitation_codes" ALTER COLUMN "code" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD COLUMN "used_at" bigint;
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD COLUMN "used_by" text;
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD COLUMN "registration_token_hash" varchar(64);
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD COLUMN "registration_invitation_id" text;
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD CONSTRAINT "invitation_codes_registration_token_hash_unique" UNIQUE ("registration_token_hash");
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD CONSTRAINT "invitation_codes_registration_invitation_id_unique" UNIQUE ("registration_invitation_id");
--> statement-breakpoint
ALTER TABLE "invitation_codes" DROP CONSTRAINT "invitation_codes_limits";
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD CONSTRAINT "invitation_codes_limits" CHECK (
  (kind = 'usage' AND max_uses IS NOT NULL AND max_uses BETWEEN 1 AND 10000 AND (expires_at IS NULL OR registration_token_hash IS NOT NULL))
  OR (kind = 'time' AND max_uses IS NULL AND expires_at IS NOT NULL AND expires_at BETWEEN 0 AND 9007199254740991)
  OR (kind = 'permanent' AND max_uses IS NULL AND expires_at IS NULL)
);
--> statement-breakpoint
ALTER TABLE "invitation_codes" ADD CONSTRAINT "invitation_codes_registration_metadata" CHECK (
  (code IS NOT NULL AND registration_token_hash IS NULL AND registration_invitation_id IS NULL AND used_at IS NULL AND used_by IS NULL)
  OR (code IS NULL AND registration_token_hash IS NOT NULL AND registration_token_hash ~ '^[0-9a-f]{64}$'
    AND registration_invitation_id IS NOT NULL AND length(registration_invitation_id) > 0
    AND kind = 'usage' AND max_uses = 1 AND expires_at IS NOT NULL AND expires_at > created_at AND expires_at <= 9007199254740991
    AND ((used_at IS NULL AND used_by IS NULL AND used_count = 0)
      OR (used_at IS NOT NULL AND used_by IS NOT NULL AND length(used_by) > 0 AND used_at >= created_at AND used_at < expires_at AND used_count = 1 AND revoked_at IS NULL)))
);
--> statement-breakpoint
DO $$
DECLARE source record; candidate text; suffix integer;
BEGIN
  FOR source IN SELECT * FROM registration_invitations ORDER BY id LOOP
    candidate := source.id;
    suffix := 0;
    WHILE EXISTS (SELECT 1 FROM invitation_codes WHERE id = candidate) LOOP
      suffix := suffix + 1;
      candidate := 'registration:' || source.id || ':' || suffix;
    END LOOP;
    INSERT INTO invitation_codes (id, code, kind, max_uses, used_count, expires_at, created_by, created_at, revoked_at, used_at, used_by, registration_token_hash, registration_invitation_id)
      VALUES (candidate, NULL, 'usage', 1, CASE WHEN source.used_at IS NULL THEN 0 ELSE 1 END,
        source.expires_at, source.created_by, source.created_at, source.revoked_at, source.used_at, source.used_by, source.token_hash, source.id);
  END LOOP;
END $$;
--> statement-breakpoint
DROP TABLE "registration_invitations";

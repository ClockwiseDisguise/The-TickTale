ALTER TABLE "game_archive_participants" ADD COLUMN "confirmed_fields" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "game_archive_participants" ADD CONSTRAINT "game_archive_participants_confirmed_fields_valid" CHECK ("game_archive_participants"."confirmed_fields" between 0 and 15);
--> statement-breakpoint
-- Historical legacy rows are terminal snapshots. For other games, only matching statistics fields have known provenance.
WITH verified_fields AS (
	SELECT a."game_id", a."actor_id",
		(CASE WHEN a."role" IS NOT NULL AND (g."source" = 'legacy' OR a."role" = p."role") THEN 1 ELSE 0 END
		+ CASE WHEN a."alignment" IS NOT NULL AND (g."source" = 'legacy' OR a."alignment" = p."alignment") THEN 2 ELSE 0 END
		+ CASE WHEN a."won" IS NOT NULL AND (g."source" = 'legacy' OR a."won" = p."won") THEN 4 ELSE 0 END
		+ CASE WHEN a."alive" IS NOT NULL AND (g."source" = 'legacy' OR a."alive" = p."alive") THEN 8 ELSE 0 END) AS fields
	FROM "game_archive_participants" a
	JOIN "game_records" g ON g."game_id" = a."game_id"
	LEFT JOIN "game_participants" p ON p."game_id" = a."game_id" AND p."seat" = a."seat"
		AND p."account_id" = a."account_id" AND a."kind" = 'player'
	WHERE g."status" = 'finished'
)
UPDATE "game_archive_participants" a
SET "confirmed_fields" = v.fields
FROM verified_fields v
WHERE a."game_id" = v."game_id" AND a."actor_id" = v."actor_id" AND v.fields <> 0;

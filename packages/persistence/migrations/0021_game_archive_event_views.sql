CREATE TABLE "game_archive_event_views" (
	"game_id" text NOT NULL,
	"account_id" text NOT NULL,
	"view_order" bigint NOT NULL,
	"event_id" text NOT NULL,
	"is_public" boolean NOT NULL,
	CONSTRAINT "game_archive_event_views_game_id_account_id_view_order_pk" PRIMARY KEY("game_id","account_id","view_order"),
	CONSTRAINT "game_archive_event_views_seen_unique" UNIQUE("game_id","account_id","event_id"),
	CONSTRAINT "game_archive_event_views_order_safe" CHECK ("game_archive_event_views"."view_order" between 1 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "game_archive_event_views" ADD CONSTRAINT "game_archive_event_views_event_fk" FOREIGN KEY ("game_id","event_id") REFERENCES "public"."game_archive_events"("game_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- Existing projections did not record delivery chronology. Use archived order to seed each separate view.
INSERT INTO "game_archive_event_views" ("game_id", "account_id", "view_order", "event_id", "is_public")
SELECT e."game_id", p."account_id",
	row_number() OVER (PARTITION BY e."game_id", p."account_id" ORDER BY e."event_order"),
	e."id", NOT (e."deliveries" ? p."account_id")
FROM "game_archive_events" e
JOIN (
	SELECT DISTINCT "game_id", "account_id" FROM "game_archive_participants" WHERE "account_id" IS NOT NULL
) p ON p."game_id" = e."game_id"
WHERE e."public_payload" IS NOT NULL OR e."deliveries" ? p."account_id";
--> statement-breakpoint
UPDATE "llm_request_records"
SET "error" = jsonb_build_object('text', "error"::text)
WHERE "error" IS NOT NULL;

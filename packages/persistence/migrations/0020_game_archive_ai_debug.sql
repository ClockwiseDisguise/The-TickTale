CREATE TABLE "game_archive_events" (
	"game_id" text NOT NULL,
	"id" text NOT NULL,
	"event_order" bigint NOT NULL,
	"payload" jsonb NOT NULL,
	"public_payload" jsonb,
	"deliveries" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "game_archive_events_game_id_id_pk" PRIMARY KEY("game_id","id"),
	CONSTRAINT "game_archive_events_game_order_unique" UNIQUE("game_id","event_order"),
	CONSTRAINT "game_archive_events_order_safe" CHECK ("game_archive_events"."event_order" between 1 and 9007199254740991),
	CONSTRAINT "game_archive_events_payload_object" CHECK (jsonb_typeof("game_archive_events"."payload") = 'object'),
	CONSTRAINT "game_archive_events_deliveries_object" CHECK (jsonb_typeof("game_archive_events"."deliveries") = 'object')
);
--> statement-breakpoint
CREATE TABLE "game_archive_participants" (
	"game_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"kind" text NOT NULL,
	"actor_type" text NOT NULL,
	"account_id" text,
	"seat" integer,
	"display_name" text,
	"role" text,
	"alignment" text,
	"won" boolean,
	"alive" boolean,
	CONSTRAINT "game_archive_participants_game_id_actor_id_pk" PRIMARY KEY("game_id","actor_id"),
	CONSTRAINT "game_archive_participants_game_seat_unique" UNIQUE("game_id","seat"),
	CONSTRAINT "game_archive_participants_kind_valid" CHECK ("game_archive_participants"."kind" in ('player', 'storyteller')),
	CONSTRAINT "game_archive_participants_account_valid" CHECK (("game_archive_participants"."actor_type" = 'ai' and "game_archive_participants"."account_id" is null)
    or ("game_archive_participants"."actor_type" = 'human' and "game_archive_participants"."account_id" is not null)),
	CONSTRAINT "game_archive_participants_seat_valid" CHECK ("game_archive_participants"."seat" is null or ("game_archive_participants"."kind" = 'player' and "game_archive_participants"."seat" > 0)),
	CONSTRAINT "game_archive_participants_alignment_valid" CHECK ("game_archive_participants"."alignment" in ('good', 'evil'))
);
--> statement-breakpoint
CREATE TABLE "llm_request_records" (
	"attempt_id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"kind" text NOT NULL,
	"game_id" text NOT NULL,
	"room_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"actor_kind" text NOT NULL,
	"role_id" text,
	"seat" integer,
	"day" integer NOT NULL,
	"task" text NOT NULL,
	"model" text NOT NULL,
	"prompt_digest" text,
	"content_digest" text,
	"started_at" bigint NOT NULL,
	"completed_at" bigint,
	"duration_ms" integer,
	"usage" jsonb,
	"status" text NOT NULL,
	"parse_status" text NOT NULL,
	"execution_status" text NOT NULL,
	"expired" boolean DEFAULT false NOT NULL,
	"request_body" jsonb,
	"response_body" jsonb,
	"response_text" jsonb,
	"parsed_result" jsonb,
	"execution_result" jsonb,
	"error" jsonb
);
--> statement-breakpoint
ALTER TABLE "game_records" ALTER COLUMN "winner" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "game_records" ALTER COLUMN "ended_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "room_id" text;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "source" text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "started_at" bigint;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "status" text DEFAULT 'finished' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "roster" text DEFAULT 'human' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "storyteller_type" text DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "revealed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "incomplete" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "stats_recorded" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "game_archive_events" ADD CONSTRAINT "game_archive_events_game_id_game_records_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game_records"("game_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_archive_participants" ADD CONSTRAINT "game_archive_participants_game_id_game_records_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game_records"("game_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_request_records" ADD CONSTRAINT "llm_request_records_game_id_game_records_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game_records"("game_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_archive_participants_account_game_idx" ON "game_archive_participants" USING btree ("account_id","game_id");--> statement-breakpoint
CREATE INDEX "llm_request_records_started_idx" ON "llm_request_records" USING btree ("started_at" DESC NULLS LAST,"attempt_id" collate "C" desc);--> statement-breakpoint
CREATE INDEX "llm_request_records_game_started_idx" ON "llm_request_records" USING btree ("game_id","started_at" DESC NULLS LAST,"attempt_id" collate "C" desc);--> statement-breakpoint
CREATE INDEX "llm_request_records_unexpired_idx" ON "llm_request_records" USING btree ("started_at") WHERE not "llm_request_records"."expired";--> statement-breakpoint
CREATE INDEX "game_records_archive_order_idx" ON "game_records" USING btree (coalesce("started_at", "ended_at", 0) desc,"game_id" collate "C" desc);--> statement-breakpoint
ALTER TABLE "game_records" ADD CONSTRAINT "game_records_started_at_safe" CHECK ("game_records"."started_at" between 0 and 9007199254740991);--> statement-breakpoint
ALTER TABLE "game_records" ADD CONSTRAINT "game_records_source_valid" CHECK ("game_records"."source" in ('room', 'simulation', 'legacy'));--> statement-breakpoint
ALTER TABLE "game_records" ADD CONSTRAINT "game_records_status_valid" CHECK ("game_records"."status" in ('running', 'finished', 'interrupted'));--> statement-breakpoint
ALTER TABLE "game_records" ADD CONSTRAINT "game_records_roster_valid" CHECK ("game_records"."roster" in ('human', 'mixed', 'ai'));--> statement-breakpoint
ALTER TABLE "game_records" ADD CONSTRAINT "game_records_storyteller_type_valid" CHECK ("game_records"."storyteller_type" in ('human', 'ai', 'unknown'));--> statement-breakpoint
ALTER TABLE "game_records" ADD CONSTRAINT "game_records_revealed_finished" CHECK (not "game_records"."revealed" or "game_records"."status" = 'finished');
--> statement-breakpoint
UPDATE "game_records" SET "revealed" = true, "incomplete" = true, "stats_recorded" = true;
--> statement-breakpoint
INSERT INTO "game_archive_participants"
	("game_id", "actor_id", "kind", "actor_type", "account_id", "seat", "display_name", "role", "alignment", "won", "alive")
SELECT DISTINCT ON ("game_id", "account_id")
	"game_id", "account_id", 'player', 'human', "account_id", "seat", "display_name", "role", "alignment", "won", "alive"
FROM "game_participants"
ORDER BY "game_id", "account_id", "seat";
--> statement-breakpoint
-- Older games could predate seat snapshots. References still prove participation.
INSERT INTO "game_archive_participants"
	("game_id", "actor_id", "kind", "actor_type", "account_id", "role", "alignment", "won")
SELECT "game_id", "account_id", 'player', 'human', "account_id", "role", "alignment", "won"
FROM "account_game_results"
ON CONFLICT ("game_id", "actor_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "game_archive_events" ("game_id", "id", "event_order", "payload")
SELECT "game_id", "game_id" || ':legacy-journal:' || "seq", "seq",
	jsonb_build_object('kind', 'journal', 'entry', "entry")
FROM "game_journal_entries";

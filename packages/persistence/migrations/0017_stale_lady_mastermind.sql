CREATE TABLE "game_journal_entries" (
	"game_id" text NOT NULL,
	"seq" integer NOT NULL,
	"entry" jsonb NOT NULL,
	CONSTRAINT "game_journal_entries_game_id_seq_pk" PRIMARY KEY("game_id","seq"),
	CONSTRAINT "game_journal_entries_seq_positive" CHECK ("game_journal_entries"."seq" > 0),
	CONSTRAINT "game_journal_entries_entry_object" CHECK (jsonb_typeof("game_journal_entries"."entry") = 'object')
);
--> statement-breakpoint
ALTER TABLE "game_journal_entries" ADD CONSTRAINT "game_journal_entries_game_id_game_records_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game_records"("game_id") ON DELETE cascade ON UPDATE no action;
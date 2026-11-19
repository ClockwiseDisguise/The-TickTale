CREATE TABLE "game_participants" (
	"game_id" text NOT NULL,
	"seat" integer NOT NULL,
	"account_id" text NOT NULL,
	"display_name" text NOT NULL,
	"role" text NOT NULL,
	"alignment" text NOT NULL,
	"won" boolean NOT NULL,
	"alive" boolean NOT NULL,
	CONSTRAINT "game_participants_game_id_seat_pk" PRIMARY KEY("game_id","seat"),
	CONSTRAINT "game_participants_seat_positive" CHECK ("game_participants"."seat" > 0),
	CONSTRAINT "game_participants_display_name_nonempty" CHECK (length("game_participants"."display_name") > 0),
	CONSTRAINT "game_participants_role_nonempty" CHECK (length("game_participants"."role") > 0),
	CONSTRAINT "game_participants_alignment_valid" CHECK ("game_participants"."alignment" in ('good', 'evil'))
);
--> statement-breakpoint
ALTER TABLE "game_participants" ADD CONSTRAINT "game_participants_game_id_game_records_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game_records"("game_id") ON DELETE cascade ON UPDATE no action;

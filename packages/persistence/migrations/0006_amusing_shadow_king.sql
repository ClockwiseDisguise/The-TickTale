CREATE TABLE "account_game_results" (
	"account_id" text NOT NULL,
	"game_id" text NOT NULL,
	"role" text NOT NULL,
	"alignment" text NOT NULL,
	"won" boolean NOT NULL,
	"played_at" bigint NOT NULL,
	CONSTRAINT "account_game_results_account_id_game_id_pk" PRIMARY KEY("account_id","game_id"),
	CONSTRAINT "account_game_results_role_nonempty" CHECK (length("account_game_results"."role") > 0),
	CONSTRAINT "account_game_results_alignment_valid" CHECK ("account_game_results"."alignment" in ('good', 'evil')),
	CONSTRAINT "account_game_results_played_at_safe" CHECK ("account_game_results"."played_at" between 0 and 9007199254740991)
);

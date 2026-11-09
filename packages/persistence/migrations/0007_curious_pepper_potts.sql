CREATE TABLE "account_role_stats" (
	"account_id" text NOT NULL,
	"role" text NOT NULL,
	"games" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "account_role_stats_account_id_role_pk" PRIMARY KEY("account_id","role"),
	CONSTRAINT "account_role_stats_role_nonempty" CHECK (length("account_role_stats"."role") > 0),
	CONSTRAINT "account_role_stats_games_nonnegative" CHECK ("account_role_stats"."games" >= 0),
	CONSTRAINT "account_role_stats_wins_valid" CHECK ("account_role_stats"."wins" between 0 and "account_role_stats"."games")
);
--> statement-breakpoint
CREATE TABLE "account_stats" (
	"account_id" text PRIMARY KEY NOT NULL,
	"games" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"good_games" integer DEFAULT 0 NOT NULL,
	"good_wins" integer DEFAULT 0 NOT NULL,
	"evil_games" integer DEFAULT 0 NOT NULL,
	"evil_wins" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "account_stats_games_nonnegative" CHECK ("account_stats"."games" >= 0),
	CONSTRAINT "account_stats_wins_valid" CHECK ("account_stats"."wins" between 0 and "account_stats"."games"),
	CONSTRAINT "account_stats_good_valid" CHECK ("account_stats"."good_wins" between 0 and "account_stats"."good_games"),
	CONSTRAINT "account_stats_evil_valid" CHECK ("account_stats"."evil_wins" between 0 and "account_stats"."evil_games")
);
--> statement-breakpoint
CREATE TABLE "game_records" (
	"game_id" text PRIMARY KEY NOT NULL,
	"winner" text NOT NULL,
	"ended_at" bigint NOT NULL,
	CONSTRAINT "game_records_winner_valid" CHECK ("game_records"."winner" in ('good', 'evil')),
	CONSTRAINT "game_records_ended_at_safe" CHECK ("game_records"."ended_at" between 0 and 9007199254740991)
);
--> statement-breakpoint
INSERT INTO "game_records" ("game_id", "winner", "ended_at")
SELECT "game_id",
	CASE
		WHEN (array_agg("alignment") FILTER (WHERE "won"))[1] IS NOT NULL
			THEN (array_agg("alignment") FILTER (WHERE "won"))[1]
		WHEN (array_agg("alignment") FILTER (WHERE NOT "won"))[1] = 'good' THEN 'evil'
		ELSE 'good'
	END,
	max("played_at")
FROM "account_game_results"
GROUP BY "game_id";
--> statement-breakpoint
INSERT INTO "account_stats" ("account_id", "games", "wins", "good_games", "good_wins", "evil_games", "evil_wins")
SELECT "account_id",
	count(*)::int,
	count(*) FILTER (WHERE "won")::int,
	count(*) FILTER (WHERE "alignment" = 'good')::int,
	count(*) FILTER (WHERE "won" AND "alignment" = 'good')::int,
	count(*) FILTER (WHERE "alignment" = 'evil')::int,
	count(*) FILTER (WHERE "won" AND "alignment" = 'evil')::int
FROM "account_game_results"
GROUP BY "account_id";
--> statement-breakpoint
INSERT INTO "account_role_stats" ("account_id", "role", "games", "wins")
SELECT "account_id", "role", count(*)::int, count(*) FILTER (WHERE "won")::int
FROM "account_game_results"
GROUP BY "account_id", "role";
--> statement-breakpoint
ALTER TABLE "account_game_results" ADD COLUMN "favorited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "account_game_results" ADD CONSTRAINT "account_game_results_game_id_game_records_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game_records"("game_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_game_results_game_id_idx" ON "account_game_results" USING btree ("game_id");--> statement-breakpoint
DELETE FROM "account_game_results" AS stale
USING (
	SELECT "account_id", "game_id" FROM (
		SELECT r."account_id", r."game_id",
			row_number() OVER (PARTITION BY r."account_id" ORDER BY g."ended_at" DESC, r."game_id" DESC) AS "rank"
		FROM "account_game_results" r
		JOIN "game_records" g ON g."game_id" = r."game_id"
	) ranked
	WHERE ranked."rank" > 20
) AS oldest
WHERE stale."account_id" = oldest."account_id" AND stale."game_id" = oldest."game_id";--> statement-breakpoint
DELETE FROM "game_records" AS g
WHERE NOT EXISTS (SELECT 1 FROM "account_game_results" r WHERE r."game_id" = g."game_id");
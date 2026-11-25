ALTER TABLE "game_archive_participants" DROP CONSTRAINT "game_archive_participants_kind_valid";--> statement-breakpoint
ALTER TABLE "game_archive_participants" ADD CONSTRAINT "game_archive_participants_kind_valid" CHECK ("game_archive_participants"."kind" in ('player', 'storyteller', 'controller'));--> statement-breakpoint
ALTER TABLE "game_archive_participants" DROP CONSTRAINT "game_archive_participants_account_valid";--> statement-breakpoint
ALTER TABLE "game_archive_participants" ADD CONSTRAINT "game_archive_participants_account_valid" CHECK (("game_archive_participants"."actor_type" = 'ai' and "game_archive_participants"."account_id" is null)
    or ("game_archive_participants"."actor_type" = 'human' and "game_archive_participants"."account_id" is not null)
    or ("game_archive_participants"."actor_type" = 'simulated' and "game_archive_participants"."account_id" is null and "game_archive_participants"."kind" = 'player' and "game_archive_participants"."seat" is not null));

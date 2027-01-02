ALTER TABLE "game_records" DROP CONSTRAINT "game_records_source_valid";--> statement-breakpoint
ALTER TABLE "game_records" ALTER COLUMN "source" SET DEFAULT 'result';--> statement-breakpoint
-- 仅有个人战绩时保留胜负和参与者，不推断发牌时间与玩法。
UPDATE game_records SET source = 'result' WHERE source = 'legacy';
--> statement-breakpoint
-- 差额无法对应到任何一局，不能与按 game_id 去重的明细相加。
DELETE FROM mode_usage WHERE metric IN ('untrackedGames', 'untrackedDeals');
--> statement-breakpoint
CREATE INDEX "game_records_started_idx" ON "game_records" USING btree ("started_at");--> statement-breakpoint
ALTER TABLE "game_records" ADD CONSTRAINT "game_records_source_valid" CHECK ("game_records"."source" in ('room', 'simulation', 'live-storytelling', 'result'));

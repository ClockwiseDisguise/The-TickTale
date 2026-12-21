CREATE TABLE "mode_usage" (
  "day" text NOT NULL,
  "metric" text NOT NULL,
  "total" bigint NOT NULL,
  PRIMARY KEY ("day", "metric")
);
--> statement-breakpoint
ALTER TABLE "game_records" DROP CONSTRAINT "game_records_source_valid";
--> statement-breakpoint
ALTER TABLE "game_records" ADD CONSTRAINT "game_records_source_valid" CHECK ("source" in ('room', 'simulation', 'live-storytelling', 'legacy'));
--> statement-breakpoint
-- 历史模拟房间标题由服务端固定生成。普通联机房间即使同名也保持原样。
UPDATE "game_records" SET "source" = 'live-storytelling', "title" = '线下说书'
WHERE "source" = 'simulation' AND "title" IN ('说书辅助', '电子魔典', '线下说书');

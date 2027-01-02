CREATE TABLE "usage_keys" (
	"name" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);

--> statement-breakpoint
CREATE TABLE "usage_networks" (
	"day" text NOT NULL,
	"mode" text NOT NULL,
	"subject" text NOT NULL,
	"network" text NOT NULL,
	"masked" text NOT NULL,
	"at" bigint NOT NULL,
	CONSTRAINT "usage_networks_day_mode_subject_network_pk" PRIMARY KEY("day","mode","subject","network")
);

--> statement-breakpoint
ALTER TABLE "guest_entries" ADD COLUMN "operated" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE INDEX "usage_networks_network_day_idx" ON "usage_networks" USING btree ("network","day");
--> statement-breakpoint
CREATE INDEX "usage_networks_subject_day_idx" ON "usage_networks" USING btree ("subject","day");
--> statement-breakpoint
CREATE INDEX "usage_networks_at_idx" ON "usage_networks" USING btree ("at");
--> statement-breakpoint
-- 编号的最后操作日与仅因操作而新增的日期均可确认。其他日期保留编号，不推算操作与 IP。
UPDATE guest_entries e SET operated = true
FROM guest_visits v WHERE v.code = e.code AND (
  e.requests = 0 OR e.day = to_char(to_timestamp(v.last_action_at / 1000.0) AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD')
);
--> statement-breakpoint
ALTER TABLE "guest_entries" DROP COLUMN "requests";
--> statement-breakpoint
DELETE FROM mode_usage WHERE metric = 'accountVisits';

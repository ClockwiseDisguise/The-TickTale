CREATE TABLE "room_games" (
	"game_id" text PRIMARY KEY NOT NULL,
	"instance_id" text NOT NULL,
	"ordinal" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "room_history" (
	"instance_id" text PRIMARY KEY NOT NULL,
	"room_id" text NOT NULL,
	"status" text NOT NULL,
	"title" text,
	"host_display_name" text,
	"starter_display_name" text,
	"script_name" text,
	"seat_count" integer,
	"peak_members" integer,
	"peak_guests" integer,
	"peak_ai" integer,
	"has_guests" boolean NOT NULL,
	"mixed" boolean,
	"has_ai" boolean NOT NULL,
	"search" text NOT NULL,
	"created_at" bigint,
	"closed_at" bigint,
	"last_seen" bigint,
	CONSTRAINT "room_history_status_valid" CHECK ("room_history"."status" in ('active', 'closed', 'interrupted', 'archived'))
);
--> statement-breakpoint
ALTER TABLE "room_games" ADD CONSTRAINT "room_games_game_id_game_records_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game_records"("game_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_games" ADD CONSTRAINT "room_games_instance_id_room_history_instance_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."room_history"("instance_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_games_instance_idx" ON "room_games" USING btree ("instance_id","ordinal");--> statement-breakpoint
CREATE INDEX "room_history_order_idx" ON "room_history" USING btree ("last_seen" desc nulls last,"instance_id");--> statement-breakpoint
CREATE INDEX "room_history_guest_expiry_idx" ON "room_history" USING btree ("last_seen") WHERE "room_history"."has_guests";
--> statement-breakpoint
-- 已登记的对局可能未发牌。只接受明确的开始事件和连续普通席位，不从房名推定剧本。
WITH confirmed AS (
  SELECT g.game_id, count(*) AS seats
  FROM game_records g JOIN game_archive_participants p ON p.game_id = g.game_id
  WHERE g.source IN ('room', 'simulation', 'live-storytelling') AND g.deal IS NULL
    AND g.started_at BETWEEN 0 AND 9007199254740991
    AND p.kind = 'player' AND p.seat IS NOT NULL
    AND coalesce(p.role, '') NOT IN ('bureaucrat','thief','gunslinger','scapegoat','beggar','apprentice',
      'bonecollector','judge','matron','voudon','bishop','deviant','barista','harlot','butcher','gangster','cacklejack','gnome','jiaohuazi')
    AND EXISTS (SELECT 1 FROM game_archive_events e WHERE e.game_id = g.game_id
      AND e.payload#>>'{entry,event,type}' = 'game.started')
  GROUP BY g.game_id
  HAVING count(*) BETWEEN 5 AND 15 AND min(p.seat) = 1 AND max(p.seat) = count(*)
)
UPDATE game_records g SET deal = jsonb_build_object('seatCount', confirmed.seats, 'scriptName', '')
FROM confirmed WHERE confirmed.game_id = g.game_id AND g.deal IS NULL;
--> statement-breakpoint
-- 房号会复用。只有发牌证据时逐局保留，不合并同号房间，不由开局人、席数或对局起止推定房主、峰值和房间起止。
WITH deals AS (
  SELECT game_id, room_id, started_at, guest_archive, roster, storyteller_type,
    CASE WHEN length(title) BETWEEN 1 AND 64 THEN title END AS title,
    CASE WHEN length(starter_display_name) BETWEEN 1 AND 24 THEN starter_display_name END AS starter,
    CASE WHEN jsonb_typeof(deal->'scriptName') = 'string' AND length(deal->>'scriptName') BETWEEN 1 AND 64
      THEN deal->>'scriptName' END AS script,
    CASE WHEN deal->>'seatCount' ~ '^([1-9]|1[0-9]|20)$' THEN (deal->>'seatCount')::integer END AS seats,
    deal#>>'{guest,identity}' AS identity
  FROM game_records
  WHERE source = 'room' AND room_id ~ '^[0-9]{6}$' AND game_id ~ '^[a-zA-Z0-9_-]{1,128}$'
    AND jsonb_typeof(deal) = 'object'
)
INSERT INTO room_history (instance_id, room_id, status, title, starter_display_name, script_name, seat_count,
  has_guests, mixed, has_ai, search, last_seen)
SELECT game_id, room_id, 'archived', title, starter, script, seats, guest_archive,
  CASE WHEN NOT guest_archive THEN false WHEN identity IN ('guest', 'mixed') THEN identity = 'mixed' END,
  roster IN ('mixed', 'ai') OR storyteller_type = 'ai',
  lower(concat_ws(chr(10), room_id, title, starter, script, game_id, (
    SELECT string_agg(left(p.display_name, 24), chr(10)) FROM game_archive_participants p WHERE p.game_id = deals.game_id
  ))), started_at
FROM deals WHERE seats IS NOT NULL;
--> statement-breakpoint
INSERT INTO room_games (instance_id, game_id, ordinal)
SELECT instance_id, instance_id, 1 FROM room_history WHERE status = 'archived';

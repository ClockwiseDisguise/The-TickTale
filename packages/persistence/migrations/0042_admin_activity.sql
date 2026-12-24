-- 游客局使用同一份参与者和事件归档，只有管理员可读，并单独清理。
ALTER TABLE game_records ADD COLUMN guest_archive boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE INDEX game_records_guest_expiry_idx ON game_records (ended_at) WHERE guest_archive;
--> statement-breakpoint
-- 历史联系可能仅是自动轮询，保留空值。
ALTER TABLE guest_visits ADD COLUMN last_action_at bigint, ADD COLUMN last_action text;
--> statement-breakpoint
CREATE INDEX guest_visits_active_idx ON guest_visits (last_action_at) WHERE closed IS NULL;
--> statement-breakpoint
CREATE TABLE admin_activity (
  id bigserial PRIMARY KEY, at bigint NOT NULL, mode text NOT NULL, space_id text NOT NULL,
  room_id text, game_id text, codes text[] NOT NULL, actor text, kind text NOT NULL,
  phase text NOT NULL, label text NOT NULL, title text NOT NULL, seat_count integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX admin_activity_time_idx ON admin_activity (at, id);
--> statement-breakpoint
CREATE INDEX admin_activity_space_idx ON admin_activity (space_id, at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX admin_activity_room_idx ON admin_activity (room_id, at, id) WHERE room_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX admin_activity_game_idx ON admin_activity (game_id, at, id) WHERE game_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX guest_games_room_idx ON guest_games (room_id, started_at, game_id) WHERE room_id IS NOT NULL;
--> statement-breakpoint
-- 数组逐项匹配，保留原始大小写，并让按编号检索能使用 GIN 索引。
CREATE FUNCTION lower_guest_codes(codes text[]) RETURNS text[]
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT ARRAY(SELECT lower(code) FROM unnest(codes) AS t(code))
$$;
--> statement-breakpoint
CREATE INDEX guest_games_codes_idx ON guest_games USING gin (lower_guest_codes(codes));
--> statement-breakpoint
CREATE INDEX admin_activity_codes_idx ON admin_activity USING gin (lower_guest_codes(codes));
--> statement-breakpoint
-- 升级时固定旧汇总中无法对应到单局的部分。原计数只读保留，新发牌一律按 guest_games 查询。
INSERT INTO mode_usage (day, metric, total)
SELECT m.day, CASE m.metric WHEN 'guestGames' THEN 'untrackedGames' ELSE 'untrackedDeals' END,
       m.total - COALESCE(g.n, 0)
FROM mode_usage m
LEFT JOIN (SELECT day, source, COUNT(*) AS n FROM guest_games GROUP BY day, source) g
  ON g.day = m.day AND g.source = CASE m.metric WHEN 'guestGames' THEN 'room' ELSE 'live-storytelling' END
WHERE m.metric IN ('guestGames', 'guestDeals') AND m.total > COALESCE(g.n, 0);

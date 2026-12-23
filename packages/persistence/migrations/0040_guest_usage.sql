-- 匿名编号独立于访问凭证和访客的房间身份。对局只留管理摘要。
CREATE TABLE guest_visits (
  code text PRIMARY KEY, mode text NOT NULL, created_at bigint NOT NULL, last_seen bigint NOT NULL,
  closed text, room_id text, script_name text, seat_count integer, phase text, game_id text
);
--> statement-breakpoint
CREATE INDEX guest_visits_last_seen_idx ON guest_visits (last_seen);
--> statement-breakpoint
CREATE TABLE guest_entries (
  day text NOT NULL, code text NOT NULL REFERENCES guest_visits(code) ON DELETE CASCADE,
  requests integer NOT NULL, PRIMARY KEY(day, code)
);
--> statement-breakpoint
CREATE INDEX guest_entries_code_idx ON guest_entries (code);
--> statement-breakpoint
CREATE TABLE guest_games (
  game_id text COLLATE "C" PRIMARY KEY, day text NOT NULL, source text NOT NULL,
  identity text NOT NULL, codes text[] NOT NULL, title text NOT NULL, room_id text,
  script_name text NOT NULL, seat_count integer NOT NULL, starter_display_name text NOT NULL,
  roster text NOT NULL, storyteller_type text NOT NULL, started_at bigint NOT NULL, ended_at bigint,
  status text NOT NULL DEFAULT 'running', winner text
);
--> statement-breakpoint
CREATE INDEX guest_games_archive_idx ON guest_games (started_at, game_id);
--> statement-breakpoint
CREATE INDEX guest_games_day_idx ON guest_games (day);

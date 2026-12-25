-- 发牌信息归入同一档案。旧游客摘要没有事件时保留原始结果并标明不完整。
ALTER TABLE game_records ADD COLUMN deal jsonb, ADD COLUMN progress text;
--> statement-breakpoint
INSERT INTO game_records (game_id, source, room_id, title, starter_display_name, roster, storyteller_type,
  started_at, ended_at, status, winner, guest_archive, incomplete, deal)
SELECT game_id, source, room_id, title, starter_display_name, roster, storyteller_type,
  started_at, ended_at, status, winner, true, true,
  jsonb_build_object('scriptName', script_name, 'seatCount', seat_count,
    'guest', jsonb_build_object('identity', identity, 'codes', codes))
FROM guest_games
ON CONFLICT (game_id) DO UPDATE SET
  deal = excluded.deal, started_at = excluded.started_at, title = excluded.title,
  room_id = excluded.room_id, starter_display_name = excluded.starter_display_name,
  -- 旧版两处写入可能先后完成。保留已经确认的结局，避免重启把已结束的局算作中断。
  status = CASE WHEN game_records.status = 'running' OR excluded.status = 'finished'
                THEN excluded.status ELSE game_records.status END,
  winner = coalesce(game_records.winner, excluded.winner),
  ended_at = CASE WHEN game_records.status <> 'finished' AND excluded.status = 'finished'
                  THEN excluded.ended_at ELSE coalesce(game_records.ended_at, excluded.ended_at) END
WHERE game_records.guest_archive;
--> statement-breakpoint
-- 若旧数据出现编号冲突，停止迁移，避免将账号局误转成游客局。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM guest_games g LEFT JOIN game_records r USING (game_id)
             WHERE r.deal IS NULL OR NOT r.guest_archive OR g.source <> r.source OR g.winner <> r.winner) THEN
    RAISE EXCEPTION 'guest archive identity or result mismatch';
  END IF;
END $$;
--> statement-breakpoint
UPDATE game_records r SET progress = last_phase.phase
FROM (SELECT DISTINCT ON (game_id) game_id, phase FROM admin_activity
      WHERE game_id IS NOT NULL AND phase <> '' ORDER BY game_id, at DESC, id DESC) last_phase
WHERE last_phase.game_id = r.game_id;
--> statement-breakpoint
CREATE INDEX game_records_guest_codes_idx ON game_records USING gin ((deal->'guest'->'codes')) WHERE guest_archive;
--> statement-breakpoint
DROP TABLE guest_games;

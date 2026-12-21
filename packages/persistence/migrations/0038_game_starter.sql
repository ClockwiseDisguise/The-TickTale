ALTER TABLE "game_records" ADD COLUMN "starter_display_name" text;
--> statement-breakpoint
ALTER TABLE "game_records" ADD COLUMN "starter_username" text;
--> statement-breakpoint
-- 真人说书人负责发牌。AI 联机局的房主可能未入座，旧档无法凭座次识别。
-- 模拟和线下房间的成员昵称可能只是“说书人”，从账号还原实际姓名。
WITH starters AS (
  SELECT g.game_id, min(p.account_id) AS account_id, min(p.display_name) AS display_name
  FROM game_records g JOIN game_archive_participants p ON p.game_id = g.game_id
  WHERE p.actor_type = 'human' AND (
    (g.source = 'room' AND g.storyteller_type = 'human' AND p.kind = 'storyteller')
    OR (g.source IN ('simulation', 'live-storytelling') AND p.kind IN ('storyteller', 'controller'))
  )
  GROUP BY g.game_id HAVING count(*) = 1
)
UPDATE game_records g SET
  starter_display_name = CASE WHEN g.source = 'room' OR s.display_name NOT IN ('说书人', '房主管理')
    THEN coalesce(s.display_name, a.display_name) ELSE a.display_name END,
  starter_username = a.username
FROM starters s LEFT JOIN accounts a ON a.id = s.account_id
WHERE g.game_id = s.game_id;

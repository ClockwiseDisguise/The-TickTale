-- 归档访问权限保持不变。中途接纳旅行者也会改变参与身份，旁观者不补入席位。
WITH people AS (
  SELECT game_id,
    bool_or(account_id NOT LIKE 'guest-%') AS registered,
    bool_or(account_id LIKE 'guest-%') AS visitor
  FROM game_archive_participants WHERE actor_type = 'human' GROUP BY game_id
)
UPDATE game_records g SET deal = jsonb_set(g.deal, '{guest}', jsonb_build_object(
  'identity', CASE WHEN g.deal#>>'{guest,identity}' = 'mixed'
    OR (g.source = 'room' AND p.registered) THEN 'mixed' ELSE 'guest' END,
  'codes', CASE WHEN jsonb_typeof(g.deal#>'{guest,codes}')='array'
    THEN g.deal#>'{guest,codes}' ELSE '[]'::jsonb END
))
FROM people p WHERE p.game_id=g.game_id AND g.guest_archive AND jsonb_typeof(g.deal)='object'
  AND (g.deal->'guest' IS NULL OR (g.source='room' AND p.registered AND p.visitor));
--> statement-breakpoint
UPDATE room_history h SET mixed=(g.deal#>>'{guest,identity}'='mixed')
FROM game_records g WHERE h.instance_id=g.game_id AND h.status='archived' AND h.has_guests AND g.deal->'guest' IS NOT NULL;
--> statement-breakpoint
-- 发牌摘要内仅写入可复核的进度。事件没有可靠的实际操作时钟，不能回填五分钟分布。
WITH log AS (
  SELECT e.game_id, max(CASE WHEN e.payload#>>'{entry,day}' ~ '^[0-9]{1,6}$'
    THEN (e.payload#>>'{entry,day}')::int END) AS day,
    bool_or(e.payload#>>'{entry,event,type}'='phase.changed' AND e.payload#>>'{entry,event,phase}'='night') AS night,
    count(*) FILTER (WHERE e.payload#>>'{entry,event,type}'='nomination.made') AS nominations,
    count(*) FILTER (WHERE e.payload#>>'{entry,event,type}'='vote.settled') AS votes,
    count(*) FILTER (WHERE e.payload#>>'{entry,event,type}'='execution.resolved') AS executions
  FROM game_archive_events e WHERE e.payload->>'kind'='journal'
  GROUP BY e.game_id
), seats AS (
  SELECT p.game_id, count(p.alive) AS known, count(*) FILTER (WHERE p.alive) AS alive
  FROM game_archive_participants p JOIN game_records g USING(game_id)
  WHERE p.kind='player' AND p.seat BETWEEN 1 AND
    CASE WHEN g.deal->>'seatCount' ~ '^[0-9]{1,2}$' THEN (g.deal->>'seatCount')::int END
  GROUP BY p.game_id
)
UPDATE game_records g SET deal=jsonb_set(g.deal,'{depth}',jsonb_build_object(
  'day',l.day,'night',coalesce(l.night,false),'nominations',l.nominations,
  'votes',l.votes,'executions',l.executions,
  'alive',CASE WHEN s.known::text=g.deal->>'seatCount' THEN s.alive END,
  'reachedThree',coalesce(s.known::text=g.deal->>'seatCount' AND s.alive=3,false)
))
FROM log l LEFT JOIN seats s USING(game_id) WHERE l.game_id=g.game_id AND l.day IS NOT NULL
  AND jsonb_typeof(g.deal)='object' AND g.deal->'depth' IS NULL;

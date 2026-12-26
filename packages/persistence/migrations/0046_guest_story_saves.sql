-- 游客进度独立于账号和统计编号。清理、重启扫描只读摘要，不取回操作历史或交接锁。
CREATE TABLE guest_story_saves (
  token_hash text PRIMARY KEY,
  owner_id text NOT NULL,
  code text NOT NULL,
  last_seen bigint NOT NULL,
  save jsonb NOT NULL,
  handoff_lock jsonb,
  game_id text GENERATED ALWAYS AS (save #>> '{data,gameId}') STORED NOT NULL,
  version integer GENERATED ALWAYS AS ((save->>'version')::integer) STORED NOT NULL,
  finished boolean GENERATED ALWAYS AS ((save->>'finished')::boolean) STORED NOT NULL,
  CONSTRAINT guest_story_saves_last_seen_safe CHECK (last_seen BETWEEN 0 AND 9007199254740991),
  CONSTRAINT guest_story_saves_version_positive CHECK (version > 0)
);

-- 线下说书的提示属于账号，删除或切换对局不会重置。
CREATE TABLE story_demo_hints (
  owner_id text PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE
);

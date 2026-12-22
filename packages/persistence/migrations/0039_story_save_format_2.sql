-- story_saves format 1 的步骤在 request 信封里保留了线上协议版本号；format 2 不再保存。
-- 回放只依赖操作结构，版本号会由 schema 补成当前协议版本。
UPDATE "story_saves" SET "data" = jsonb_set("data", '{format}', '2'::jsonb, false) || jsonb_build_object(
  'steps',
  coalesce((
    SELECT jsonb_agg(
      CASE
        WHEN jsonb_typeof(step -> 'operation' -> 'request') = 'object'
          THEN jsonb_set(step, '{operation,request}', (step -> 'operation' -> 'request') - 'version', false)
        ELSE step
      END ORDER BY position
    )
    FROM jsonb_array_elements("data" -> 'steps') WITH ORDINALITY AS entries(step, position)
  ), '[]'::jsonb)
)
WHERE "data" -> 'format' = '1'::jsonb AND jsonb_typeof("data" -> 'steps') = 'array';

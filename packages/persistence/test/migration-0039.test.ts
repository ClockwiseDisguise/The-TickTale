import { expect, it } from 'vitest';
import { createPostgresStorySaveRepository } from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

it('把旧存档迁移为 format 2 并去掉操作信封里的协议版本号，其余步骤保持原样', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    await migrateBefore(client, 39);
    await client.exec(`
      INSERT INTO accounts (id, username, email, display_name, password_hash, status, created_at)
        VALUES ('alice', 'alice', 'alice@example.com', 'Alice', 'test', 'active', 1);
      INSERT INTO story_saves (owner_id, id, name, created_at, updated_at, version, finished, data) VALUES
        ('alice', 's1', '旧档', 1, 1, 1, false, '{
          "format": 1, "gameId": "g1", "roomId": "123456", "seed": "seed", "players": ["p1"], "steps": [
            {"at": 1, "operation": {"type": "rename", "memberId": "p1", "name": "A", "expectedVersion": 1}},
            {"at": 2, "operation": {"type": "request", "actorId": "alice", "expectedVersion": 2,
              "request": {"version": 18, "kind": "request", "requestId": "r1", "type": "game.command",
                "payload": {"roomId": "123456", "command": {"type": "enterNight"}}}}},
            {"at": 3, "operation": {"type": "act", "seat": 1, "expectedVersion": 3,
              "request": {"version": 19, "kind": "request", "requestId": "r2", "type": "game.command",
                "payload": {"roomId": "123456", "command": {"type": "enterDay"}}}}}
          ], "locked": false, "customName": false, "phase": "准备中", "seatCount": 5,
          "scriptName": null, "clock": 3
        }'::jsonb);
    `);
    await applyMigration(client, '0039_story_save_format_2');
    const [row] = await createPostgresStorySaveRepository(db).list('alice');
    const data = row!.data as {
      format: number;
      steps: { at: number; operation: { type: string; request?: Record<string, unknown> } }[];
    };
    expect(data.format).toBe(2);
    expect(data.steps.map(step => step.at)).toEqual([1, 2, 3]);
    expect(data.steps[0]!.operation).toEqual({ type: 'rename', memberId: 'p1', name: 'A', expectedVersion: 1 });
    expect(data.steps[1]!.operation.request).toEqual({
      kind: 'request', requestId: 'r1', type: 'game.command',
      payload: { roomId: '123456', command: { type: 'enterNight' } },
    });
    expect(data.steps[2]!.operation.request).toEqual({
      kind: 'request', requestId: 'r2', type: 'game.command',
      payload: { roomId: '123456', command: { type: 'enterDay' } },
    });
  } finally { await client.close(); }
}, 30_000);

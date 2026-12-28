import { expect, it } from 'vitest';
import type { GameId, RoomId } from '@ticktale/core';
import { createOfficialRegistry } from '@ticktale/characters';
import { createGameSession } from '@ticktale/room';
import { gameSchema } from '@ticktale/protocol';
import { createTestRandom } from '../../../../packages/room/test/test-kit.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

const host = { kind: 'storyteller' } as const;
const viewer = { kind: 'player', seat: 2 } as const;

it('只有说书人获得多选窗口、已选能力和夜间操作记录，旁人看不到无神论者是否在场', async () => {
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'private-abilities' as GameId,
    registry: createOfficialRegistry(), random: createTestRandom(), confirmRoutineActions: false,
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const roles = ['atheist', 'soldier', 'slayer', 'virgin', 'mayor'];
  await game.start({ gameId: game.gameId, script: { roles: [...roles, 'imp', 'baron'], minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  const snapshot = (who: typeof host | typeof viewer) => gameSchema.parse(mapGameSnapshot(game.snapshot(who)));
  const privateView = () => {
    const journal = game.journalPage(viewer, { epoch: 'initial', afterOffset: 0, limit: 500 }).entries;
    expect(JSON.stringify([snapshot(viewer), journal])).not.toMatch(/atheist|无神论者|abilitySet|poisoner|投毒者|chooseAbilities/);
  };
  const night = game.dispatch({ type: 'enterNight' }, host);
  try {
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    const form = snapshot(host).decisions[0]?.abilitySet;
    expect(form?.allowedRoleIds[0]).toBe('imp');
    expect(form?.allowedRoleIds).toContain('poisoner');
    expect(form?.allowedRoleIds).not.toContain('baron');
    privateView();
    game.answer(game.pending[0]!.id, ['imp', 'poisoner'], true);
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    expect(snapshot(host).decisions[0]).toMatchObject({ type: 'choosePlayer', roleId: 'poisoner' });
    privateView();
    game.answer(game.pending[0]!.id, [3], true);
    await night;
    expect(JSON.stringify(snapshot(host).actionCards)).toContain('poisoner');
    privateView();
  } finally { game.close(); await night.catch(() => {}); }
});

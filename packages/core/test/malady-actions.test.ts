import { describe, expect, it } from 'vitest';
import { applyMalady } from '../src/domain/status.js';
import type { MaladyLayer } from '../src/domain/status.js';
import { createMaladyActions, MaladyReleaseError } from '../src/status/malady-actions.js';
import { StatusQueryError } from '../src/status/status-resolver.js';
import { testPlayer, testState } from './night-test-kit.js';
import type { SelfPlayerRef } from '../src/plugin/plugin-context.js';

function self(seat: number, alignment: SelfPlayerRef['alignment']): SelfPlayerRef {
  return { seat, alive: true, role: 'sailor', team: 'townsfolk', alignment };
}

describe('malady actions', () => {
  it('stamps the apply with the self seat and that moment\'s alignment', async () => {
    // 病名跟阵营快照走：蛇妖换了阵营，先前下的层还认当初是谁下的。
    const state = testState('night', 0, [testPlayer(1), testPlayer(3, { alignment: 'evil' })]);
    const sailor = createMaladyActions(state, self(1, 'good'));

    const handle = await sailor.applyMalady({ seat: 3, alive: true });
    expect(state.players[1]?.status.layers).toEqual([
      { applierSeat: 1, applierAlignment: 'good' },
    ]);
    expect(handle).toEqual({ applierSeat: 1, applierAlignment: 'good' });
  });

  it('releasing a layer someone else applied throws', async () => {
    const state = testState('night', 0, [testPlayer(1), testPlayer(3)]);
    // 别人（座位 2）下的层。
    applyMalady(state.players[1]!, { applierSeat: 2, applierAlignment: 'good' });

    const sailor = createMaladyActions(state, self(1, 'good'));
    const foreign = state.players[1]!.status.layers[0] as MaladyLayer;

    await expect(sailor.releaseMalady({ seat: 3, alive: true }, foreign)).rejects.toBeInstanceOf(
      MaladyReleaseError,
    );
    expect(state.players[1]!.status.layers).toHaveLength(1); // 别人的手笔动不了
  });

  it('releasing the same handle twice is idempotent', async () => {
    const state = testState('night', 0, [testPlayer(1), testPlayer(3)]);
    const sailor = createMaladyActions(state, self(1, 'good'));

    const handle = await sailor.applyMalady({ seat: 3, alive: true });
    await sailor.releaseMalady({ seat: 3, alive: true }, handle);
    await sailor.releaseMalady({ seat: 3, alive: true }, handle); // 已经不在了，当没动
    expect(state.players[1]!.status.layers).toHaveLength(0);
  });

  it('release takes the layer off exactly the seat it was applied to', async () => {
    // 插件记着下给了谁：逐个 (target, handle) 摘，别的座位不受波及。
    const state = testState('night', 0, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const sailor = createMaladyActions(state, self(1, 'good'));
    const onP2 = await sailor.applyMalady({ seat: 2, alive: true });
    await sailor.applyMalady({ seat: 3, alive: true });

    await sailor.releaseMalady({ seat: 2, alive: true }, onP2);

    expect(state.players[1]!.status.layers).toEqual([]);
    expect(state.players[2]!.status.layers).toEqual([
      { applierSeat: 1, applierAlignment: 'good' },
    ]);
  });

  it('releasing against a seat that does not hold the handle is a no-op', async () => {
    const state = testState('night', 0, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const sailor = createMaladyActions(state, self(1, 'good'));
    const handle = await sailor.applyMalady({ seat: 3, alive: true });

    // 归属对得上，但层不在这个座位身上 —— 记错了目标也只是白跑一趟。
    await sailor.releaseMalady({ seat: 2, alive: true }, handle);
    expect(state.players[1]!.status.layers).toHaveLength(0); // 记错的目标，本来也没有
    expect(state.players[2]!.status.layers).toHaveLength(1); // 真身还在座位 3
  });

  it('purify clears the whole stack of one malady, whoever applied it', async () => {
    const state = testState('night', 0, [testPlayer(1), testPlayer(3)]);
    applyMalady(state.players[1]!, { applierSeat: null, applierAlignment: 'evil' }); // 说书人代施
    applyMalady(state.players[1]!, { applierSeat: 2, applierAlignment: 'evil' }); // 投毒者
    applyMalady(state.players[1]!, { applierSeat: 4, applierAlignment: 'good' }); // 水手

    const purifier = createMaladyActions(state, self(1, 'good'));
    await purifier.purify({ seat: 3, alive: true }, 'poisoned');

    expect(state.players[1]!.status.layers).toEqual([
      { applierSeat: 4, applierAlignment: 'good' },
    ]);

    await purifier.purify({ seat: 3, alive: true }); // 不带病名就全清
    expect(state.players[1]!.status.layers).toEqual([]);
  });

  it('throws StatusQueryError for a seat nobody occupies', async () => {
    const state = testState('night', 0, [testPlayer(1)]);
    const sailor = createMaladyActions(state, self(1, 'good'));

    await expect(sailor.applyMalady({ seat: 9, alive: true })).rejects.toBeInstanceOf(
      StatusQueryError,
    );
    await expect(sailor.purify({ seat: 9, alive: true })).rejects.toBeInstanceOf(
      StatusQueryError,
    );
  });
});

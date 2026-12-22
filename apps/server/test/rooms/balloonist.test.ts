import { expect, it } from 'vitest';
import { balloonist } from '@ticktale/characters';
import type { GameId, RoomId } from '@ticktale/core';
import { createGameSession } from '@ticktale/room';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it('keeps Balloonist candidate types private and delivers only the chosen player through a real room', async () => {
  const registry = createTestRegistry();
  registry.register(balloonist);
  const session = createGameSession({ roomId: '123456' as RoomId, gameId: 'balloonist-room' as GameId, registry, random: createTestRandom() });
  const roles = ['balloonist', 'washerwoman', 'librarian', 'investigator', 'monk', 'poisoner', 'imp'];
  const host = { kind: 'storyteller' } as const;
  const viewers = [{ kind: 'player', seat: 1 }, { kind: 'player', seat: 2 }, { kind: 'spectator' }] as const;
  let night: Promise<unknown> | undefined;
  try {
    await session.start({
      gameId: session.gameId, script: { roles, minPlayers: 7, maxPlayers: 7 },
      seats: roles.map((role, index) => ({ seat: index + 1, role })),
      outsiderChoices: new Map([[1, 0]]), options: { spectatorVisibility: 'public' },
    });
    night = session.dispatch({ type: 'enterNight' }, host);
    await expect.poll(() => session.pending[0]?.kind).toBe('storyteller');
    const decision = mapGameSnapshot(session.snapshot(host))!.decisions.find(d => d.roleId === 'balloonist')!;
    expect(decision).toMatchObject({ type: 'informationPlan', candidates: [], min: 1, max: 1, canAnswer: true });
    const plan = decision.informationPlan!.plan;
    expect(plan.options.map(option => option.message)).toEqual(
      roles.map((_role, index) => ({ type: 'balloonistPlayer', player: { seat: index + 1 } })),
    );
    for (const viewer of viewers) expect(mapGameSnapshot(session.snapshot(viewer))!.decisions).toEqual([]);
    const chosen = plan.options.find(option => option.message.type === 'balloonistPlayer' && option.message.player.seat === 2)!;
    session.answer(session.pending[0]!.id, { planId: plan.id, revision: plan.revision, optionId: chosen.id }, true);
    await night;
    for (const viewer of viewers) {
      const page = session.journalPage(viewer, { afterOffset: 0, limit: 100, epoch: session.snapshot(viewer).journalEpoch });
      const received = page.entries.map(entry => entry.event)
        .filter(event => event.type === 'information.received' && event.actualMessage.type === 'balloonistPlayer');
      expect(received).toEqual(viewer.kind === 'player' && viewer.seat === 1 ? [{
        type: 'information.received', recipientSeat: 1, displayRole: 'balloonist', channel: 'ability',
        actualMessage: { type: 'balloonistPlayer', player: { seat: 2 } },
      }] : []);
    }
  } finally { session.close(); await night?.catch(() => {}); }
});

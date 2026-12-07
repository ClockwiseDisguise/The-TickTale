import { expect, it } from 'vitest';
import { advanceAbilityInstance, abilityIdentityFor, type AccountId, type GameId, type RoomId } from '@ticktale/core';
import { createOfficialRegistry } from '../../characters/src/registry.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom } from './test-kit.js';

it.each((['death', 'roleChange', 'newInstance', 'retainedDeath'] as const).flatMap(boundary => (['display', 'target'] as const).map(step => ({ boundary, step }))))('stops an old Widow action after $step when the source changes by $boundary', async ({ boundary, step }) => {
  const registry = createOfficialRegistry();
  const roles = ['widow', 'mayor', 'soldier', 'imp', 'monk'];
  for (const role of roles.slice(1)) registry.register({ ...registry.get(role)!, hooks: {} });
  const owner = 'p1' as AccountId;
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'revoked-widow' as GameId, registry, random: createTestRandom(),
    members: roles.map((_, index) => ({ accountId: `p${index + 1}` as AccountId, seat: index + 1 })),
    decideStoryteller: async decision => {
      const question = decision.question as { form?: { type: string } };
      return question.form?.type === 'bluffs' ? ['savant', 'artist', 'juggler'] : question.form?.type === 'grimoire' || question.form?.type === 'confirmation' ? { confirmed: true } : true;
    },
  });
  let night: Promise<unknown> | undefined;
  try {
    await game.start({ gameId: game.gameId, script: { roles: [...roles, 'savant', 'artist', 'juggler'], minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, index) => ({ role, seat: index + 1 })), options: { spectatorVisibility: 'public' } });
    game.setStorytellerMode('automated');
    night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' }); void night.catch(() => {});
    await expect.poll(() => game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire?.state).toBe('ready');
    const id = game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire!.id!;
    game.grimoireOperation('open', id, { kind: 'player', seat: 1 }, owner);
    if (step === 'target') {
      game.grimoireOperation('finish', id, { kind: 'player', seat: 1 }, owner);
      await expect.poll(() => game.pending.filter(decision => decision.kind === 'choose').length).toBe(1);
      game.answer(game.pending.find(decision => decision.kind === 'choose')!.id, [5]);
    }
    // Exercise the same authoritative lifecycle boundaries as the generic capability tests.
    if (boundary === 'retainedDeath') {
      game.state.retainedAbilities = [{ source: 4, sourceRole: 'imp', sourceInstance: abilityIdentityFor(game.state.players[3]!).instanceId, target: 1, teams: ['minion'] }];
      game.state.players[0]!.alive = false;
      // The generic retained capability remains valid, but Widow must not continue acting dead.
      if (step === 'display') game.grimoireOperation('finish', id, { kind: 'player', seat: 1 }, owner);
    } else {
      if (boundary === 'death') game.state.players[0]!.alive = false;
      else if (boundary === 'newInstance') advanceAbilityInstance(game.state.players[0]!);
      else game.state.players[0]!.role = 'mayor';
      expect(game.snapshot({ kind: 'player', seat: 1 }, owner).grimoire).toBeUndefined();
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(game.pending.filter(decision => decision.kind === 'choose')).toEqual([]);
    expect(game.state.journal.entries.some(entry => entry.event.type === 'ruling.made' && entry.event.role === 'widow' && entry.event.rule === 'freeform')).toBe(false);
    expect(game.state.journal.entries.some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'roleInPlay')).toBe(false);
    expect(game.getStorytellerContext().players.some(player => player.poisoned)).toBe(false);
    await night;
  } finally { game.close(); await night?.catch(() => {}); }
});

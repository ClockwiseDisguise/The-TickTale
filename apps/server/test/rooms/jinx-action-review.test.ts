import { expect, it } from 'vitest';
import type { GameId, RoomId } from '@ticktale/core';
import { createOfficialRegistry } from '@ticktale/characters';
import { createGameSession } from '@ticktale/room';
import { createTestRandom } from '../../../../packages/room/test/test-kit.js';
import { reviewDeclarationForTest } from '../../../../packages/room/test/day-test-helpers.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

const host = { kind: 'storyteller' } as const;
const player = (seat: number) => ({ kind: 'player', seat } as const);
const spectator = { kind: 'spectator' } as const;

async function room(roles: string[], extra: string[] = []) {
  let now = 1000;
  const game = createGameSession({
    roomId: '123456' as RoomId, gameId: 'jinx-review' as GameId, registry: createOfficialRegistry(),
    random: createTestRandom(), now: () => now, deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
  });
  await game.start({
    gameId: game.gameId, script: { roles: [...roles, ...extra], minPlayers: roles.length, maxPlayers: roles.length },
    seats: roles.map((role, index) => ({ role, seat: index + 1 })), options: { spectatorVisibility: 'public' },
  });
  const view = (viewer: Parameters<typeof game.snapshot>[0]) => mapGameSnapshot(game.snapshot(viewer))!;
  const answer = async (kind: 'choose' | 'storyteller', value: unknown) => {
    await expect.poll(() => game.pending[0]?.kind).toBe(kind);
    game.answer(game.pending[0]!.id, value, kind === 'storyteller');
  };
  return { game, view, answer, reveal() { now += 2250; game.tick(); } };
}

it.each([2, 3])('only records the Slayer exception on resolution, target %i', async target => {
  const { game, view, answer, reveal } = await room(['slayer', 'soldier', 'monk', 'assassin', 'lleech']);
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer('choose', [3]);
    await answer('storyteller', { confirmed: true });
    await night;
    await game.dispatch({ type: 'enterDay' }, host);
    const shots = () => game.state.journal.entries.filter(({ event }) =>
      event.type === 'interaction.applied' && event.ruleId === 'lleech-slayer' && event.stage === 'qualifiesDeath');
    const work = game.dispatch({ type: 'publicClaim', intentId: 'shot', claim: { type: 'slayer', target, intentId: 'shot' } }, player(1));
    await expect.poll(() => view(host).declarationReviewDetails?.stage).toBe('review');
    for (const viewer of [player(1), player(5), spectator]) expect(view(viewer).declarationReviewDetails).toBeUndefined();
    const details = view(host).declarationReviewDetails!;
    expect(details.registrationPlan).toBeUndefined();
    if (target === 3) expect(details.reviewEffect).toContain('痢蛭的宿主');
    else expect(details.reviewEffect).toBeUndefined();
    expect(shots()).toHaveLength(0);
    await reviewDeclarationForTest(game);
    await expect.poll(() => view(spectator).declarationPresentation?.stage).toBe('revealing');
    reveal();
    await work;
    expect(shots()).toHaveLength(target === 3 ? 1 : 0);
    expect(game.state.players.filter(p => !p.alive).map(p => p.seat)).toEqual(target === 3 ? [3, 5] : []);
  } finally { game.close(); }
});

it('still offers a meaningful registration for an unrelated Recluse when there is a Lleech host', async () => {
  const { game, view, answer, reveal } = await room(['slayer', 'recluse', 'monk', 'soldier', 'assassin', 'lleech']);
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer('choose', [3]);
    await answer('storyteller', { confirmed: true });
    await night;
    await game.dispatch({ type: 'enterDay' }, host);
    const work = game.dispatch({ type: 'publicClaim', intentId: 'shot', claim: { type: 'slayer', target: 2, intentId: 'shot' } }, player(1));
    await expect.poll(() => view(host).declarationReviewDetails?.stage).toBe('review');
    const details = view(host).declarationReviewDetails!;
    expect(details.reviewEffect).toBeUndefined();
    const query = details.registrationPlan!.queries[0]!;
    expect(query.targetSeat).toBe(2);
    expect(query.candidates.some(candidate => candidate.team === 'demon')).toBe(true);
    expect(view(player(1)).declarationReviewDetails).toBeUndefined();
    await reviewDeclarationForTest(game);
    await expect.poll(() => view(spectator).declarationPresentation?.stage).toBe('revealing');
    reveal();
    await work;
    expect(game.state.players.every(p => p.alive)).toBe(true);
  } finally { game.close(); }
});

it.each(['boomdandy', 'baron'])('privately delivers the new identity after the Plague Doctor chooses %s', async role => {
  const extra = role === 'baron' ? [role, 'saint'] : [role];
  const { game, view, answer } = await room(['plaguedoctor', 'slayer', 'soldier', 'virgin', 'assassin', 'imp'], extra);
  try {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const death = game.dispatch({ type: 'storytellerKill', target: 1 }, host);
    await answer('storyteller', role);
    await expect.poll(() => view(host).decisions[0]?.type).toBe('choosePlayer');
    if (role === 'baron') expect(view(host).decisions[0]).toMatchObject({ min: 0, max: 1 });
    await answer('storyteller', [2]);
    if (role === 'baron') await answer('storyteller', 'saint');
    await death;
    const next = role === 'baron' ? 'saint' : role;
    expect(game.state.players[1]?.role).toBe(next);
    const informed = (seat: number) => view(player(seat)).actionCards?.filter(card =>
      card.content.type === 'information' && card.content.message.type === 'identity' && card.content.message.role === next);
    expect(informed(2)).toHaveLength(1);
    expect(informed(3)).toHaveLength(0);
  } finally { game.close(); }
});

it('keeps each Leviathan choice distinguishable without revealing who is in play', async () => {
  const { game, view, answer } = await room(['farmer', 'ravenkeeper', 'slayer', 'scarlet-woman', 'leviathan'], ['banshee', 'sage']);
  try {
    for (const type of ['enterNight', 'enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    const labels = ['农夫', '报丧女妖', '守鸦人', '贤者'];
    for (let i = 0; i < labels.length; i++) {
      await expect.poll(() => game.pending[0]?.kind).toBe('choose');
      const choice = view(player(5)).decisions[0]!;
      expect(labels).toContain(choice.choiceContext);
      expect(choice.candidates).toEqual([1, 2, 3, 4, 5]);
      expect(choice.reference).toBeUndefined();
      expect(view(player(1)).decisions).toEqual([]);
      await answer('choose', [3]);
      await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
      expect(view(host).decisions[0]?.reference).toMatchObject({ action: 'nightBenefit', targets: [3], matched: false });
      await answer('storyteller', { confirmed: true });
    }
    await night;
    const contexts = view(player(5)).actionCards?.flatMap(card => card.choiceContext ? [card.choiceContext] : []);
    expect(contexts?.sort()).toEqual(labels.sort());
  } finally { game.close(); }
});

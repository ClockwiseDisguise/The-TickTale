import { expect, it } from 'vitest';
import type { AccountId, ChoosePlayerQuestion, GameId, RoomId } from '@ticktale/core';
import { createOfficialRegistry } from '../../characters/src/registry.js';
import { alchemistForcedChoiceKey } from '../../characters/src/interactions/alchemist/ability-policy.js';
import { createGameSession, type GameSession } from '../src/game-session.js';
import { reviewDeclarationForTest } from './day-test-helpers.js';
import { createTestRandom } from './test-kit.js';

const host = { kind: 'storyteller' } as const;
const player = (seat: number) => ({ kind: 'player' as const, seat });
const spectator = { kind: 'spectator' } as const;
const guess = (role: string, text = '4', intentId = 'guess') => ({
  type: 'publicClaim' as const, intentId, claim: { type: 'custom' as const, tag: 'alchemist-' + role, text },
});

async function start(formula: 'spy' | 'widow' | 'wraith', demon = 'imp', poison = 3, source = 'alchemist') {
  const roles = [source, 'virgin', 'fool', formula, demon];
  let now = 1000;
  const game = createGameSession({
    roomId: '123456' as RoomId, gameId: 'alchemist-day' as GameId, registry: createOfficialRegistry(),
    random: createTestRandom(), now: () => now, deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
    members: roles.map((_, index) => ({ accountId: ('p' + (index + 1)) as AccountId, seat: index + 1 })),
    decideStoryteller: async decision => {
      const q = decision.question as { type: string; form?: { type: string } };
      if (q.form?.type === 'bluffs') return ['savant', 'artist', 'juggler'];
      if (q.form?.type === 'confirmation' || q.form?.type === 'grimoire') return { confirmed: true };
      if (q.type === 'choosePlayer') return [{ seat: 2 }];
      return true;
    },
  });
  await game.start({
    gameId: game.gameId, script: { roles: [...roles, formula === 'spy' ? 'widow' : 'spy', 'savant', 'artist', 'juggler'], minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, index) => ({ role, seat: index + 1 })), setupChoices: source === 'alchemist' ? new Map([[1, { ability: formula }]]) : new Map(),
    options: { spectatorVisibility: 'public' },
  });
  game.setStorytellerMode('automated');
  await night(game, seat => {
    expect(seat).toBe(4);
    return [poison];
  });
  await game.dispatch({ type: 'enterDay' }, host);
  return { game, publish: async (actor: number, command: ReturnType<typeof guess>, eligible: boolean) => {
    game.validate(command, player(actor));
    const work = game.dispatch(command, player(actor));
    void work.catch(() => {});
    expect(game.snapshot(host).declarationReviewDetails).toMatchObject({ eligible, ability: command.claim.tag });
    const details = game.snapshot(host).declarationReviewDetails!;
    if (eligible && command.claim.text === '4') expect(details.reviewEffect).toContain(poison === 1 ? '中毒' : '恶魔今晚必须选择');
    else expect(details.reviewEffect).toBeUndefined();
    for (const viewer of [spectator, player(5)]) {
      expect(game.snapshot(viewer).pendingDeclarationReview).toBeUndefined();
      expect(game.snapshot(viewer).declarationReviewDetails).toBeUndefined();
    }
    await reviewDeclarationForTest(game);
    await expect.poll(() => game.snapshot(spectator).declarationPresentation?.stage).toBe('revealing');
    now += 2250;
    game.tick();
    await work;
    expect(game.snapshot(player(actor)).usedDeclarationsToday).toContain(source);
    expect(game.snapshot(spectator).declarationPresentation).toMatchObject({
      claim: command.claim, stage: 'revealed', resultText: '猜测已公开。',
    });
  } };
}

async function night(game: GameSession, answer: (seat: number, candidates: number[], question: ChoosePlayerQuestion) => number[]) {
  let done = false;
  const work = game.dispatch({ type: 'enterNight' }, host).finally(() => { done = true; });
  void work.catch(() => {});
  for (let i = 0; i < 100 && !done; i++) {
    const owner = 'p4' as AccountId;
    expect(game.snapshot(player(1), 'p1' as AccountId).grimoire?.id).toBeUndefined();
    const display = game.snapshot(player(4), owner).grimoire;
    if (display?.id) {
      game.grimoireOperation('open', display.id, player(4), owner);
      game.grimoireOperation('finish', display.id, player(4), owner);
    }
    for (const decision of game.pending) if (decision.kind === 'choose') {
      if (decision.ownerSeat === undefined) throw new Error('选人决策缺少行动座位');
      const q = decision.question as ChoosePlayerQuestion;
      game.answer(decision.id, answer(decision.ownerSeat, q.candidates.map(p => p.seat), q));
    }
    game.tick();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  expect(done, JSON.stringify(game.pending)).toBe(true);
  await work;
}

async function virgin(game: GameSession, nominator = 3) {
  await game.dispatch({ type: 'nominations' }, host);
  await game.dispatch({ type: 'nominate', nominee: 2 }, player(nominator));
  expect(game.snapshot(player(1))).toMatchObject({ dayStage: 'complete', executedToday: true });
}

it.each(['spy', 'widow'] as const)('accepts a public %s guess only after the Virgin execution and forces the Imp that night', async role => {
  const { game, publish } = await start(role);
  try {
    await virgin(game);
    expect(game.state.players[2]?.alive).toBe(role === 'spy'); // The Fool survives unless poisoned by the Widow.
    expect(game.snapshot(player(1)).dayAbilities).toContainEqual(expect.objectContaining({ role: 'alchemist', guessRole: role, remaining: 1 }));
    expect(game.snapshot(player(2)).dayAbilities?.some(item => item.guessRole)).toBe(false);
    expect(game.state.grantedAbilities?.some(gift => gift.seat === 1 && gift.role === role)).not.toBe(true);
    await publish(1, guess(role), true);
    await game.dispatch(guess(role), player(1));
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
    expect(() => game.validate(guess('spy', '2', 'again'), player(1))).toThrow();
    expect(() => game.validate(guess('widow', '2', 'switch'), player(1))).toThrow();
    let choices = 0;
    await night(game, (seat, candidates, question) => {
      expect(seat).toBe(5);
      expect(candidates).toEqual([4]);
      expect(question.requiredSeats).toEqual([4]);
      choices++;
      return [4];
    });
    expect(choices).toBe(1);
    expect(game.state.players[3]!.alive).toBe(false);
    await game.dispatch({ type: 'enterDay' }, host);
    expect(game.state.ruleState?.[alchemistForcedChoiceKey]).toBeFalsy();
    expect(() => game.validate(guess(role, '2', 'tomorrow'), player(1))).toThrow();
  } finally { game.close(); }
});

it('requires a public execution and living players, and closes a skipped opportunity at dusk', async () => {
  const { game } = await start('widow');
  try {
    expect(() => game.validate(guess('widow'), player(1))).toThrow();
    await virgin(game);
    for (const target of ['3', '0', '6', '4.0', '04', '4e0', ' 4', '']) {
      expect(() => game.validate(guess('widow', target), player(1))).toThrow();
    }
    expect(() => game.validate(guess('widow'), player(3))).toThrow();
    expect(game.snapshot(player(1)).usedDeclarationsToday).toEqual([]);
    await night(game, (_, candidates) => {
      expect(candidates).toContain(2);
      return [3];
    });
    await game.dispatch({ type: 'enterDay' }, host);
    expect(() => game.validate(guess('widow'), player(1))).toThrow();
    await game.dispatch({ type: 'nominations' }, host);
    await game.dispatch({ type: 'endNominations' }, host);
    await game.dispatch({ type: 'execute' }, host);
    expect(game.snapshot(player(1))).toMatchObject({ dayStage: 'complete', executedToday: false });
    expect(() => game.validate(guess('widow'), player(1))).toThrow();
  } finally { game.close(); }
});

it('publishes a bluff and a different formula identically, without restricting the Demon', async () => {
  const { game, publish } = await start('spy');
  try {
    await virgin(game);
    await publish(2, guess('spy', '4', 'bluff'), false);
    await publish(1, guess('widow', '4', 'other-formula'), false);
    expect(() => game.validate(guess('spy', '4', 'retry'), player(1))).toThrow();
    expect(game.state.ruleState?.[alchemistForcedChoiceKey]).toBeFalsy();
    await night(game, (_, candidates, question) => {
      expect(candidates).toHaveLength(5);
      expect(question.requiredSeats).toBeUndefined();
      return [2];
    });
  } finally { game.close(); }
});

it('does not bind a correct poisoned guess or disclose a rejected bluff', async () => {
  const { game, publish } = await start('widow', 'imp', 1);
  try {
    await virgin(game);
    const work = game.dispatch(guess('widow', '4', 'declined'), player(2));
    await reviewDeclarationForTest(game, false);
    await work;
    expect(game.snapshot(spectator).declarationPresentation).toBeUndefined();
    expect(game.snapshot(player(2)).usedDeclarationsToday).toEqual(['alchemist']);
    expect(game.state.journal.entries.some(entry => entry.event.type === 'public.claim')).toBe(false);
    await publish(1, guess('widow'), true);
    expect(game.state.ruleState?.[alchemistForcedChoiceKey]).toBeFalsy();
  } finally { game.close(); }
});

it('opens after a normal ballot and frees the second Shabaloth attack after the forced first one', async () => {
  const { game, publish } = await start('spy', 'shabaloth');
  try {
    await game.dispatch({ type: 'nominations' }, host);
    await game.dispatch({ type: 'nominate', nominee: 3 }, player(2));
    const vote = game.dispatch({ type: 'startVote' }, host);
    await expect.poll(() => game.snapshot(host).voting?.id).toBeTruthy();
    const id = game.snapshot(host).voting!.id;
    for (let seat = 1; seat <= 5; seat++) game.setVote(seat, id, true, false);
    for (let index = 0; index < 5; index++) game.advanceVote(id);
    await vote;
    await game.dispatch({ type: 'endNominations' }, host);
    expect(() => game.validate(guess('spy'), player(1))).toThrow();
    await game.dispatch({ type: 'execute' }, host);
    await publish(1, guess('spy'), true);
    const choices: number[][] = [];
    await night(game, (_, candidates, question) => {
      expect(question.requiredSeats).toEqual(choices.length ? undefined : [4]);
      choices.push(candidates);
      return choices.length === 1 ? [4] : [2];
    });
    expect(choices).toEqual([[4], [1, 2, 3, 5]]);
  } finally { game.close(); }
});

it('does not offer charging instead of the required Po attack', async () => {
  const { game, publish } = await start('spy', 'po');
  try {
    await virgin(game);
    await publish(1, guess('spy'), true);
    await night(game, (_, candidates, question) => {
      expect(candidates).toEqual([4]);
      expect(question).toMatchObject({ requiredSeats: [4], count: { min: 1, max: 1 } });
      expect(question.prompt).not.toContain('蓄力');
      expect(() => game.answer(game.pending.find(d => d.ownerSeat === 5)!.id, [])).toThrow();
      return [4];
    });
    expect(game.state.players[3]!.alive).toBe(false);
  } finally { game.close(); }
});

it('requires the guessed player in an Al-Hadikhia group without restricting the other two seats', async () => {
  const { game, publish } = await start('spy', 'alhadikhia');
  let work: Promise<unknown> | undefined;
  try {
    await virgin(game);
    await publish(1, guess('spy'), true);
    work = game.dispatch({ type: 'enterNight' }, host);
    void work.catch(() => {});
    await expect.poll(() => game.pending.find(decision => decision.ownerSeat === 5)?.id).toBeTruthy();
    const choice = game.pending.find(decision => decision.ownerSeat === 5)!;
    expect(choice.question).toMatchObject({ requiredSeats: [4], count: { min: 3, max: 3 } });
    expect((choice.question as ChoosePlayerQuestion).prompt).not.toContain('放弃');
    expect(game.snapshot(player(5)).decisions[0]?.decision.question).toMatchObject({ requiredSeats: [4] });
    for (const viewer of [spectator, player(1), player(4)]) {
      expect(game.snapshot(viewer).decisions).toEqual([]);
    }
    expect(() => game.answer(choice.id, [])).toThrow();
    expect(() => game.answer(choice.id, [1, 2, 3])).toThrow();
    expect(() => game.answer(choice.id, [4, 4, 3])).toThrow();
    game.answer(choice.id, [1, 4, 3]);
    await expect.poll(() => game.pending.some(decision => decision.group && decision.ownerSeat === 1)).toBe(true);
  } finally { game.close(); await work?.catch(() => {}); }
});

it.each(['alchemist', 'magician'])('%s 公开猜中幽魂只限制当夜恶魔，幽魂仅看到醒来座位', async source => {
  const { game, publish } = await start('wraith', 'imp', 3, source);
  try {
    const command = { ...guess('wraith'), claim: { ...guess('wraith').claim, tag: source + '-wraith' } };
    expect(() => game.validate(command, player(1))).toThrow();
    await virgin(game);
    expect(game.snapshot(player(1)).dayAbilities).toContainEqual(expect.objectContaining({ role: source, guessRole: 'wraith', remaining: 1 }));
    await publish(1, command, true);
    expect(() => game.validate({ ...command, intentId: 'again' }, player(1))).toThrow();
    await night(game, (seat, candidates, question) => {
      expect(seat).toBe(5);
      expect(candidates).toEqual([4]);
      expect(question.requiredSeats).toEqual([4]);
      return [4];
    });
    const rules = game.journalPage(host, { afterOffset: 0, epoch: 'initial', limit: 500 }).entries
      .flatMap(({ event }) => event.type === 'interaction.applied' && event.stage === 'requiredPlayerSeats' ? [event.ruleId] : []);
    expect([...new Set(rules)]).toEqual([command.claim.tag]);
    const wakes = (seat: number) => game.journalPage(player(seat), { afterOffset: 0, epoch: 'initial', limit: 500 }).entries
      .flatMap(({ event }) => event.type === 'information.received' && event.actualMessage.type === 'nightWake' ? [event.actualMessage] : []);
    expect(wakes(4)).toContainEqual({ type: 'nightWake', seat: 5 });
    expect(wakes(1)).toEqual([]);
    expect(wakes(2)).toEqual([]);
    expect(game.state.players[3]?.alive).toBe(false);
    await game.dispatch({ type: 'enterDay' }, host);
    expect(game.state.ruleState?.[alchemistForcedChoiceKey]).toBeFalsy();
  } finally { game.close(); }
});

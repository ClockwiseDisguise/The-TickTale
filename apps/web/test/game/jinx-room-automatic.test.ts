import { expect, it } from 'vitest';
import { reviewDeclarationForTest } from '../../../../packages/room/test/day-test-helpers';
import { mapGameSnapshot } from '../../../server/src/application/rooms/view-mapper';
import { host, session } from './jinx-room-fixture';

const yes = { confirmed: true };
const math = (count: number) => ({ type: 'abilityMalfunctionCount' as const, count });
type Room = Awaited<ReturnType<typeof session>>;

function checkMath({ own, game, read }: Room, phase: string, count: number) {
  expect(own(1, phase)).toEqual([{ type: 'information', message: math(count) }]);
  for (const seat of [2, 3, 4, 5, 6]) {
    const view = game.journalPage({ kind: 'player', seat }, { afterOffset: 0, epoch: 'initial', limit: 500 });
    expect(JSON.stringify(view.entries)).not.toMatch(/abilityMalfunctionCount|mathematician-drunk|mathematician-lunatic/);
  }
  const cards = read().groups.flatMap(group => group.cards).filter(card =>
    card.action.information?.messageType === 'abilityMalfunctionCount' && card.action.information.phaseKey === phase);
  expect(cards).toHaveLength(1);
  expect(cards[0]?.action.information?.value).toBe(count);
  expect(JSON.stringify(mapGameSnapshot(game.snapshot({ kind: 'player', seat: 1 }))!.actionCards))
    .not.toMatch(/mathematician-drunk|mathematician-lunatic|storytellerDetails|uncertainty/);
  expect(read().log.join('')).toContain('数学家');
  expect(game.pending).toHaveLength(0);
}

it.each([0, 1])('酒鬼认知共情者收到 %i，只裁定共情者消息，数学家自动收到失常数', async count => {
  const room = await session(['mathematician', 'drunk', 'soldier', 'slayer', 'goblin', 'imp'], ['empath'],
    new Map([[2, { disguise: 'empath' }]]));
  const { game, next, answer } = room;
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    await next();
    const plan = mapGameSnapshot(game.snapshot(host))!.decisions[0]!.informationPlan!.plan;
    const option = plan.options.find(o => o.message.type === 'evilNeighborCount' && o.message.count === count)!;
    await answer({ planId: plan.id, revision: plan.revision, optionId: option.id });
    await night;
    checkMath(room, 'N1', count);
    expect(room.read().groups.flatMap(g => g.cards).find(c => c.action.roleId === 'Mathematician')?.action.cardReference)
      .toMatchObject({ truth: math(count), candidates: count ? [2] : [], uncertainty: [] });
  } finally { game.close(); }
});

it.each([
  { minion: 'goblin', demon: 'vortox', policy: 'false' },
  { minion: 'poisoner', demon: 'imp', policy: 'unrestricted' },
])('数学家受 $minion 或 $demon 影响时只选实际告知，不能修改核定结果', async ({ minion, demon, policy }) => {
  const room = await session(['mathematician', 'drunk', 'soldier', 'slayer', minion, demon], ['empath'],
    new Map([[2, { disguise: 'empath' }]]));
  const { game, next, answer } = room;
  try {
    const night = game.dispatch({ type: 'enterNight' }, host);
    if (minion === 'poisoner') { await answer([1]); await answer(yes); }
    await next();
    const plan = mapGameSnapshot(game.snapshot(host))!.decisions[0]!.informationPlan!.plan;
    const option = plan.options.find(o => o.message.type === 'evilNeighborCount' && o.message.count === 1)!;
    await answer({ planId: plan.id, revision: plan.revision, optionId: option.id });
    await next();
    expect(mapGameSnapshot(game.snapshot(host))!.decisions[0]!.subjectiveInformation)
      .toMatchObject({ policy, defaultReference: math(1), references: [math(1)], messages: expect.arrayContaining([math(0)]) });
    await answer({ reference: math(1), message: math(0) });
    await night;
    checkMath(room, 'N1', 0);
  } finally { game.close(); }
});

it.each([3, 4])('疯子选择 %i 号，小恶魔选 3 号，按声明自动比较', async target => {
  const room = await session(['mathematician', 'lunatic', 'slayer', 'soldier', 'goblin', 'imp'], [],
    new Map([[2, { disguise: 'imp' }]]));
  const { game, answer } = room;
  try {
    const first = game.dispatch({ type: 'enterNight' }, host);
    await answer({ reference: math(0), message: math(0) });
    await first;
    for (const type of ['enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    for (const step of [[target], yes, [3], yes]) await answer(step);
    await night;
    checkMath(room, 'N2', target === 3 ? 0 : 1);
  } finally { game.close(); }
});

it('疯子模拟奥赫只选了角色，缺少具体攻击座位时留给说书人核对', async () => {
  const room = await session(['mathematician', 'lunatic', 'slayer', 'soldier', 'goblin', 'imp'], ['ojo'],
    new Map([[2, { disguise: 'ojo' }]]));
  const { game, next, answer } = room;
  try {
    const first = game.dispatch({ type: 'enterNight' }, host);
    await answer({ reference: math(0), message: math(0) });
    await first;
    for (const type of ['enterDay', 'endDay'] as const) await game.dispatch({ type }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    for (const step of ['slayer', yes, [3], yes]) await answer(step);
    await next();
    const decision = mapGameSnapshot(game.snapshot(host))!.decisions[0]!;
    expect(decision.subjectiveInformation!.references.length).toBeGreaterThan(1);
    expect(decision.reference).toMatchObject({ uncertainty: [expect.objectContaining({ seat: 2, certainty: 'assisted' })] });
    await answer({ reference: math(1), message: math(1) });
    await night;
    checkMath(room, 'N2', 1);
  } finally { game.close(); }
});

it.each(['imp', 'vortox'])('杂耍艺人死于贞洁者处决，食人族当夜收到一次计数，恶魔为 %s', async demon => {
  let clock = 1000;
  const { game, own, answer, read, next } = await session(['cannibal', 'juggler', 'virgin', 'goblin', demon], [],
    undefined, undefined, () => clock);
  const actor = { kind: 'player' as const, seat: 2 };
  try {
    for (const type of ['enterNight', 'enterDay'] as const) await game.dispatch({ type }, host);
    const claim = game.dispatch({ type: 'publicClaim', intentId: 'juggle', claim: { type: 'roleGuess', guesses: [
      { target: { seat: 3, alive: true }, role: 'virgin' }, { target: { seat: 4, alive: true }, role: demon },
    ] } }, actor);
    await reviewDeclarationForTest(game);
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    clock += 2250;
    game.tick();
    await claim;
    await game.dispatch({ type: 'nominations' }, host);
    const nomination = game.dispatch({ type: 'nominate', nominee: 3 }, actor);
    await answer(yes);
    await answer(yes);
    await nomination;
    expect(game.state.players[1]!.alive).toBe(false);
    await game.dispatch({ type: 'endDay' }, host);
    const night = game.dispatch({ type: 'enterNight' }, host);
    await answer([4]);
    await answer(yes);
    if (demon === 'vortox') {
      await next();
      const plan = mapGameSnapshot(game.snapshot(host))!.decisions[0]!.informationPlan!.plan;
      expect(plan.options.map(o => o.message)).not.toContainEqual({ type: 'jugglerCount', count: 1 });
      const option = plan.options.find(o => o.message.type === 'jugglerCount' && o.message.count === 0)!;
      await answer({ planId: plan.id, revision: plan.revision, optionId: option.id });
    }
    await night;
    expect(game.pending).toHaveLength(0);
    expect(own(1, 'N2')).toEqual([{ type: 'information', message: { type: 'jugglerCount', count: demon === 'imp' ? 1 : 0 } }]);
    for (const seat of [2, 3, 4, 5]) expect(JSON.stringify(own(seat, 'N2'))).not.toContain('jugglerCount');
    expect(read().log.join('')).toMatch(demon === 'imp' ? /食人族.*猜.*1/ : /食人族.*猜.*0/);
  } finally { game.close(); }
});

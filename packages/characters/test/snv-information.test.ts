import { describe, expect, it } from 'vitest';
import { gameInformationSchema, type CharacterPlugin, type GameInformation, type NightContext, type StorytellerQuestion } from '@ticktale/core';
import { confirmationFixtureAnswer } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry } from '../src/registry.js';
import { dreamer } from '../src/townsfolk/dreamer.js';
import { mathematician } from '../src/townsfolk/mathematician.js';
import { flowergirl } from '../src/townsfolk/flower-girl.js';
import { towncrier } from '../src/townsfolk/town-crier.js';
import { seamstress } from '../src/townsfolk/seamstress.js';
import { juggler } from '../src/townsfolk/juggler.js';
import { artist } from '../src/townsfolk/artist.js';
import { savant } from '../src/townsfolk/savant.js';
import { sage } from '../src/townsfolk/sage.js';
import { renderInformation } from '../src/reference.js';
import { fixtureInformationPlanAnswer } from './effect-fixture.js';

const roles: Record<string, CharacterPlugin> = { dreamer, mathematician, flowergirl, towncrier, seamstress, juggler, artist, savant, sage };
async function role(id: string): Promise<CharacterPlugin> {
  const plugin = roles[id];
  expect(plugin, `${id} supplies its official ability`).toBeDefined();
  return plugin!;
}
async function harness(id: string, answers: unknown[] = [], day = 1) {
  const plugin = await role(id);
  const state = testState('night', day, [testPlayer(1, { role: id }), testPlayer(2, { role: 'monk' }), testPlayer(3, { role: 'imp', alignment: 'evil' }), testPlayer(4, { role: 'poisoner', alignment: 'evil' }), testPlayer(5, { role: 'recluse', alive: false })]);
  const registry = createCharacterRegistry([plugin, { id: 'monk', team: 'townsfolk', hooks: {} }, { id: 'imp', team: 'demon', hooks: {} }, { id: 'poisoner', team: 'minion', hooks: {} }, { id: 'recluse', team: 'outsider', hooks: {} }]);
  const host = createTestHost(state, registry);
  const questions: StorytellerQuestion[] = [];
  const context = (): NightContext => {
    const ctx = host.factory.buildNightContext({ owner: state.players[0]!, role: id, nightNumber: state.dayNumber + 1, night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
    return { ...ctx, storyteller: { async decide(question: StorytellerQuestion) {
      questions.push(question);
      const fixture = confirmationFixtureAnswer(question);
      if (fixture) return fixture.answer;
      const answer = answers.shift();
      if (question.type === 'freeform') return question.schema.parse(fixtureInformationPlanAnswer(question, answer) ?? answer);
      if (question.type === 'choosePlayer') return (answer as number[]).map(seat => question.candidates.find(player => player.seat === seat)!);
      if (question.type === 'chooseRole') return question.candidates.find(candidate => candidate.id === answer);
      return answer;
    } } } as NightContext;
  };
  const received = (): GameInformation[] => state.journal.entries.flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : []);
  const poison = () => host.factory.buildContext(state.players[0]!).update(draft => { draft.effects.create({ target: 1, kind: 'poisoned' }); });
  return { plugin, state, host, registry, questions, context, received, poison, answers };
}

describe('Sects & Violets information', () => {
  it('renders every new receipt in player-facing language', () => {
    const messages: GameInformation[] = [
      { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'monk', evilRole: 'imp' },
      { type: 'abilityMalfunctionCount', count: 2 }, { type: 'demonVoted', yes: true }, { type: 'minionNominated', yes: false },
      { type: 'sameAlignment', players: [{ seat: 2 }, { seat: 3 }], yes: false },
      { type: 'artistAnswer', question: '恶魔在偶数座位吗？', answer: 'unknown' },
      { type: 'savantStatements', statements: ['2号是善良的', '3号是善良的'] },
      { type: 'jugglerCount', count: 5 }, { type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] },
      { type: 'madness', source: 'cerenovus', role: 'monk', untilDawn: 2 },
    ];
    for (const message of messages) expect(renderInformation(message)).toBeTypeOf('string');
  });
  it.each([
    { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'monk', evilRole: 'imp' },
    { type: 'abilityMalfunctionCount', count: 2 }, { type: 'demonVoted', yes: true }, { type: 'minionNominated', yes: false },
    { type: 'sameAlignment', players: [{ seat: 2 }, { seat: 3 }], yes: false },
    { type: 'artistAnswer', question: '恶魔在偶数座位吗？', answer: 'unknown' },
    { type: 'savantStatements', statements: ['2号是善良的', '3号是善良的'] },
    { type: 'jugglerCount', count: 5 }, { type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] },
  ])('validates typed $type receipts', message => { expect(gameInformationSchema.safeParse(message).success).toBe(true); });

  it('Dreamer chooses others including dead players, and reveals one good and one evil role with the true role', async () => {
    const h = await harness('dreamer', [{ type: 'dreamerRoles', player: { seat: 5 }, goodRole: 'recluse', evilRole: 'imp' }]);
    const ctx = h.context();
    await h.plugin.hooks.onNight!({ ...ctx, choose: { ...ctx.choose, player: async options => {
      expect(options.candidates.map(player => player.seat)).toEqual([2, 3, 4, 5]);
      return { seat: 5, alive: false };
    } } } as NightContext);
    expect(h.received()).toEqual([{ type: 'dreamerRoles', player: { seat: 5 }, goodRole: 'recluse', evilRole: 'imp' }]);
  });
  it('Dreamer rejects a healthy pair lacking the queried role and enforces false Vortox pairs', async () => {
    const message = { type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'recluse', evilRole: 'imp' };
    const h = await harness('dreamer', [message, message]);
    const ctx = h.context();
    const selected = { ...ctx, choose: { ...ctx.choose, player: async () => ({ seat: 2, alive: true }) } } as NightContext;
    await expect(h.plugin.hooks.onNight!(selected)).rejects.toThrow();
    await h.plugin.hooks.onNight!({ ...selected, informationPolicy: { falseTownsfolk: true } } as NightContext);
    expect(h.received()).toEqual([{ type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'recluse', evilRole: 'imp' }]);
  });
  it('Dreamer excludes Travelers and rejects roles outside the script even while poisoned', async () => {
    const h = await harness('dreamer', [{ type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'not-in-script', evilRole: 'imp' }]);
    h.registry.register({ id: 'traveler', team: 'traveler', hooks: {} });
    h.state.players.push(testPlayer(6, { role: 'traveler' })); await h.poison();
    const ctx = h.context();
    await expect(h.plugin.hooks.onNight!({ ...ctx, choose: { ...ctx.choose, player: async options => {
      expect(options.candidates.map(player => player.seat)).toEqual([2, 3, 4, 5]); return { seat: 2, alive: true };
    } } } as NightContext)).rejects.toThrow();
  });
  it('Flowergirl remembers a Demon voter even after their role changes', async () => {
    const h = await harness('flowergirl');
    h.state.phase = 'day';
    await h.plugin.hooks.onDawn!(h.context(), {});
    await h.plugin.hooks.onVoteResult!(h.context(), { nominator: { seat: 2, alive: true }, nominee: { seat: 4, alive: true }, ballots: [{ voter: { seat: 3, alive: true }, votes: 0 }], votes: 0, threshold: 3, result: 'rejected', tied: false, invalidated: true });
    h.state.players[2]!.role = 'monk';
    h.state.phase = 'night';
    await h.plugin.hooks.onNight!(h.context());
    expect(h.received()).toEqual([{ type: 'demonVoted', yes: true }]);
  });
  it('Town Crier counts the nominating Minion, not the nominee, and resets each dawn', async () => {
    const h = await harness('towncrier');
    h.state.phase = 'day';
    await h.plugin.hooks.onDawn!(h.context(), {});
    await h.plugin.hooks.onNomination!(h.context(), { nominator: { seat: 4, alive: true }, nominee: { seat: 2, alive: true } });
    h.state.players[3]!.role = 'monk';
    h.state.phase = 'night';
    await h.plugin.hooks.onNight!(h.context());
    h.state.phase = 'day'; h.state.dayNumber = 2;
    await h.plugin.hooks.onDawn!(h.context(), {});
    h.state.phase = 'night';
    await h.plugin.hooks.onNight!(h.context());
    expect(h.received()).toEqual([{ type: 'minionNominated', yes: true }, { type: 'minionNominated', yes: false }]);
  });
  it('Flowergirl can use votes made before acquiring the ability, preserving the historical Demon', async () => {
    const h = await harness('flowergirl'); const ctx = h.context();
    await h.plugin.hooks.onNight!({ ...ctx, history: { ...ctx.history, votes: [{ day: 1, phase: 'day', seats: [3], roles: ['imp'], teams: ['demon'] }] } } as NightContext);
    expect(h.received()).toEqual([{ type: 'demonVoted', yes: true }]);
  });
  it('Town Crier respects a Minion registering as Townsfolk at nomination time', async () => {
    const h = await harness('towncrier'); h.state.phase = 'day';
    await h.plugin.hooks.onDawn!(h.context(), {}); const ctx = h.context();
    await h.plugin.hooks.onNomination!({ ...ctx, registration: { ...ctx.registration, identity: async target => ({ seat: target.seat, role: 'monk', team: 'townsfolk', alignment: 'good' }) } }, { nominator: { seat: 4, alive: true }, nominee: { seat: 2, alive: true } });
    h.state.phase = 'night';
    const night = h.context();
    await h.plugin.hooks.onNight!({ ...night, history: { ...night.history, nominations: [{ day: 1, phase: 'day', seat: 4, role: 'poisoner', team: 'minion' }] } } as NightContext);
    expect(h.received()).toEqual([{ type: 'minionNominated', yes: false }]);
  });
  it('Seamstress may pass, then chooses two other players once, including the dead', async () => {
    const h = await harness('seamstress');
    const ctx = h.context();
    let picks = 0;
    const context = () => ({ ...h.context(), choose: { ...ctx.choose, players: async options => {
      expect(options.candidates.map(player => player.seat)).toEqual([2, 3, 4, 5]);
      picks++;
      return picks === 1 ? undefined : [{ seat: 2, alive: true }, { seat: 5, alive: false }];
    } } } as NightContext);
    await h.plugin.hooks.onNight!(context());
    expect(h.received()).toEqual([]);
    await h.plugin.hooks.onNight!(context());
    await h.plugin.hooks.onNight!(context());
    expect(picks).toBe(2);
    expect(h.received()).toEqual([{ type: 'sameAlignment', players: [{ seat: 2 }, { seat: 5 }], yes: true }]);
  });
  it('Seamstress poisoning permits false information but still consumes the once-per-game use', async () => {
    const h = await harness('seamstress', [{ type: 'sameAlignment', players: [{ seat: 2 }, { seat: 5 }], yes: false }]); await h.poison();
    const ctx = h.context();
    const selected = { ...ctx, choose: { ...ctx.choose, players: async () => [{ seat: 2, alive: true }, { seat: 5, alive: false }] } } as NightContext;
    await h.plugin.hooks.onNight!(selected);
    expect(h.received()).toEqual([{ type: 'sameAlignment', players: [{ seat: 2 }, { seat: 5 }], yes: false }]);
    expect(h.host.pluginStates.get(1)?.usesRemaining?.seamstress).toBe(0);
  });
  it('Juggler accumulates at most five guesses in the first day, checks at claim time, and reports once', async () => {
    const h = await harness('juggler'); h.state.phase = 'day';
    await h.plugin.hooks.onDawn!(h.context(), {});
    const claim = (guesses: { target: { seat: number; alive: boolean }; role: string }[]) => h.plugin.hooks.onPublicClaim!(h.context(), { player: { seat: 1, alive: true }, claim: { type: 'roleGuess', guesses } });
    await claim([{ target: { seat: 2, alive: true }, role: 'monk' }, { target: { seat: 3, alive: true }, role: 'monk' }]);
    await claim(Array.from({ length: 5 }, () => ({ target: { seat: 4, alive: true }, role: 'poisoner' })));
    h.state.players[1]!.role = 'imp';
    h.state.phase = 'night';
    await h.plugin.hooks.onNight!(h.context()); await h.plugin.hooks.onNight!(h.context());
    expect(h.received()).toEqual([{ type: 'jugglerCount', count: 4 }]);
    h.state.dayNumber = 2; h.state.phase = 'day';
    await h.plugin.hooks.onDawn!(h.context(), {}); await claim([{ target: { seat: 4, alive: true }, role: 'poisoner' }]);
    h.state.phase = 'night'; await h.plugin.hooks.onNight!(h.context());
    expect(h.received()).toHaveLength(1);
  });
  it('Artist answers a private question once in daytime without publishing the question', async () => {
    const answer = { type: 'artistAnswer', question: '3号是恶魔吗？', answer: 'yes' };
    const h = await harness('artist', [{ reference: answer, message: answer }]); h.state.phase = 'day';
    const event = { player: { seat: 1, alive: true }, request: { type: 'artist' as const, question: '3号是恶魔吗？' } };
    await h.plugin.hooks.onPrivateVisit!(h.context(), event); await h.plugin.hooks.onPrivateVisit!(h.context(), event);
    expect(h.received()).toEqual([{ type: 'artistAnswer', question: '3号是恶魔吗？', answer: 'yes' }]);
    expect(h.state.journal.entries.some(entry => entry.audience.kind === 'public')).toBe(false);
    expect(h.questions).toHaveLength(1);
    expect(h.questions[0]).toMatchObject({ form: { type: 'subjectiveInformation', policy: 'truthful' } });
  });
  it('Artist honors forced false information and rejects private visits outside daytime', async () => {
    const question = '3号是恶魔吗？';
    const h = await harness('artist', [{ reference: { type: 'artistAnswer', question, answer: 'yes' }, message: { type: 'artistAnswer', question, answer: 'no' } }]);
    const event = { player: { seat: 1, alive: true }, request: { type: 'artist' as const, question } };
    await h.plugin.hooks.onPrivateVisit!(h.context(), event); expect(h.questions).toEqual([]);
    h.state.phase = 'day'; const ctx = h.context();
    await h.plugin.hooks.onPrivateVisit!({ ...ctx, informationPolicy: { falseTownsfolk: true } }, event);
    expect(h.received()).toEqual([{ type: 'artistAnswer', question, answer: 'no' }]);
  });
  it('Savant gives exactly two private statements once a day and renews next day', async () => {
    const message = { type: 'savantStatements', statements: ['2号是善良的', '3号是善良的'] };
    const h = await harness('savant', [{ ...message, truths: [true, false] }, { ...message, truths: [true, false] }]); h.state.phase = 'day';
    const event = { player: { seat: 1, alive: true }, request: { type: 'savant' as const } };
    await h.plugin.hooks.onPrivateVisit!(h.context(), event); await h.plugin.hooks.onPrivateVisit!(h.context(), event);
    h.state.dayNumber = 2; await h.plugin.hooks.onPrivateVisit!(h.context(), event);
    expect(h.received()).toEqual([message, message]);
  });
  it('Savant enforces truthful attestation constraints and strips annotations from receipts', async () => {
    const message = { type: 'savantStatements', statements: ['第一条', '第二条'] };
    const h = await harness('savant', [{ ...message, truths: [true, true] }, { ...message, truths: [true, false] }, { ...message, truths: [false, false] }]); h.state.phase = 'day';
    const event = { player: { seat: 1, alive: true }, request: { type: 'savant' as const } };
    await expect(h.plugin.hooks.onPrivateVisit!(h.context(), event)).rejects.toThrow();
    const forced = () => ({ ...h.context(), informationPolicy: { falseTownsfolk: true } });
    await expect(h.plugin.hooks.onPrivateVisit!(forced(), event)).rejects.toThrow();
    await h.plugin.hooks.onPrivateVisit!(forced(), event);
    expect(h.received()).toEqual([message]);
    expect(JSON.stringify(h.received())).not.toContain('truths');
    expect(h.state.journal.entries.find(entry => entry.event.type === 'information.rulingRecorded')).toMatchObject({
      audience: { kind: 'truth' }, event: { policy: 'bothFalse', reference: { truths: [false, false] } },
    });
  });
  it('Sage triggers only from Demon ability death and offers a pair containing that specific killer', async () => {
    const h = await harness('sage', [{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] }]);
    await h.plugin.hooks.onDeath!(h.context(), { player: { seat: 1, alive: false }, sourceSeat: 3, phase: 'night', tags: [] });
    expect(h.received()).toEqual([]);
    await h.plugin.hooks.onDeath!(h.context(), { player: { seat: 1, alive: false }, sourceSeat: 3, phase: 'night', tags: ['demon-ability'] });
    expect(h.received()).toEqual([{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] }]);
  });
  it('Sage killed by a Demon during the day receives information that night', async () => {
    const h = await harness('sage', [{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] }]);
    h.state.phase = 'day'; h.state.players[0]!.alive = false;
    await h.plugin.hooks.onDeath!(h.context(), { player: { seat: 1, alive: false }, sourceSeat: 3, phase: 'day', tags: ['demon-ability'] });
    expect(h.received()).toEqual([]);
    h.state.phase = 'night';
    const plans = h.plugin.hooks.onNightSchedule!({ self: h.context().self, players: h.context().players, state: h.context().state, ability: h.context().ability, nightNumber: 2 });
    expect(plans).toHaveLength(1);
    await plans![0]!.action(h.context());
    expect(h.received()).toEqual([{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] }]);
  });
  it('Sage under Vortox cannot name the actual killing Demon in either slot', async () => {
    const h = await harness('sage', [{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 3 }] }, { type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 4 }] }]);
    const event = { player: { seat: 1, alive: false }, sourceSeat: 3, phase: 'night' as const, tags: ['demon-ability' as const] };
    const context = () => ({ ...h.context(), informationPolicy: { falseTownsfolk: true } });
    await expect(h.plugin.hooks.onDeath!(context(), event)).rejects.toThrow();
    await h.plugin.hooks.onDeath!(context(), event);
    expect(h.received()).toEqual([{ type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: 4 }] }]);
  });
  it('Mathematician counts distinct malformed outputs, excludes own ability and correct impaired information', async () => {
    const h = await harness('mathematician', [{ reference: { type: 'abilityMalfunctionCount', count: 1 }, message: { type: 'abilityMalfunctionCount', count: 1 } }]);
    const bad = { day: 1, phase: 'night', actor: 2, role: 'empath', mode: 'actual', outcome: 'ineffective', reason: 'impaired', referenceMessage: { type: 'evilNeighborCount', count: 0 }, actualMessage: { type: 'evilNeighborCount', count: 1 } };
    const ctx = h.context();
    await h.plugin.hooks.onNight!({ ...ctx, history: { ...ctx.history, resolutions: [bad, bad, { ...bad, actor: 1 }, { ...bad, actor: 4, actualMessage: bad.referenceMessage }] } } as unknown as NightContext);
    expect(h.received()).toEqual([{ type: 'abilityMalfunctionCount', count: 1 }]);
    expect(h.questions.find(question => question.type === 'freeform')?.reference).toMatchObject({ candidates: [2] });
  });
  it('Mathematician Vortox excludes the ruled reference rather than its initial suggestion in one submission', async () => {
    const h = await harness('mathematician', [{ reference: { type: 'abilityMalfunctionCount', count: 2 }, message: { type: 'abilityMalfunctionCount', count: 0 } }]);
    const ctx = h.context();
    await h.plugin.hooks.onNight!({ ...ctx, informationPolicy: { falseTownsfolk: true } });
    expect(h.questions).toHaveLength(1);
    expect(h.received()).toEqual([{ type: 'abilityMalfunctionCount', count: 0 }]);
    expect(h.context().history.resolutions.at(-1)).toMatchObject({ referenceMessage: { count: 2 }, actualMessage: { count: 0 }, reason: 'vortox' });
  });
  it.each([
    ['flowergirl', 'flowergirl', { day: 1, demonVoted: true }],
    ['towncrier', 'towncrier', { day: 1, minionNominated: true }],
    ['juggler', 'juggler', { firstDay: 1, correct: 3, guesses: 5, learned: true }],
    ['savant', 'savantDay', 1], ['sage', 'sagePending', 3],
  ])('%s forgets its private record when the role is lost and later reacquired', async (id, key, value) => {
    const h = await harness(id as string);
    await h.host.factory.buildContext(h.state.players[0]!).update(draft => { draft.state[key as string] = value; });
    expect(h.plugin.hooks.onAbilityLost).toBeTypeOf('function');
    await h.plugin.hooks.onAbilityLost!(h.context(), { reason: 'roleChange' });
    expect(h.host.pluginStates.get(1)?.[key as string]).toBeUndefined();
  });
  it('Sage preserves a pending daytime Demon death through the death ability-loss notification', async () => {
    const h = await harness('sage'); h.state.phase = 'day'; h.state.players[0]!.alive = false;
    await h.plugin.hooks.onDeath!(h.context(), { player: { seat: 1, alive: false }, phase: 'day', sourceSeat: 3, tags: ['demon-ability'] });
    await h.plugin.hooks.onAbilityLost!(h.context(), { reason: 'death' });
    expect(h.host.pluginStates.get(1)?.sagePending).toBe(3);
  });
  it.each([
    ['juggler', 'juggler', { firstDay: 1, correct: 3, guesses: 5, learned: true }],
    ['savant', 'savantDay', 1], ['sage', 'sagePending', 3],
  ])('%s starts a fresh ability cycle after real resurrection', async (id, key, value) => {
    const h = await harness(id as string);
    await h.host.factory.buildContext(h.state.players[0]!).update(draft => { draft.state[key as string] = value; });
    h.state.players[0]!.alive = false;
    await h.host.factory.buildContext(h.state.players[3]!).revive({ seat: 1, alive: false });
    expect(h.host.pluginStates.get(1)?.[key as string]).toBeUndefined();
  });
});

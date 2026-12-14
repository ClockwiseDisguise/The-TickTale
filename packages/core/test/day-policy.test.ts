import { expect, it } from 'vitest';
import { createDecisionGateway, createGameEngine, createGameLoop, recordGameEvent } from '../src/index.js';
import type { CharacterPlugin, GameId, PendingDecision } from '../src/index.js';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { impair } from './effect-fixture.js';

const quota = { allowWhileDead: true, maxNominationsPerDay: 2, maxNominationsPerGame: 3, maxVotesPerNomination: 2, consumeDeadVote: false };
const permit: CharacterPlugin = {
  id: 'permit', team: 'townsfolk', actsWhileDead: true,
  dayAbilities: { publicPolicy: ({ seat, entries }) => entries.some(e => e.event.type === 'ability.announced' && e.event.text === 'Permit ' + seat) ? quota : undefined },
  hooks: { passive: { dayPolicy: (ctx, target) => !ctx.ability.impaired && target.seat === ctx.self.seat ? quota : undefined } },
};

function setup(onVote: (decision: PendingDecision) => unknown = () => undefined, extra?: CharacterPlugin) {
  const registry = makeRegistry([permit, ...(extra ? [extra] : []), { id: 'finalist', team: 'demon', hooks: {} }]);
  const state = testState('day', 1, [testPlayer(1, { role: 'permit', alive: false, votes: 0 }), testPlayer(2),
    testPlayer(3, extra ? { role: extra.id } : {}), testPlayer(4), testPlayer(5, { role: 'finalist', alignment: 'evil' })]);
  const gateway = createDecisionGateway({ onOpened: d => queueMicrotask(() => {
    if (d.kind === 'storyteller') { gateway.answer(d.id, {confirmed: true}); return; }
    const answer = onVote(d);
    if (answer === undefined) gateway.abandon(d.id);
    else gateway.answer(d.id, answer);
  }) });
  const host = createTestHost(state, registry, gateway);
  const loop = createGameLoop({ state, registry, gateway, contexts: host.factory, deathResolver: host.deathResolver });
  recordGameEvent(state, { audience: {kind: 'public'}, event: {type: 'life.announced', seat: 1, alive: false} });
  return { state, host, loop, gateway, registry,
    announce: (seat: number) => recordGameEvent(state, { audience: {kind: 'public'}, event: {type: 'ability.announced', text: 'Permit ' + seat} }),
    nominate: (nominator: number, nominee: number) => loop.nominate({nominator, nominee}) };
}

it('requires a public activation for exceptional attempts and tracks distinct daily and whole-game quotas', async () => {
  const h = setup();
  expect(() => h.loop.assertCanAttemptNomination({nominator: 1, nominee: 2})).toThrow(/dead/);
  h.announce(1);
  await h.nominate(1, 2);
  await h.nominate(1, 3);
  await expect(h.nominate(1, 4)).rejects.toThrow(/today/);
  await h.loop.endDay();
  await h.loop.enterNight();
  await h.loop.enterDay();
  await h.nominate(1, 4);
  await expect(h.nominate(1, 2)).rejects.toThrow(/game/);
});

it('accepts numeric ballots, preserves a raw ballot through reweighting and executes only after a settled tally', async () => {
  const seen: unknown[] = [];
  const judge: CharacterPlugin = { id: 'reviewer', team: 'townsfolk', hooks: {
    passive: { voteSettlement: (_ctx, draft) => { for (const b of draft.ballots) b.votes = 0; return false; } },
    onPostVote: async (_ctx, event) => {
      seen.push({ raw: event.rawBallots.map(b => [b.voter.seat, b.votes]), settled: event.ballots.map(b => [b.voter.seat, b.votes]) });
      return { immediateExecution: event.nominee };
    },
  } };
  const h = setup(d => d.ownerSeat === 1 ? {votes: 2} : {votes: 0}, judge);
  h.state.players[0]!.votes = 1;
  h.announce(1);
  await h.loop.acceptNomination({nominator: 2, nominee: 4});
  const result = await h.loop.startVote(h.state.dayState.acceptedNomination!.token);
  expect(seen).toEqual([{ raw: [[5, 0], [1, 2], [2, 0], [3, 0], [4, 0]], settled: [[1, 0]] }]);
  expect(h.state.players[0]!.votes).toBe(1);
  expect(h.state.players[3]!.alive).toBe(false);
  expect(h.state.dayState.nominations).toEqual([{nominator: 2, nominee: 4, votes: 0, result: 'rejected'}]);
  expect(result.result.checkpoints.map(c => c.trigger)).toEqual(['execution']);
});

it('checks nomination validity after granted vote adjustments and preserves the original hand', async () => {
  const observed: number[] = [];
  const h = setup(d => d.ownerSeat === 2 || d.ownerSeat === 5 ? 'inFavor' : undefined, {
    id: 'judge', team: 'townsfolk', hooks: {
      passive: {voteInvalidation: (_ctx, ballots) => {
        const adjusted = ballots.find(b => b.voter.seat === 2)!;
        observed.push(adjusted.votes);
        return adjusted.votes === 0;
      }},
      onPostVote: async (_ctx, event) => {
        observed.push(event.rawBallots.find(b => b.voter.seat === 2)!.votes);
      },
    },
  });
  h.registry.register({id: 'weigher', team: 'townsfolk', hooks: {passive: {
    voteSettlement: (ctx, draft) => {
      draft.ballots.find(b => b.voter.seat === ctx.self.seat)!.votes = 0;
      return false;
    },
  }}});
  await h.host.factory.buildContext(h.state.players[3]!).grantAbility!({seat: 2, role: 'weigher'});
  const {outcome} = await h.nominate(3, 4);
  expect(outcome).toMatchObject({votes: 0, invalidated: true, result: 'rejected'});
  expect(observed).toEqual([0, 1]);
  expect(h.state.dayState.pendingExecution).toBeNull();
});

it('uses actual granted policies until silenced while public availability stays the same', async () => {
  const h = setup();
  const ctx = h.host.factory.buildContext(h.state.players[2]!);
  await ctx.grantAbility!({seat: 2, role: 'permit', impairmentMode: 'owner'});
  h.announce(2);
  await h.nominate(2, 3);
  await ctx.silenceAbility({seat: 2, alive: true});
  expect(() => h.loop.assertCanAttemptNomination({nominator: 2, nominee: 4})).not.toThrow();
  await h.loop.acceptNomination({nominator: 2, nominee: 4});
  const {outcome} = await h.loop.startVote(h.state.dayState.acceptedNomination!.token);
  expect(outcome).toMatchObject({invalidated: false, result: 'rejected'});
  await ctx.releaseSilencedAbilities();
  expect(h.state.journal.entries.filter(e => e.event.type === 'nomination.made')).toHaveLength(2);
});

it('rejects out-of-range, fractional, and negative ballot counts without sealing the decision', async () => {
  const invalid: unknown[] = [{votes: 3}, {votes: 0.5}, {votes: -1}];
  const h = setup(d => {
    if (d.ownerSeat !== 1) return undefined;
    for (const answer of invalid) expect(() => h.gateway.answer(d.id, answer)).toThrow();
    return {votes: 2};
  });
  h.announce(1);
  const { outcome } = await h.nominate(3, 2);
  expect(outcome.votes).toBe(2);
});

it('charges an accepted quota before the ballot and retains it when a nomination hook interrupts', async () => {
  const h = setup(undefined, {
    id: 'closer', team: 'townsfolk', hooks: { onNomination: async (_ctx, event) =>
      event.nominee.seat === 4 ? { immediateExecution: event.nominee } : undefined },
  });
  h.announce(1);
  await h.loop.acceptNomination({nominator: 1, nominee: 2});
  expect(h.state.nominationUsage?.[1]).toMatchObject({today: 1, total: 1});
  await h.loop.startVote(h.state.dayState.acceptedNomination!.token);
  await h.loop.acceptNomination({nominator: 1, nominee: 4});
  expect(h.state.nominationUsage?.[1]).toMatchObject({today: 2, total: 2});
  expect(h.state.dayState.nominations).toHaveLength(1);
});

it('applies policies and post-vote decisions from a virtual carrier while simulated grants have no effect', async () => {
  const h = setup();
  h.state.players[0]!.role = 'washerwoman';
  h.announce(1);
  const carrier = h.host.factory.buildContext(h.state.players[2]!);
  const policy: CharacterPlugin = {
    ...permit, id: 'virtual-permit',
    hooks: {
      passive: { dayPolicy: (ctx, target) => ctx.self.seat === 0 && target.seat === 1 ? quota : undefined },
      onPostVote: async (_ctx, event) => ({immediateExecution: event.nominee}),
    },
  };
  h.registry.register(policy);
  await carrier.grantAbility!({role: policy.id, seat: 0, mode: 'simulated', impairmentMode: 'none'});
  expect((await h.nominate(1, 2)).outcome).toMatchObject({invalidated: false, result: 'rejected'});
  expect(h.state.dayState.executedToday).toBe(false);
  await carrier.grantAbility!({role: policy.id, seat: 0, mode: 'actual', impairmentMode: 'none'});
  await h.nominate(1, 4);
  expect(h.state.dayState.executedToday).toBe(true);
});

it('keeps an ineligible raised hand out of the ballots a settlement listener may reweight', async () => {
  const h = setup(d => d.ownerSeat === 2 ? 'inFavor' : undefined, {
    id: 'weights', team: 'townsfolk', hooks: {passive: {
      dayPolicy: (_ctx, target) => target.seat === 2 ? {maxVotesPerNomination: 0} : undefined,
      voteSettlement: (_ctx, draft) => { for (const b of draft.ballots) b.votes++; return false; },
    }},
  });
  Object.assign(h.state.players[1]!, {alive: false, votes: 1});
  expect((await h.nominate(3, 4)).outcome.votes).toBe(0);
  expect(h.state.players[1]!.votes).toBe(1);
});

it.each(['onNomination', 'onPostVote'] as const)('keeps a publicly admitted but privately ineligible nomination from executing through %s', async hook => {
  const h = setup(undefined, {id: 'early-close', team: 'townsfolk', hooks: {
    [hook]: async () => ({immediateExecution: {seat: 4, alive: true}}),
  }});
  h.announce(1);
  h.state.players[0]!.role = 'washerwoman';
  const result = await h.nominate(1, 4);
  expect(result.outcome).toMatchObject({invalidated: false, interrupted: false, result: 'rejected'});
  expect(h.state.dayState.executedToday).toBe(false);
});

it('skips the post-vote hook of a dead native carrier whose retention provider is impaired', async () => {
  const h = setup(undefined, { id: 'listener', team: 'townsfolk', hooks: {
    onPostVote: async (_ctx, event) => ({immediateExecution: event.nominee}),
  }});
  h.state.players[2]!.alive = false;
  const provider = h.state.players[3]!;
  await h.host.factory.buildContext(provider).retainAbility({seat: 3, alive: false}, ['townsfolk']);
  impair(provider, 'poisoned');
  expect(h.host.factory.buildContext(h.state.players[2]!).ability.active).toBe(false);
  await h.nominate(2, 4);
  expect(h.state.dayState.executedToday).toBe(false);
});

it('resumes a failed nomination listener without repeating earlier listeners, the public fact or the charge', async () => {
  let attempts = 0;
  let observed = 0;
  const h = setup(undefined, {id: 'flaky', team: 'townsfolk', hooks: {onNomination: async () => {
    if (++attempts === 1) throw Error('temporary');
  }}});
  h.registry.register({id: 'early', team: 'townsfolk', hooks: {onNomination: async () => { observed++; }}});
  h.state.players[1]!.role = 'early';
  const request = {nominator: 2, nominee: 4};
  await expect(h.loop.acceptNomination(request)).rejects.toThrow('temporary');
  expect(h.state.nominationUsage?.[2]?.today).toBe(1);
  await h.loop.acceptNomination(request);
  expect(h.state.journal.entries.filter(e => e.event.type === 'nomination.made')).toHaveLength(1);
  expect(observed).toBe(1);
  expect(attempts).toBe(1);
});

it.each(['onVoteResult', 'onPostVote'] as const)('resumes %s using the committed tally and the original token', async hook => {
  let attempts = 0;
  let ballots = 0;
  const h = setup(d => {
    ballots++;
    return d.ownerSeat === 2 ? 'inFavor' : undefined;
  }, {id: 'flaky', team: 'townsfolk', hooks: {[hook]: async () => {
    if (++attempts === 1) throw Error('temporary');
  }}});
  Object.assign(h.state.players[1]!, {alive: false, votes: 1});
  await h.loop.acceptNomination({nominator: 3, nominee: 4});
  const token = h.state.dayState.acceptedNomination!.token;
  await expect(h.loop.startVote(token)).rejects.toThrow('temporary');
  expect(h.state.dayState.nominations).toHaveLength(1);
  const opened = ballots;
  const result = await h.loop.startVote(token);
  expect(result.outcome.votes).toBe(1);
  expect(attempts).toBe(1);
  expect(ballots).toBe(opened);
  expect(h.state.players[1]!.votes).toBe(0);
  expect(h.state.journal.entries.filter(e => e.event.type === 'vote.settled')).toHaveLength(1);
  expect(h.state.journal.entries.filter(e => e.event.type === 'vote.cast')).toHaveLength(1);
});

it('closes the failed listener if it already committed a visible side effect', async () => {
  const h = setup(undefined, {id: 'partially-complete', team: 'townsfolk', hooks: {onNomination: async ctx => {
    await ctx.announce('already delivered');
    throw Error('after delivery');
  }}});
  const request = {nominator: 3, nominee: 4};
  await expect(h.loop.acceptNomination(request)).rejects.toThrow('after delivery');
  await h.loop.acceptNomination(request);
  expect(h.state.journal.entries.filter(e => e.event.type === 'ability.announced')).toHaveLength(1);
});

it('closes the public eligibility query and acceptance once the day ends', async () => {
  const h = setup();
  await h.loop.endDay();
  expect(() => h.loop.assertCanAttemptNomination({nominator: 2, nominee: 4})).toThrow();
  await expect(h.loop.acceptNomination({nominator: 2, nominee: 4})).rejects.toThrow();
  expect(h.state.journal.entries.filter(e => e.event.type === 'nomination.made')).toHaveLength(0);
});

it('keeps a dead ballot available if the tally itself fails before a result exists', async () => {
  let attempts = 0;
  const h = setup(d => d.ownerSeat === 2 ? 'inFavor' : undefined, {id: 'precommit', team: 'townsfolk', hooks: {
    passive: {voteSettlement: () => { if (++attempts === 1) throw Error('temporary'); return false; }},
  }});
  Object.assign(h.state.players[1]!, {alive: false, votes: 1});
  await h.loop.acceptNomination({nominator: 3, nominee: 4});
  const token = h.state.dayState.acceptedNomination!.token;
  await expect(h.loop.startVote(token)).rejects.toThrow('temporary');
  expect(h.state.players[1]!.votes).toBe(1);
  expect((await h.loop.startVote(token)).outcome.votes).toBe(1);
  expect(h.state.players[1]!.votes).toBe(0);
});

it('projects the entire public script including unseated roles and excludes other registered roles', async () => {
  let received: readonly string[] | undefined;
  const roles = ['one', 'two', 'three', 'four', 'five', 'unseated'];
  const plugins: CharacterPlugin[] = roles.map((id, index) => ({
    id, team: index === 4 ? 'demon' : index === 3 ? 'minion' : 'townsfolk', hooks: {},
  }));
  plugins.push({id: 'outside', team: 'townsfolk', hooks: {},
    dayAbilities: {publicPolicy: view => { received = view.scriptRoles; return undefined; }}});
  const engine = createGameEngine({
    registry: makeRegistry(plugins), deferFirstNight: true, gateway: createDecisionGateway(),
    random: {next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items},
  });
  await engine.start({gameId: 'policy-script' as GameId, seats: roles.slice(0, 5).map((role, i) => ({seat: i + 1, role})),
    script: {minPlayers: 5, maxPlayers: 5, roles}, options: {spectatorVisibility: 'public'}});
  engine.getPublicDayPolicy(2);
  expect(received).toEqual(roles);
});

it('publishes identical zero-vote results for a privately disabled and an enabled nominator', async () => {
  async function ballot(disabled: boolean) {
    const h = setup(() => ({votes: 0}));
    h.announce(1);
    if (disabled) await h.host.factory.buildContext(h.state.players[2]!).silenceAbility({seat: 1, alive: false});
    const {outcome} = await h.nominate(1, 2);
    return [outcome, h.state.journal.entries.filter(e => e.audience.kind === 'public').map(e => e.event)];
  }
  expect(await ballot(true)).toEqual(await ballot(false));
});

it('shows real votes on an ineligible nomination without making it the benchmark for later valid nominations', async () => {
  const h = setup(() => 'inFavor');
  h.announce(1);
  await h.host.factory.buildContext(h.state.players[2]!).silenceAbility({seat: 1, alive: false});
  const first = await h.nominate(1, 2);
  expect(first.outcome).toMatchObject({votes: 4, result: 'rejected', invalidated: false});
  expect((await h.nominate(3, 4)).outcome).toMatchObject({votes: 4, result: 'passed', tied: false});
});

it('closes a failed listener that changed private state without recording a journal entry', async () => {
  let calls = 0;
  const h = setup(undefined, {id: 'private-write', team: 'townsfolk', hooks: {onNomination: async ctx => {
    await ctx.update(draft => { draft.state.counter = Number(draft.state.counter ?? 0) + 1; });
    if (++calls === 1) throw Error('after private write');
  }}});
  const request = {nominator: 2, nominee: 4};
  await expect(h.loop.acceptNomination(request)).rejects.toThrow('after private write');
  await h.loop.acceptNomination(request);
  expect(h.host.pluginStates.get(3)?.counter).toBe(1);
});

it('commits vote settlement audit records only with a successfully computed tally', async () => {
  let attempts = 0;
  const h = setup(d => d.ownerSeat === 2 ? 'inFavor' : undefined, {id: 'throws-later', team: 'townsfolk', hooks: {passive: {
    voteSettlement: () => { if (++attempts === 1) throw Error('later'); return false; },
  }}});
  h.registry.register({id: 'weigher', team: 'townsfolk', actsWhileDead: true, hooks: {passive: {
    voteSettlement: (_ctx, draft) => { for (const b of draft.ballots) b.votes++; return false; },
  }}});
  Object.assign(h.state.players[0]!, {role: 'weigher', alive: true});
  Object.assign(h.state.players[1]!, {alive: false, votes: 1});
  await h.loop.acceptNomination({nominator: 3, nominee: 4});
  const token = h.state.dayState.acceptedNomination!.token;
  const adjusted = () => h.state.journal.entries.filter(e => e.event.type === 'rule.applied' && e.event.rule === 'ballotAdjusted');
  await expect(h.loop.startVote(token)).rejects.toThrow('later');
  expect(adjusted()).toHaveLength(0);
  expect(h.state.players[1]!.votes).toBe(1);
  expect((await h.loop.startVote(token)).outcome.votes).toBe(2);
  expect(adjusted()).toHaveLength(1);
  expect(h.state.players[1]!.votes).toBe(0);
});

it.each(['onExecutionCommitted','onExecution'] as const)('retains the approved execution and finishes it after %s fails', async hook => {
  let approvals = 0;
  let notifications = 0;
  const h = setup(undefined, {id: 'execution-listener', team: 'townsfolk', hooks: {
    onPostVote: async (_ctx, event) => { approvals++; return {immediateExecution: event.nominee}; },
    [hook]: async () => { notifications++; throw Error('execution notification'); },
  }});
  await h.loop.acceptNomination({nominator: 2, nominee: 4});
  const token = h.state.dayState.acceptedNomination!.token;
  await expect(h.loop.startVote(token)).rejects.toThrow('execution notification');
  expect(h.state.dayState.acceptedNomination?.token).toBe(token);
  await h.loop.startVote(token);
  expect(h.state.dayState.acceptedNomination).toBeUndefined();
  expect(h.state.players[3]!.alive).toBe(false);
  expect(approvals).toBe(1);
  expect(notifications).toBe(1);
  expect(h.state.journal.entries.filter(e => e.event.type === 'execution.resolved')).toHaveLength(1);
  expect(h.state.journal.entries.filter(e => e.event.type === 'life.announced' && e.event.seat === 4)).toHaveLength(1);
  expect(h.state.journal.entries.filter(e => e.event.type === 'death.resolved' && e.event.seat === 4)).toHaveLength(1);
});

it.each([true, false])('blocks ordinary execution and day closure until the approved execution finishes (majority=%s)', async majority => {
  const h = setup(d => majority && [2, 3, 4].includes(d.ownerSeat!) ? 'inFavor' : undefined, {
    id: 'execution-notification', team: 'townsfolk', hooks: {
      onPostVote: async (_ctx, event) => ({immediateExecution: event.nominee}),
      onExecution: async () => { throw Error('notification failed'); },
    },
  });
  await h.loop.acceptNomination({nominator: 2, nominee: 4});
  const token = h.state.dayState.acceptedNomination!.token;
  await expect(h.loop.startVote(token)).rejects.toThrow('notification failed');
  expect(h.state.players[3]!.alive).toBe(false);
  expect(h.state.dayState.pendingExecution).toBe(majority ? 4 : null);
  const failedAt = h.state.journal.entries.length;
  await expect(h.loop.endDay()).rejects.toThrow(/resume/i);
  await expect(h.loop.execute()).rejects.toThrow(/resume/i);
  expect(h.state.dayState.dayEnded).toBe(false);
  expect(h.state.journal.entries).toHaveLength(failedAt);
  await h.loop.startVote(token);
  await h.loop.endDay();
  expect(h.state.dayState.dayEnded).toBe(true);
  const executions = h.state.journal.entries.flatMap(e => e.event.type === 'execution.resolved' ? [e.event] : []);
  expect(executions).toEqual([{type: 'execution.resolved', seat: 4, died: true}]);
  expect(h.state.journal.entries.filter(e => e.event.type === 'death.resolved' && e.event.seat === 4)).toHaveLength(1);
});

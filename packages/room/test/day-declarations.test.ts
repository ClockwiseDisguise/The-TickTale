import { cultLeader } from '../../characters/src/townsfolk/cult-leader.js';
import { nominateForTest } from './day-test-helpers.js';
import { type GameId, type RoomId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createGameSession } from '../src/index.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';
import { fool, psychopath, slayer, klutz, moonchild, spy, recluse, gossip } from '../../characters/src/index.js';

async function registrationDay(role: 'slayer' | 'klutz' | 'moonchild') {
  let now = 1000;
  const registry = createTestRegistry();
  registry.register({ slayer, klutz, moonchild }[role]);
  const target = role === 'slayer' ? recluse : spy;
  registry.register({ ...target, hooks: { onIdentityRegistration: target.hooks.onIdentityRegistration,
    onIdentityRegistrationOptions: target.hooks.onIdentityRegistrationOptions } });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'review-plan' as GameId,
    registry, random: createTestRandom(), now: () => now });
  clocks.set(game, ms => { now += ms; });
  const roles = [role, target.id, 'washerwoman', 'librarian', role === 'slayer' ? 'poisoner' : 'investigator', 'imp'];
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 6, maxPlayers: 6 },
    seats: roles.map((id, index) => ({seat: index + 1, role: id})), options: {spectatorVisibility:'public'} });
  await game.dispatch({type:'enterNight'}, host); await game.dispatch({type:'enterDay'}, host);
  if (role !== 'slayer') await game.dispatch({type:'storytellerKill', target:1}, host);
  const claim = role === 'klutz' ? {type:'custom' as const, tag:'klutz', text:'2'}
    : {type:role, target:2, intentId:'planned'};
  return {game, registry, command:{type:'publicClaim' as const, intentId:'planned', claim}};
}

const clocks = new WeakMap<ReturnType<typeof createGameSession>, (ms: number) => void>();

async function day(beforeDawn?: (game: ReturnType<typeof createGameSession>) => void) {
  let now = 1000;
  const registry = createTestRegistry();
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'day' as GameId, registry, random: createTestRandom(), now: () => now });
  clocks.set(game, ms => { now += ms; });
  await game.start({ gameId: 'day' as GameId, script: { roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 5 },
    seats: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  await game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  beforeDawn?.(game);
  await game.dispatch({ type: 'enterDay' }, { kind: 'storyteller' });
  return { game, registry, elapse: clocks.get(game)! };
}
const claim = { type: 'publicClaim' as const, claim: { type: 'slayer' as const, target: 5, intentId: 'intent-one' } };
const actor = { kind: 'player' as const, seat: 1 };
const host = { kind: 'storyteller' } as const;
async function review(game: ReturnType<typeof createGameSession>, allow = true, publish = true) {
  await expect.poll(() => game.snapshot(host).pendingDeclarationReview?.id).toBeTruthy();
  const pending = game.snapshot(host).pendingDeclarationReview!;
  await game.dispatch({ type: 'reviewDeclaration', id: pending.id, actor: pending.actor, day: pending.day, allow }, host);
  if (allow && publish) {
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    clocks.get(game)!(2250); game.tick();
  }
}

it('previews first-death protection privately and publishes the next daytime death after its declaration', async () => {
  let now = 1000;
  const registry = createTestRegistry();
  registry.register(fool);
  registry.register(psychopath);
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'public-kill' as GameId, registry, random: createTestRandom(), now: () => now });
  clocks.set(game, ms => { now += ms; });
  const roles = ['psychopath', 'fool', 'washerwoman', 'librarian', 'imp'];
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  for (const day of [1, 2]) {
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const work = game.dispatch({ type: 'publicClaim', claim: { type: 'custom', tag: 'psychopath', text: '2' }, intentId: 'day' + day }, actor);
    await expect.poll(() => game.snapshot(host).declarationReviewDetails?.stage).toBe('review');
    expect(game.snapshot(host).declarationReviewDetails?.reviewEffect).toBe(day === 1 ? '目标会凭自身能力免于死亡。' : undefined);
    expect(game.snapshot(actor).declarationReviewDetails).toBeUndefined();
    expect(game.state.players[1]?.alive).toBe(true);
    await review(game);
    await work;
    expect(game.state.players[1]?.alive).toBe(day === 1);
    await game.dispatch({ type: 'nominations' }, host);
    expect(game.snapshot(actor).declarationPresentation).toBeUndefined();
  }
  const records = game.state.journal.entries.filter(entry => entry.day === 2 &&
    (entry.event.type === 'public.claim' || entry.event.type === 'life.announced'));
  expect(records.map(entry => entry.event.type)).toEqual(['public.claim', 'life.announced']);
  expect(records[1]?.event).toMatchObject({ seat: 2, alive: false, atDawn: false });
});

it.each([true, false])('keeps the Gossip ruling private and applies it with approval (truth=%s)', async statementTruth => {
  const registry = createTestRegistry();
  registry.register(gossip);
  let now = 1000;
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'gossip-review' as GameId,
    registry, random: createTestRandom(), now: () => now });
  try {
    const roles = ['gossip', 'librarian', 'investigator', 'poisoner', 'imp'];
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    const statement = { type: 'statement' as const, text: '两号是图书管理员。' };
    const work = game.dispatch({ type: 'publicClaim', intentId: 'spoken', claim: statement }, actor);
    expect(game.snapshot(host).declarationReviewDetails).toMatchObject({ ability: 'gossip', eligible: true });
    const verdict = { type: 'reviewDeclaration' as const, id: 'spoken', actor: 1, day: 1, allow: true, statementTruth };
    await expect(game.dispatch(verdict, actor)).rejects.toThrow();
    await expect(game.dispatch({ ...verdict, allow: false }, host)).rejects.toThrow();
    await game.dispatch(verdict, host);
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    expect(game.pending).toHaveLength(0);
    expect(game.snapshot(actor).declarationReviewDetails).toBeUndefined();
    expect(game.snapshot(actor).declarationPresentation?.claim).toEqual(statement);
    const published = game.state.journal.entries.find(entry => entry.event.type === 'public.claim');
    expect(published?.event).toEqual({ type: 'public.claim', seat: 1, claim: statement });
    now += 2250;
    game.tick();
    await work;
    const night = game.dispatch({ type: 'enterNight' }, host);
    if (statementTruth) {
      await expect.poll(() => (game.pending[0]?.question as { type?: string } | undefined)?.type).toBe('choosePlayer');
      game.answer(game.pending[0]!.id, [2], true);
    }
    await night;
    expect(game.state.players[1]?.alive).toBe(!statementTruth);
    expect(game.snapshot(actor).declarationPresentation).toBeUndefined();
    await game.dispatch({type:'enterDay'}, host);
    expect(game.snapshot(actor).declarationPresentation).toBeUndefined();
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
  } finally { game.close(); }
});

it.each(['slayer', 'klutz', 'moonchild'] as const)('preselects %s registration privately and consumes it only at its reserved execution query', async role => {
  const {game, command} = await registrationDay(role);
  try {
    const before = game.state.journal.entries.length;
    const work = game.dispatch(command, actor);
    await expect.poll(() => game.snapshot(host).declarationReviewDetails?.registrationPlan).toBeTruthy();
    const plan = game.snapshot(host).declarationReviewDetails!.registrationPlan!;
    expect(game.state.journal.entries).toHaveLength(before);
    expect(game.pending).toEqual([]);
    expect(game.state.players[1]!.alive).toBe(true);
    for (const viewer of [actor, {kind:'player', seat:3}, {kind:'spectator'}] as const) {
      expect(game.snapshot(viewer).declarationReviewDetails).toBeUndefined();
    }
    const query = plan.queries[0]!;
    const identity = query.candidates.find(candidate => role === 'slayer' ? candidate.team === 'demon' : candidate.alignment === 'good')!;
    const pending = game.snapshot(host).pendingDeclarationReview!;
    const registration = {planId:plan.id, revision:plan.revision, authorityRevision:plan.authorityRevision,
      choices:[{queryId:query.id, identity}]};
    const approve = {type:'reviewDeclaration' as const, id:pending.id, actor:pending.actor, day:pending.day, allow:true, registration};
    await expect(game.dispatch({...approve, registration:{...registration, revision:plan.revision + 1}}, host)).rejects.toThrow();
    await expect(game.dispatch({...approve, registration:{...registration, choices:[{queryId:'another-query', identity}]}}, host)).rejects.toThrow();
    await expect(game.dispatch({...approve, allow:false}, host)).rejects.toThrow();
    await expect(game.dispatch(approve, actor)).rejects.toThrow();
    expect(game.state.journal.entries).toHaveLength(before);
    await game.dispatch(approve, host);
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    expect(game.pending).toEqual([]);
    const registrations = game.state.journal.entries.slice(before).filter(entry => entry.event.type === 'registration.resolved');
    expect(registrations).toHaveLength(1);
    expect(registrations[0]).toMatchObject({actionId:query.scope.actionId, event:{query:{actionId:query.scope.actionId,
      abilityInstanceId:query.scope.abilityInstanceId, targetSeat:2, reading:query.reading}}});
    expect(game.snapshot(host).actionCards).toContainEqual(expect.objectContaining({actionId:query.scope.actionId,
      actorSeat:1, displayRoleId:role, storytellerDetails:expect.objectContaining({registration:expect.arrayContaining([
        expect.objectContaining({type:'registration.resolved',query:expect.objectContaining({actionId:query.scope.actionId})}),
      ])})}));
    if (role === 'slayer') {
      expect(game.state.players[1]!.alive).toBe(false);
      expect(game.state.journal.entries.filter(entry => entry.event.type === 'rule.applied' && entry.event.rule === 'abilityConsumed')).toHaveLength(1);
      expect(registrations[0]!.event).not.toMatchObject({query:{authorityRevision:plan.authorityRevision}});
    }
    expect(game.snapshot({kind:'player', seat:3}).view!.players.find(player => player.seat === 2)!.alive).toBe(true);
    clocks.get(game)!(2250); game.tick(); await work;
    await game.dispatch(command, actor);
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'registration.resolved')).toHaveLength(1);
  } finally {game.close();}
});

it('gives only the storyteller a mandatory living-player choice at dusk for an undeclared Moonchild', async () => {
  const { game } = await registrationDay('moonchild');
  try {
    game.setRoutineConfirmation(false);
    const night = game.dispatch({ type: 'enterNight' }, host);
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    const decision = game.pending[0]!;
    expect(decision.question).toMatchObject({
      roleId: 'moonchild', actorSeat: 1, type: 'choosePlayer', count: { min: 1, max: 1 },
      candidates: [2, 3, 4, 5, 6].map(seat => ({ seat, alive: true })),
    });
    expect(game.snapshot(host).actionCards).toContainEqual(expect.objectContaining({
      decisionId: decision.id, phaseKey: 'D1', displayRoleId: 'moonchild', canSubmit: true, family: 'target',
    }));
    expect(game.snapshot(actor).decisions).toEqual([]);
    expect(game.snapshot(actor).actionCards?.some(card => card.displayRoleId === 'moonchild')).toBe(false);
    // 代选间谍后仍须按本次阵营登记结算。
    game.answer(decision.id, [2], true);
    await expect.poll(() => game.pending[0]?.question).toMatchObject({ type: 'registerPlayer', roleId: 'spy' });
    game.answer(game.pending[0]!.id, { alignment: 'good' }, true);
    await night;
    expect(game.state.players[1]!.alive).toBe(false);
    expect(game.state.journal.entries.some(entry => entry.event.type === 'public.claim')).toBe(false);
  } finally { game.close(); }
});

it('rejects a preselected Slayer declaration without spending, committing registration or publishing it', async () => {
  const {game, command} = await registrationDay('slayer');
  try {
    const before = game.state.journal.entries.length;
    const work = game.dispatch(command, actor);
    await expect.poll(() => game.snapshot(host).declarationReviewDetails?.registrationPlan).toBeTruthy();
    await review(game, false); await work;
    expect(game.state.journal.entries).toHaveLength(before);
    expect(game.state.players[1]!.alive).toBe(true);
    expect(game.snapshot(actor).knownAbilityRemaining).toBe(1);
  } finally {game.close();}
});

it('reopens only a private registration ruling when an unrelated transaction invalidates the approved plan', async () => {
  const {game, registry, command} = await registrationDay('slayer');
  registry.register({...slayer, hooks:{...slayer.hooks, onPublicClaim:async (ctx, event) => {
    await ctx.update(draft => {draft.state.unrelated = true;});
    await slayer.hooks.onPublicClaim!(ctx, event);
  }}});
  try {
    const work = game.dispatch(command, actor); void work.catch(() => undefined);
    await expect.poll(() => game.snapshot(host).declarationReviewDetails?.registrationPlan).toBeTruthy();
    const plan = game.snapshot(host).declarationReviewDetails!.registrationPlan!;
    const query = plan.queries[0]!;
    await game.dispatch({type:'reviewDeclaration', id:'planned', actor:1, day:1, allow:true,
      registration:{planId:plan.id, revision:plan.revision, authorityRevision:plan.authorityRevision,
        choices:[{queryId:query.id, identity:query.candidates.find(candidate => candidate.team === 'demon')!}]}}, host);
    await expect.poll(() => game.pending.find(decision => (decision.question as {type?:string}).type === 'registerPlayer')).toBeTruthy();
    expect(game.snapshot(host).declarationReviewDetails).toMatchObject({id:'planned',stage:'settling'});
    expect(game.snapshot({kind:'spectator'}).declarationPresentation).toBeUndefined();
    expect(game.snapshot({kind:'player',seat:3}).decisions).toEqual([]);
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'registration.resolved')).toEqual([]);
    expect(game.pending[0]!.question).toMatchObject({ allowed: expect.arrayContaining([{ team: 'outsider' }]) });
    game.answer(game.pending[0]!.id, { team: 'outsider' }, true);
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    expect(game.state.players[1]!.alive).toBe(true);
    clocks.get(game)!(2250); game.tick(); await work;
  } finally {game.close();}
});

it('does not inject a declaration answer into an unrelated action with the same target and purpose', async () => {
  const {game, registry, command} = await registrationDay('slayer');
  registry.register({...slayer, hooks:{...slayer.hooks, onPublicClaim:async (ctx, event) => {
    await ctx.action.run('unrelated', () => ctx.registration.identity({seat:2,alive:true}, 'role', 'slayerShot'));
    await slayer.hooks.onPublicClaim!(ctx, event);
  }}});
  try {
    const work = game.dispatch(command, actor); void work.catch(() => undefined);
    await expect.poll(() => game.snapshot(host).declarationReviewDetails?.registrationPlan).toBeTruthy();
    const plan = game.snapshot(host).declarationReviewDetails!.registrationPlan!, query = plan.queries[0]!;
    await game.dispatch({type:'reviewDeclaration', id:'planned', actor:1, day:1, allow:true,
      registration:{planId:plan.id, revision:plan.revision, authorityRevision:plan.authorityRevision,
        choices:[{queryId:query.id, identity:query.candidates.find(candidate => candidate.team === 'demon')!}]}}, host);
    await expect.poll(() => game.pending.find(decision => (decision.question as {type?:string}).type === 'registerPlayer')).toBeTruthy();
    expect((game.pending[0]!.question as {registrationQuery:{actionId:string}}).registrationQuery.actionId).not.toBe(query.scope.actionId);
    game.answer(game.pending[0]!.id, {role:'recluse',team:'outsider'}, true);
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    const registrations = game.state.journal.entries.filter(entry => entry.event.type === 'registration.resolved');
    expect(registrations).toHaveLength(2);
    expect(registrations[0]).not.toHaveProperty('actionId', query.scope.actionId);
    expect(registrations[1]).toHaveProperty('actionId', query.scope.actionId);
    expect(game.state.players[1]!.alive).toBe(false);
    clocks.get(game)!(2250); game.tick(); await work;
  } finally {game.close();}
});

it.each(['statement', 'custom'] as const)('造谣者的 %s 声明与另一种正式入口共用每日额度', async type => {
  const { game } = await day();
  try {
    const firstClaim = type === 'statement' ? { type, text: '测试声明' } : { type, tag: 'gossip', text: '测试声明' };
    const first = game.dispatch({ type: 'publicClaim', intentId: 'gossip-first', claim: firstClaim }, actor);
    await review(game, false);
    await first;
    expect(game.snapshot(actor).usedDeclarationsToday).toEqual(['gossip']);
    const otherClaim = type === 'statement' ? { type: 'custom' as const, tag: 'gossip', text: '另一条声明' } : { type: 'statement' as const, text: '另一条声明' };
    await expect(game.dispatch({ type: 'publicClaim', intentId: 'gossip-second', claim: otherClaim }, actor)).rejects.toThrow('每个白天只能提交一次声明');
  } finally { game.close(); }
});

it('公开表现死亡者不能通过普通声明受理区分真实生死', async () => {
  const { game } = await day(game => {
    game.state.players[0]!.registeredDead = true;
    game.state.players[0]!.votes = 1;
  });
  try {
    expect(game.state.journal.entries).toContainEqual(expect.objectContaining({ audience: {kind: 'public'}, event: {type: 'life.announced', seat: 1, alive: false, atDawn: true} }));
    await expect(game.dispatch({ type: 'publicClaim', intentId: 'dead-gossip', claim: { type: 'custom', tag: 'gossip', text: '测试声明' } }, actor)).rejects.toThrow('死亡玩家');
    expect(game.snapshot(host).pendingDeclarationReview).toBeUndefined();
  } finally { game.close(); }
});

it('keeps a declaration private until the authenticated storyteller allows it', async () => {
  const { game, elapse } = await day();
  const work = game.dispatch(claim, actor);
  const pending = { id: 'intent-one', actor: 1, day: 1, claim: claim.claim };
  expect(game.snapshot(host).pendingDeclarationReview).toEqual(pending);
  expect(game.snapshot(actor).pendingDeclarationReview).toEqual(pending);
  expect(game.snapshot(host).declarationReviewDetails).toMatchObject({ actualRole: 'washerwoman', alive: true });
  expect(game.snapshot(actor).declarationReviewDetails).toBeUndefined();
  expect(game.snapshot(actor).usedDeclarationsToday).toEqual(['slayer']);
  expect(game.snapshot({ kind: 'player', seat: 2 }).pendingDeclarationReview).toBeUndefined();
  expect(game.snapshot({ kind: 'spectator' }).pendingDeclarationReview).toBeUndefined();
  expect(game.snapshot({ kind: 'player', seat: 2 }).usedDeclarationsToday).toEqual([]);
  expect(game.snapshot(host).pendingDeclaration).toBeUndefined();
  expect(game.pending).toEqual([]);
  expect(game.state.journal.entries.some(entry => entry.event.type === 'public.claim')).toBe(false);
  await expect(game.dispatch({ type: 'reviewDeclaration', id: 'intent-one', actor: 1, day: 1, allow: true }, actor)).rejects.toThrow();
  await expect(game.dispatch({ type: 'reviewDeclaration', id: 'stale', actor: 1, day: 1, allow: true }, host)).rejects.toThrow();
  await expect(game.dispatch({ type: 'enterNight' }, host)).rejects.toThrow();
  const publicHead = game.journalHead({ kind: 'spectator' });
  await review(game, true, false);
  await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
  expect(game.pending).toEqual([]);
  expect(game.snapshot({ kind: 'player', seat: 2 }).pendingDeclaration).toMatchObject({ intentId: 'intent-one' });
  expect(game.snapshot(actor).declarationPresentation).not.toHaveProperty('resultText');
  elapse(2249); game.tick();
  expect(game.journalHead({ kind: 'spectator' })).toBe(publicHead);
  expect(game.snapshot(actor).declarationResult).toBeUndefined();
  elapse(1); game.tick();
  await work;
  await expect(game.dispatch({ type: 'reviewDeclaration', id: 'intent-one', actor: 1, day: 1, allow: false }, host)).rejects.toThrow();
  game.close();
});

it('rejects stale host review responses when another actor reuses the same declaration intent ID', async () => {
  const { game } = await day();
  try {
    const first = game.dispatch({ type: 'publicClaim', intentId: 'shared-intent', claim: { type: 'statement', text: '第一位玩家的声明' } }, actor);
    const firstReview = game.snapshot(host).pendingDeclarationReview!;
    const staleApproval = { type: 'reviewDeclaration', id: firstReview.id, actor: firstReview.actor, day: firstReview.day, allow: true } as const;
    await review(game, false); await first;
    const second = game.dispatch({ type: 'publicClaim', intentId: 'shared-intent', claim: { type: 'statement', text: '第二位玩家的私密声明' } }, { kind: 'player', seat: 2 });
    const secondReview = game.snapshot(host).pendingDeclarationReview!;
    expect(secondReview).toMatchObject({ id: firstReview.id, actor: 2, day: 1 });
    await expect(game.dispatch(staleApproval, host)).rejects.toThrow();
    for (const fields of [
      { actor: undefined, day: 1 },
      { actor: 2, day: undefined },
      { actor: 0, day: 1 },
      { actor: 2, day: 0 },
      { actor: 2, day: 2 },
    ]) {
      const malformed = { type: 'reviewDeclaration', id: secondReview.id, ...fields, allow: true } as unknown as Parameters<typeof game.dispatch>[0];
      await expect(game.dispatch(malformed, host)).rejects.toThrow();
    }
    expect(game.snapshot(host).pendingDeclarationReview).toEqual(secondReview);
    expect(game.state.journal.entries.some(entry => entry.event.type === 'public.claim')).toBe(false);
    await review(game, false); await second;
  } finally { game.close(); }
});

it('holds declaration admission until a rejected review has finished its cleanup', async () => {
  const { game } = await day();
  try {
    const first = game.dispatch({ type: 'publicClaim', intentId: 'first-review', claim: { type: 'statement', text: '第一条声明' } }, actor);
    const pending = game.snapshot(host).pendingDeclarationReview!;
    await game.dispatch({ type: 'reviewDeclaration', id: pending.id, actor: pending.actor, day: pending.day, allow: false }, host);
    // The review response resolves before the original declaration finalizer runs.
    const nextCommand = { type: 'publicClaim', intentId: 'next-review', claim: { type: 'statement', text: '下一位玩家的声明' } } as const;
    const nextActor = { kind: 'player', seat: 2 } as const;
    const overlapping = game.dispatch(nextCommand, nextActor);
    void overlapping.catch(() => undefined);
    expect(game.snapshot(host).pendingDeclarationReview?.actor).not.toBe(2);
    await first;
    await expect(overlapping).rejects.toThrow();
    expect(game.snapshot(nextActor).usedDeclarationsToday).toEqual([]);
    const retry = game.dispatch(nextCommand, nextActor);
    await review(game, false); await retry;
    expect(game.snapshot(nextActor)).toMatchObject({ usedDeclarationsToday: ['gossip'], declarationReviewResult: { id: 'next-review', actor: 2, allowed: false } });
  } finally { game.close(); }
});

it('blocks publication and ability use while consuming the daily chance even when intercepted', async () => {
  const { game, elapse } = await day();
  game.rememberIdentity(1, { role: 'slayer', alignment: 'good' });
  const before = game.snapshot(host).phaseDeadline!;
  const work = game.dispatch(claim, actor);
  expect(game.snapshot(actor).knownAbilityRemaining).toBe(1);
  expect(() => game.setTime('chat', 60)).toThrow();
  elapse(50000); game.tick();
  expect(game.snapshot(host).dayStage).toBe('chat');
  await review(game, false);
  await expect(work).resolves.toMatchObject({ allowed: false });
  expect(game.snapshot(host).phaseDeadline).toBe(before + 50000);
  expect(game.snapshot(actor)).toMatchObject({ usedDeclarationsToday: ['slayer'], declarationReviewResult: { id: 'intent-one', allowed: false }, knownAbilityRemaining: 1, busy: false });
  expect(game.snapshot({ kind: 'player', seat: 2 }).declarationReviewResult).toBeUndefined();
  expect(game.snapshot(host).pendingDeclaration).toBeUndefined();
  expect(game.state.journal.entries.some(entry => entry.event.type === 'public.claim' || entry.event.type === 'declaration.resolved')).toBe(false);
  expect(game.pending).toEqual([]);
  await game.dispatch(claim, actor);
  expect(game.snapshot(host).pendingDeclarationReview).toBeUndefined();
  expect(game.snapshot(actor).completedDeclarationIntents).toContain('intent-one');
  // 同一角色类型的新声明仍被当日额度拦截，其他类型不受影响。
  await expect(game.dispatch({ ...claim, claim: { ...claim.claim, intentId: 'second-slayer' } }, actor)).rejects.toThrow('每个白天只能提交一次声明');
  await expect(game.dispatch({ ...claim, claim: { ...claim.claim, target: 4 } }, actor)).rejects.toThrow();
  const statement = game.dispatch({ type: 'publicClaim', intentId: 'second', claim: { type: 'statement', text: '第二次声明' } }, actor);
  expect(game.snapshot(host).pendingDeclarationReview?.claim).toMatchObject({ type: 'statement' });
  await review(game, false); await statement;
  expect(game.snapshot(actor).usedDeclarationsToday).toEqual(['slayer', 'gossip']);
  game.close();
});

it('releases a declaration waiting for review when the session closes', async () => {
  const { game } = await day();
  const work = game.dispatch(claim, actor);
  const failure = expect(work).rejects.toThrow('session was closed');
  game.close();
  await failure;
  expect(game.snapshot(host).pendingDeclarationReview).toBeUndefined();
});

it.each([
  { type: 'statement', text: '我是洗衣妇' },
  { type: 'custom', tag: 'goblin', text: '公开声明' },
  { type: 'roleGuess', guesses: [{ target: { seat: 5, alive: true }, role: 'imp' }] },
] as const)('reviews each declaration within its daily quota while leaving other roles available for $type', async claim => {
  const { game } = await day();
  const command = { type: 'publicClaim', intentId: 'ordinary', claim } as const;
  const work = game.dispatch(command, actor);
  expect(game.snapshot(host).pendingDeclarationReview?.claim).toEqual(claim);
  expect(game.state.journal.entries.some(entry => entry.event.type === 'public.claim')).toBe(false);
  await review(game); await work;
  expect(game.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
  await game.dispatch(command, actor);
  expect(game.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
  if (claim.type === 'roleGuess') {
    for (let index=0;index<4;index++) { const more=game.dispatch({type:'publicClaim',intentId:`guess-${index}`,claim},actor);await review(game);await more; }
    await expect(game.dispatch({type:'publicClaim',intentId:'guess-six',claim},actor)).rejects.toThrow('本次声明超出当前可用额度');
  } else await expect(game.dispatch({ type: 'publicClaim', intentId: 'duplicate', claim }, actor)).rejects.toThrow('每个白天只能提交一次声明');
  // 猎手是另一种声明角色，不共享该玩家的普通声明额度。
  const slayer = game.dispatch({ type: 'publicClaim', claim: { type: 'slayer', target: 5, intentId: 'shot' } }, actor);
  expect(game.snapshot(host).pendingDeclarationReview?.claim).toMatchObject({ type: 'slayer' });
  await review(game, false); await slayer;
  const other = game.dispatch({ type: 'publicClaim', intentId: 'another', claim: { type: 'statement', text: '另一个玩家' } }, { kind: 'player', seat: 2 });
  await review(game, false); await other;
  game.close();
});

it('lets distinct declaration roles use the default intent id on the same day', async () => {
  const { game } = await day();
  const statement = game.dispatch({ type: 'publicClaim', claim: { type: 'statement', text: '普通声明' } }, actor);
  await review(game, false); await statement;
  const guess = game.dispatch({ type: 'publicClaim', claim: { type: 'roleGuess', guesses: [{ target: { seat: 5, alive: true }, role: 'imp' }] } }, actor);
  expect(game.snapshot(host).pendingDeclarationReview?.claim).toMatchObject({ type: 'roleGuess' });
  await review(game, false); await guess;
  const custom = game.dispatch({ type: 'publicClaim', claim: { type: 'custom', tag: 'goblin', text: '自定义声明' } }, actor);
  expect(game.snapshot(host).pendingDeclarationReview?.claim).toMatchObject({ type: 'custom', tag: 'goblin' });
  await review(game, false); await custom;
  expect(game.snapshot(actor).usedDeclarationsToday).toEqual(['gossip', 'roleGuess', 'custom']);
  game.close();
});

it('shares one daily custom declaration chance across every custom tag', async () => {
  const { game } = await day();
  const first = game.dispatch({ type: 'publicClaim', claim: { type: 'custom', tag: 'goblin', text: '自定义声明' } }, actor);
  await review(game, false); await first;
  expect(game.snapshot(actor).usedDeclarationsToday).toEqual(['custom']);
  await expect(game.dispatch({ type: 'publicClaim', intentId: 'other-tag', claim: { type: 'custom', tag: 'other', text: '另一个自定义声明' } }, actor))
    .rejects.toThrow('每个白天只能提交一次声明');
  const otherPlayer = game.dispatch({ type: 'publicClaim', intentId: 'other-player', claim: { type: 'custom', tag: 'other', text: '另一位玩家' } }, { kind: 'player', seat: 2 });
  await review(game, false); await otherPlayer;
  game.close();
});

it('lets a dead Moonchild publish a public choice after execution and keeps the ceremony public', async () => {
  let now = 1000;
  const registry = createTestRegistry();
  registry.register({ id: 'moonchild', team: 'outsider', hooks: {} });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'day' as GameId, registry, random: createTestRandom(), now: () => now });
  clocks.set(game, ms => { now += ms; });
  try {
    await game.start({ gameId: 'day' as GameId, script: { roles: ['moonchild', 'librarian', 'investigator', 'monk', 'poisoner', 'imp'], minPlayers: 6, maxPlayers: 6 },
      seats: ['moonchild', 'librarian', 'investigator', 'monk', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    // 白天早些时候用掉猎手声明额度（拦截，不触发能力），不应影响死后的月之子选择。
    const earlySlayer = game.dispatch({ type: 'publicClaim', claim: { type: 'slayer', target: 2, intentId: 'early-slayer' } }, actor);
    expect(game.snapshot(host).pendingDeclarationReview?.claim).toMatchObject({ type: 'slayer' });
    await review(game, false); await earlySlayer;
    await game.dispatch({ type: 'nominations' }, host);
    await game.dispatch({ type: 'endNominations' }, host);
    game.state.dayState.pendingExecution = 1;
    await game.dispatch({ type: 'execute' }, host);
    expect(game.state.players[0]!.alive).toBe(false);
    expect(game.snapshot(host).dayStage).toBe('complete');

    const choice = { type: 'publicClaim' as const, claim: { type: 'moonchild' as const, target: 2, intentId: 'moon-child-choice' } };
    const work = game.dispatch(choice, actor);
    expect(game.snapshot(host).pendingDeclarationReview?.claim).toEqual(choice.claim);
    expect(game.state.journal.entries.some(entry => entry.event.type === 'public.claim')).toBe(false);
    await review(game); await work;
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
    expect(game.snapshot({ kind: 'player', seat: 2 }).declarationResult).toMatchObject({
      actor: 1, ability: 'moonchild', target: 2, intentId: 'moon-child-choice', text: '已公开选择座位 2',
    });
    await expect(game.dispatch({ ...choice, claim: { ...choice.claim, target: 3 } }, actor)).rejects.toThrow('声明标识已用于其他内容');
    await expect(game.dispatch({ ...choice, claim: { ...choice.claim, intentId: 'another-choice' } }, actor)).rejects.toThrow('每个白天只能提交一次声明');
    await game.dispatch(choice, actor);
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
    expect(game.snapshot(actor).usedDeclarationsToday).toEqual(['slayer', 'moonchild']);
  } finally { game.close(); }
});

it('restores one chance on the next day without replaying yesterday\'s rejected declaration', async () => {
  const { game } = await day();
  const work = game.dispatch(claim, actor);
  await review(game, false); await work;
  await game.dispatch({ type: 'enterNight' }, host);
  await game.dispatch({ type: 'enterDay' }, host);
  expect(game.snapshot(actor).usedDeclarationsToday).toEqual([]);
  expect(game.snapshot(actor).declarationReviewResult).toBeUndefined();
  await game.dispatch(claim, actor);
  expect(game.snapshot(actor).usedDeclarationsToday).toEqual([]);
  const next = game.dispatch({ type: 'publicClaim', intentId: 'next-day', claim: { type: 'statement', text: '新的一天' } }, actor);
  await review(game); await next;
  expect(game.snapshot(actor).usedDeclarationsToday).toEqual(['gossip']);
  game.close();
});

it('gives a fake/dead declaration the same approval and timed public ceremony, replaying one intent once', async () => {
  const { game } = await day();
  game.state.players[0]!.alive = false;
  const pending = game.dispatch(claim, actor);
  await review(game);
  expect(game.pending).toEqual([]);
  expect(game.snapshot({ kind: 'player', seat: 2 }).decisions).toEqual([]);
  await pending;
  await game.dispatch(claim, actor);
  expect(game.state.journal.entries.filter(e => e.event.type === 'public.claim')).toHaveLength(1);
  expect(game.snapshot({ kind: 'player', seat: 2 }).declarationResult).toMatchObject({ text: '没有发生任何事' });
  expect(game.snapshot({ kind: 'storyteller' }).actions).toEqual([]);
  game.close();
});

it('keeps the original debate after a public cult invitation and its parallel replies', async () => {
  const { game, registry } = await day();
  registry.register(cultLeader);
  try {
    await game.dispatch({ type: 'nominations' }, host);
    await nominateForTest(game, { type: 'nominate', nominee: 2 }, actor);
    const accepted = { ...game.state.dayState.acceptedNomination! };
    const invitation = game.dispatch({ type: 'publicClaim', intentId: 'debate-invite',
      claim: { type: 'custom', tag: 'cultleader', text: '请加入我的教派。' } }, actor);
    await Promise.race([review(game, true, false), invitation]);
    await expect.poll(() => game.pending.length).toBe(5);
    for (const answer of [...game.pending]) game.answer(answer.id, answer.ownerSeat === 3 ? 'join' : 'decline', false);
    await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
    clocks.get(game)!(2250);
    game.tick();
    await invitation;
    expect(game.snapshot(host).dayStage).toBe('debate');
    expect(game.state.dayState.acceptedNomination).toEqual(accepted);
    expect(game.snapshot(actor).usedDeclarationsToday).toContain('cultleader');
  } finally { game.close(); }
});

it('interrupts the original voting owner and resumes its cursor, deadline and ballot exactly once', async () => {
  const { game, elapse } = await day();
  await game.dispatch({ type: 'nominations' }, { kind: 'storyteller' });
  await nominateForTest(game, { type: 'nominate', nominee: 2 }, actor);
  const ballot = game.dispatch({ type: 'startVote' }, { kind: 'storyteller' });
  await expect.poll(() => game.snapshot({ kind: 'storyteller' }).voting?.order.length).toBe(5);
  const before = game.snapshot({ kind: 'storyteller' }).voting!;
  game.setVote(before.order[0]!, before.id, true, false);
  const declaration = game.interruptDeclaration(claim, actor);
  await review(game, true, false);
  await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
  elapse(60000); game.tick();
  expect(game.snapshot({ kind: 'storyteller' }).voting!.cursor).toBe(0);
  expect(() => game.advanceVote(before.id)).toThrow();
  await declaration;
  expect(game.snapshot({ kind: 'storyteller' }).voting).toMatchObject({ cursor: 0, deadline: before.deadline + 60000 });
  for (let i = 0; i < 5; i++) game.advanceVote(before.id);
  await ballot;
  expect(game.state.dayState.nominations[0]!.votes).toBe(1);
  const voteLogs = game.state.journal.entries.filter(e => e.event.type === 'vote.cast');
  expect(voteLogs).toHaveLength(1);
  const casts = voteLogs[0]!.event.type === 'vote.cast' ? voteLogs[0]!.event.casts : [];
  expect(casts).toHaveLength(5);
  expect(casts.filter(cast => cast.inFavor)).toHaveLength(1);
  game.close();
});

it('shows only seats with open ballots that writes are paused during private declaration review', async () => {
  const { game, elapse } = await day();
  await game.dispatch({ type: 'nominations' }, host);
  await nominateForTest(game, { type: 'nominate', nominee: 2 }, actor);
  const ballot = game.dispatch({ type: 'startVote' }, host);
  await expect.poll(() => game.snapshot(host).voting?.order.length).toBe(5);
  const before = game.snapshot(host).voting!;
  game.advanceVote(before.id);
  const held = game.snapshot(host).voting!;
  const voter = { kind: 'player', seat: before.order[1]! } as const;
  const counted = { kind: 'player', seat: before.order[0]! } as const;
  expect(game.snapshot(voter).voting).not.toHaveProperty('writePaused');
  const declaration = game.interruptDeclaration(claim, actor);
  expect(game.snapshot(voter).voting).toHaveProperty('writePaused', true);
  elapse(60_000); game.tick();
  expect(game.snapshot(voter).voting).toMatchObject({ writePaused: true, cursor: held.cursor, deadline: held.deadline });
  if (voter.seat !== actor.seat) expect(game.snapshot(voter).pendingDeclarationReview).toBeUndefined();
  for (const viewer of [counted, host, { kind: 'spectator' }] as const) {
    expect(game.snapshot(viewer).voting).not.toHaveProperty('writePaused');
  }
  await review(game, false); await declaration;
  expect(game.snapshot(voter).voting).not.toHaveProperty('writePaused');
  expect(game.snapshot(voter).voting).toMatchObject({ cursor: held.cursor, deadline: held.deadline + 60_000 });
  for (let index = 1; index < before.order.length; index++) game.advanceVote(before.id);
  await ballot; game.close();
});

it('preserves debate remaining time while a declaration waits', async () => {
  const { game, elapse } = await day();
  await game.dispatch({ type: 'nominations' }, { kind: 'storyteller' });
  await nominateForTest(game, { type: 'nominate', nominee: 2 }, actor);
  const before = game.snapshot({ kind: 'storyteller' }).phaseDeadline!;
  const ceremony = game.dispatch(claim, actor);
  await review(game, true, false);
  await expect.poll(() => game.snapshot(host).declarationPresentation?.stage).toBe('revealing');
  elapse(50000); game.tick();
  expect(game.snapshot({ kind: 'storyteller' }).dayStage).toBe('debate');
  expect(game.snapshot({ kind: 'storyteller' }).phaseDeadline).toBeUndefined();
  await ceremony;
  expect(game.snapshot({ kind: 'storyteller' }).phaseDeadline).toBe(before + 50000); game.close();
});
it('keeps downstream rulings private and releases ballots if that ruling is abandoned', async () => {
  const { game, registry } = await day();
  registry.register({ id: 'washerwoman', team: 'townsfolk', hooks: { onPublicClaim: async ctx => {
    await ctx.storyteller.decide({ type: 'freeform', prompt: 'A substantive downstream ruling',
      form: { type: 'confirmation' }, schema: { parse: value => value } });
  } } });
  await game.dispatch({ type: 'nominations' }, { kind: 'storyteller' });
  await nominateForTest(game, { type: 'nominate', nominee: 2 }, actor);
  const ballot = game.dispatch({ type: 'startVote' }, { kind: 'storyteller' });
  const ballotFailure = expect(ballot).rejects.toThrow();
  await expect.poll(() => game.snapshot({ kind: 'storyteller' }).voting?.order.length).toBe(5);
  const ceremony = game.interruptDeclaration(claim, actor);
  const ceremonyFailure = expect(ceremony).rejects.toThrow();
  await review(game, true, false);
  await expect.poll(() => game.pending.some(p => p.kind === 'storyteller')).toBe(true);
  expect(game.snapshot({ kind: 'spectator' }).pendingDeclaration).toBeUndefined();
  expect(game.snapshot({ kind: 'spectator' }).declarationPresentation).toBeUndefined();
  expect(game.snapshot(actor).declarationReviewResult).toMatchObject({ id: 'intent-one', actor: 1, allowed: true });
  expect(game.snapshot({ kind: 'spectator' }).declarationReviewResult).toBeUndefined();
  game.abandon(game.pending.find(p => p.kind === 'storyteller')!.id, true);
  await ceremonyFailure; await ballotFailure;
  expect(game.pending).toEqual([]);
  expect(game.snapshot({ kind: 'storyteller' })).toMatchObject({ voting: null, lifecycle: 'failed' });
  game.close();
});

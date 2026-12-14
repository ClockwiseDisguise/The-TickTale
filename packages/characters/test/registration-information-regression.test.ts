import { expect, it } from 'vitest';
import type { DecisionGateway, GameInformation, InformationPlanForm, NightContext, RegisteredIdentity, RegistrationOption, RegistrationPlan, StorytellerQuestion } from '@ticktale/core';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry, officialCharacters } from '../src/registry.js';
import { circleDistance } from '../src/townsfolk/clockmaker.js';

const baseScript = ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'undertaker', 'monk', 'ravenkeeper', 'virgin', 'slayer', 'soldier', 'mayor', 'butler', 'drunk', 'recluse', 'saint', 'poisoner', 'spy', 'baron', 'scarletwoman', 'imp'];
function harness(role: string, forced = false) {
  const registry = createCharacterRegistry(officialCharacters.filter(plugin => [...baseScript, role, 'philosopher'].includes(plugin.id)));
  const state = testState('night', 1, [testPlayer(1, { role }), testPlayer(2, { role: 'spy', alignment: 'evil' }),
    testPlayer(3, { role: 'recluse' }), testPlayer(4, { role: 'imp', alignment: 'evil' }), testPlayer(5, { role: 'monk' }),
    testPlayer(6, { role: 'chef' }), testPlayer(7, { role: 'saint' })]);
  if (role === 'king') state.players.slice(3).forEach(player => { player.alive = false; });
  const questions: StorytellerQuestion[] = [];
  let form!: InformationPlanForm;
  let plan!: RegistrationPlan;
  const registrationAnswers: RegistrationOption[] = [];
  const gateway: DecisionGateway = { closed: false, pending: () => [], answer() {}, abandon() {}, close() {}, async open(request) {
    if (request.kind === 'choose') return request.parse([2, 3]);
    const question = request.question as StorytellerQuestion;
    questions.push(question);
    if (question.type === 'registerPlayer' && registrationAnswers.length) return request.parse(registrationAnswers.shift()!);
    if (question.type === 'freeform' && question.form?.type === 'confirmation') return request.parse({ confirmed: true });
    if (question.type !== 'freeform' || question.form?.type !== 'informationPlan') throw new Error('irrelevant identities must not force registration preselection');
    expect(state.journal.entries.some(entry => entry.event.type === 'information.received' || role !== 'juggler' && entry.event.type === 'registration.resolved')).toBe(false);
    form = question.form;
    const option = form.plan.options[0]!;
    return request.parse({ planId: form.plan.id, revision: form.plan.revision, optionId: option.id });
  } };
  const host = createTestHost(state, registry, gateway);
  if (role === 'balloonist') host.pluginStates.set(1, { balloonist: { previousSeat: 2 } });
  if (role === 'fortuneteller') host.pluginStates.set(1, { fortuneTeller: { redHerringSeat: 5 } });
  const context = () => {
    const ctx = host.factory.buildNightContext({ owner: state.players[0]!, role, nightNumber: 2,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
    const prepare = ctx.registration.prepare;
    return { ...ctx, informationPolicy: { falseTownsfolk: forced }, registration: { ...ctx.registration, async prepare(...args: Parameters<typeof prepare>) {
      plan = await prepare(...args); return plan;
    } } } as NightContext;
  };
  return { state, host, context, questions, registrationAnswers, plan: () => plan, form: () => form, async run() {
    const plugin = registry.get(role)!;
    await (plugin.hooks.onNight ?? plugin.hooks.onFirstNight)!(context());
  } };
}

it.each(['clockmaker', 'knight', 'fortuneteller', 'balloonist', 'king'].flatMap(role => [false, true].map(forced => ({ role, forced }))))('$role keeps all legal information and valid evidence without preselecting irrelevant role identities, Vortox: $forced', async ({ role, forced }) => {
  const h = harness(role, forced); await h.run();
  expect(h.questions).toHaveLength(1);
  const plan = h.plan(), form = h.form();
  if (role === 'balloonist') expect(plan.queries.some(query => query.targetSeat === 2 && query.purpose === 'balloonistCandidate')).toBe(true);
  const seats = h.state.players.map(player => player.seat);
  const all: GameInformation[] = role === 'clockmaker' ? [0, 1, 2, 3].map(count => ({ type: 'demonMinionDistance', count }))
    : role === 'knight' ? seats.flatMap(a => seats.filter(b => b > a).map(b => ({ type: 'knightPlayers' as const, players: [{ seat: a }, { seat: b }] as [{seat:number},{seat:number}] })))
    : role === 'fortuneteller' ? [false, true].map(yes => ({ type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes }))
    : role === 'balloonist' ? seats.map(seat => ({ type: 'balloonistPlayer', player: { seat } }))
    : h.context().scriptRoles.map(role => ({ type: 'kingRole', role: role.id }));
  function truth(message: GameInformation, identities: ReadonlyMap<string, RegisteredIdentity>) {
    const values = [...identities.values()];
    if (message.type === 'demonMinionDistance') {
      const distances = values.filter(identity => identity.team === 'demon').flatMap(demon => values.filter(identity => identity.team === 'minion')
        .map(minion => circleDistance(seats, demon.seat, minion.seat)));
      return message.count === (distances.length ? Math.min(...distances) : 0);
    }
    if (message.type === 'knightPlayers') return message.players.every(player => values.find(identity => identity.seat === player.seat)!.team !== 'demon');
    if (message.type === 'demonAmongTwo') return message.yes === values.some(identity => identity.team === 'demon');
    if (message.type === 'kingRole') return values.some(identity => identity.role === message.role);
    if (message.type === 'balloonistPlayer') {
      const previous = plan.queries.find(query => query.purpose === 'balloonistPrevious')!;
      const candidate = plan.queries.find(query => query.purpose === 'balloonistCandidate' && query.targetSeat === message.player.seat)!;
      return identities.get(previous.id)!.team !== identities.get(candidate.id)!.team;
    }
    return false;
  }
  const legal = new Set<string>();
  function enumerate(index: number, identities: Map<string, RegisteredIdentity>) {
    const query = plan.queries[index];
    if (!query) { for (const message of all) if (truth(message, identities) !== forced) legal.add(JSON.stringify(message)); return; }
    for (const candidate of query.candidates) enumerate(index + 1, new Map([...identities, [query.id, candidate]]));
  }
  enumerate(0, new Map());
  expect(form.plan.options.map(option => JSON.stringify(option.message)).sort()).toEqual([...legal].sort());
  for (const option of form.plan.options) for (const id of option.registrationVariantIds) {
    const changes = form.registrationVariants.find(variant => variant.id === id)!.changes;
    const identities = new Map(plan.queries.map(query => {
      const change = changes.find(change => change.queryId === query.id);
      return [query.id, change ? { ...query.actual, ...change, seat: query.targetSeat } : query.actual];
    }));
    expect(truth(option.message, identities)).toBe(!forced);
  }
});

it('Juggler evaluates each spoken guess with its own registration scope, including repeated targets', async () => {
  const h = harness('juggler');
  h.state.phase = 'day';
  h.registrationAnswers.push({ role: 'monk' }, { role: 'chef' });
  const plugin = officialCharacters.find(plugin => plugin.id === 'juggler')!;
  await plugin.hooks.onPublicClaim!(h.host.factory.buildContext(h.state.players[0]!), { player: { seat: 1, alive: true },
    claim: { type: 'roleGuess', guesses: [{ target: { seat: 2, alive: true }, role: 'monk' }, { target: { seat: 2, alive: true }, role: 'chef' }] } });
  h.state.phase = 'night';
  await h.run();
  expect(h.form().plan.options.map(option => option.message)).toEqual([{ type: 'jugglerCount', count: 2 }]);
  const registrations = h.state.journal.entries.flatMap(entry => entry.event.type === 'registration.resolved' ? [entry.event] : []);
  expect(registrations).toHaveLength(2);
  expect(registrations.map(event => event.query?.comparedRole)).toEqual(['monk', 'chef']);
  expect(registrations[0]!.query?.queryId).not.toBe(registrations[1]!.query?.queryId);
});

it.each([undefined, { role: 'recluse', effective: true }, { role: 'recluse', effective: false }])('Philosopher provides pure registration candidates for both unspent and acquired abilities: %j', async acquisition => {
  const h = harness('chef');
  h.state.players[2]!.role = 'philosopher';
  h.host.pluginStates.set(3, acquisition ? { philosopher: acquisition } : {});
  if (acquisition) await h.host.factory.buildContext(h.state.players[2]!).grantAbility!({role: acquisition.role,
    mode: acquisition.effective ? 'actual' : 'simulated', statePath: ['philosopherAbility'], impairmentMode: 'owner'});
  const ctx = h.host.factory.buildContext(h.state.players[0]!);
  await ctx.action.run('information', async () => {
    const before = JSON.stringify([...h.host.pluginStates]);
    const journalSize = h.state.journal.entries.length;
    const plan = await ctx.registration.prepare([{ player: { seat: 3, alive: true }, reading: 'role' }, { player: { seat: 3, alive: true }, reading: 'alignment' }]);
    expect(JSON.stringify([...h.host.pluginStates])).toBe(before);
    expect(h.state.journal.entries).toHaveLength(journalSize);
    expect(h.questions).toEqual([]);
    expect(plan.queries[0]!.candidates.some(identity => identity.team === 'demon')).toBe(acquisition?.effective === true);
    expect(plan.queries[1]!.candidates.some(identity => identity.alignment === 'evil')).toBe(acquisition?.effective === true);
    expect(plan.queries[0]!.actual).toMatchObject({ role: 'philosopher', team: 'townsfolk' });
    await ctx.registration.commit(plan, plan.queries.map(query => ({ queryId: query.id, identity: query.candidates.at(-1)! })));
    expect(h.state.players[2]!.role).toBe('philosopher');
  });
});

it('Slayer settles the selected Recluse registration through the real death pipeline without changing the target character', async () => {
  const h = harness('slayer');
  h.state.phase = 'day';
  h.registrationAnswers.push({ team: 'demon' });
  const plugin = officialCharacters.find(plugin => plugin.id === 'slayer')!;
  await plugin.hooks.onPublicClaim!(h.host.factory.buildContext(h.state.players[0]!), { player: { seat: 1, alive: true },
    claim: { type: 'slayer', target: 3, intentId: 'registered-shot' } });
  expect(h.state.players[2]).toMatchObject({ role: 'recluse', alive: false });
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({ event: expect.objectContaining({
    type: 'registration.resolved', seat: 3, reading: 'team', after: expect.objectContaining({ role: 'recluse', team: 'demon' }),
  }) }));
  expect(h.registrationAnswers).toEqual([]);
});

import { expect, it } from 'vitest';
import type { CharacterPlugin, DecisionGateway, GameInformation, InformationPlanForm, NightContext, RegisteredIdentity, RegistrationPlan, StorytellerQuestion } from '@ticktale/core';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createCharacterRegistry, officialCharacters } from '../src/registry.js';
import { investigator } from '../src/townsfolk/investigator.js';
import { librarian } from '../src/townsfolk/librarian.js';
import { washerwoman } from '../src/townsfolk/washerwoman.js';
import { informationEqual } from '../src/validation/fake-info.js';

const troubleBrewing = new Set(['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'undertaker', 'monk', 'ravenkeeper', 'virgin', 'slayer', 'soldier', 'mayor', 'butler', 'drunk', 'recluse', 'saint', 'poisoner', 'spy', 'baron', 'scarletwoman', 'imp']);
const pair = (a: number, b: number, role: string): GameInformation => ({ type: 'twoPlayersOneRole', players: [{ seat: a }, { seat: b }], role });

it('涡流在场且剧本无外来者时，确认后跳过图书管理员的告知，不发送真实的零信息', async () => {
  const roles = ['librarian', 'soldier', 'slayer', 'poisoner', 'vortox'];
  const registry = createCharacterRegistry(officialCharacters.filter(role => roles.includes(role.id)));
  const state = testState('night', 0, roles.map((role, i) => testPlayer(i + 1, { role, alignment: i < 3 ? 'good' : 'evil' })));
  const questions: unknown[] = [];
  const host = createTestHost(state, registry, {
    closed: false, pending: () => [], answer() {}, abandon() {}, close() {},
    async open(request) {
      questions.push(request.question);
      return request.parse({ confirmed: true });
    },
  });
  const ctx = host.factory.buildNightContext({ owner: state.players[0]!, role: librarian.id, nightNumber: 1,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  await librarian.hooks.onFirstNight!(ctx);
  expect(questions).toMatchObject([{ form: { type: 'confirmation' }, reference: { manualConfirmation: true } }]);
  expect(state.journal.entries.some(entry => entry.event.type === 'information.received')).toBe(false);
});

async function run(plugin: CharacterPlugin, desired: GameInformation, configure?: (ctx: NightContext, state: ReturnType<typeof testState>) => NightContext,
  maladies: { seat: number; kind: 'poisoned' | 'drunk' }[] = []) {
  const registry = createCharacterRegistry(officialCharacters.filter(role => troubleBrewing.has(role.id)));
  const state = testState('night', 1, [testPlayer(1, { role: plugin.id }), testPlayer(2, { role: 'spy', alignment: 'evil' }),
    testPlayer(3, { role: 'recluse' }), testPlayer(4, { role: 'imp', alignment: 'evil' }), testPlayer(5, { role: 'monk' })]);
  const questions: StorytellerQuestion[] = [];
  let form!: InformationPlanForm;
  let registration!: RegistrationPlan;
  let ctx!: NightContext;
  const gateway: DecisionGateway = { closed: false, pending: () => [], answer() {}, abandon() {}, close() {}, async open(request) {
    const question = request.question as StorytellerQuestion;
    questions.push(question);
    if (question.type !== 'freeform' || question.form?.type !== 'informationPlan') throw new Error('normal first-night information must not preselect a registration');
    expect(state.journal.entries.filter(entry => entry.event.type === 'registration.resolved' || entry.event.type === 'information.received')).toEqual([]);
    form = question.form;
    expect(() => request.parse(desired)).toThrow();
    // Compare the role-specific solver to exhaustive legal registrations on this real
    // script, and verify every transmitted evidence variant rather than just its default.
    const team = plugin === investigator ? 'minion' : plugin === librarian ? 'outsider' : 'townsfolk';
    const absentType = plugin === investigator ? 'noMinions' : plugin === librarian ? 'noOutsiders' : 'noTownsfolk';
    const domain: GameInformation[] = [{ type: absentType }];
    for (const first of state.players) for (const second of state.players.filter(player => player.seat > first.seat)) {
      for (const role of ctx.scriptRoles.filter(role => role.team === team)) domain.push(pair(first.seat, second.seat, role.id));
    }
    const isTrue = (message: GameInformation, identities: readonly RegisteredIdentity[]) => message.type === absentType
      ? !identities.some(identity => identity.team === team)
      : message.type === 'twoPlayersOneRole' && identities.some(identity => identity.team === team && identity.role === message.role && message.players.some(player => player.seat === identity.seat));
    const forced = !!ctx.informationPolicy?.falseTownsfolk;
    const impaired = ctx.ability.mode === 'simulated' || ctx.self.status.drunk || ctx.self.status.poisoned;
    const legal = new Set<string>();
    const enumerate = (index: number, identities: RegisteredIdentity[]) => {
      if (index === registration.queries.length) {
        for (const message of domain) if (forced ? !isTrue(message, identities) : impaired || isTrue(message, identities)) legal.add(JSON.stringify(message));
      } else for (const identity of registration.queries[index]!.candidates) enumerate(index + 1, [...identities, identity]);
    };
    enumerate(0, []);
    expect(form.plan.options.map(option => JSON.stringify(option.message)).sort()).toEqual([...legal].sort());
    for (const option of form.plan.options) for (const id of option.registrationVariantIds) {
      const changes = form.registrationVariants.find(variant => variant.id === id)!.changes;
      const identities = registration.queries.map(query => {
        const change = changes.find(change => change.queryId === query.id);
        return change ? { ...query.actual, ...change, seat: query.targetSeat } : query.actual;
      });
      expect(forced ? !isTrue(option.message, identities) : impaired || isTrue(option.message, identities)).toBe(true);
    }
    const option = form.plan.options.find(option => informationEqual(option.message, desired));
    if (!option) throw new Error('requested information is not legal');
    return request.parse({ planId: form.plan.id, revision: form.plan.revision, optionId: option.id });
  } };
  const host = createTestHost(state, registry, gateway);
  if (maladies.length) await host.factory.buildContext(state.players[0]!).update(draft => {
    for (const malady of maladies) draft.effects.create({ target: malady.seat, kind: malady.kind });
  });
  ctx = host.factory.buildNightContext({ owner: state.players[0]!, role: plugin.id, nightNumber: 1,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  if (configure) ctx = configure(ctx, state);
  const prepare = ctx.registration.prepare;
  ctx = { ...ctx, registration: { ...ctx.registration, async prepare(...args) { registration = await prepare(...args); return registration; } } };
  await plugin.hooks.onFirstNight!(ctx);
  expect(questions).toHaveLength(1);
  expect(state.journal.entries.flatMap(entry => entry.event.type === 'information.received' ? [entry.event.actualMessage] : [])).toEqual([desired]);
  return { state, form };
}

it.each([
  { plugin: investigator, message: pair(3, 4, 'poisoner'), seat: 3, role: 'poisoner' },
  { plugin: washerwoman, message: pair(2, 4, 'ravenkeeper'), seat: 2, role: 'ravenkeeper' },
  { plugin: librarian, message: pair(2, 4, 'drunk'), seat: 2, role: 'drunk' },
])('$plugin.id keeps every legal pair available with actual Spy and Recluse abilities, committing only the chosen evidence', async ({ plugin, message, seat, role }) => {
  const { state, form } = await run(plugin, message);
  expect(form.plan.defaultOptionId).toBeUndefined();
  const changes = state.journal.entries.flatMap(entry => entry.event.type === 'registration.resolved' ? [entry.event] : []);
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({ seat, after: { role }, reading: 'role' });
  const messages = form.plan.options.map(option => option.message);
  if (plugin === investigator) {
    expect(messages).not.toContainEqual(pair(2, 4, 'poisoner')); // Spy cannot register as a different Minion.
    expect(messages).toContainEqual(pair(2, 4, 'spy'));
  }
  if (plugin === washerwoman) expect(messages).not.toContainEqual(pair(3, 4, 'ravenkeeper')); // Recluse cannot register as Townsfolk.
  if (plugin === librarian) expect(messages).not.toContainEqual(pair(3, 4, 'drunk')); // Recluse cannot become another Outsider.
});

it('Librarian zero requires all in-play Outsiders to register outside that type in this query', async () => {
  const { state } = await run(librarian, { type: 'noOutsiders' });
  const changes = state.journal.entries.flatMap(entry => entry.event.type === 'registration.resolved' ? [entry.event] : []);
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({ seat: 3, before: { role: 'recluse' } });
  expect(changes[0]!.after).not.toMatchObject({ team: 'outsider' });
});

it.each([
  { plugin: librarian, type: 'noOutsiders' },
  { plugin: investigator, type: 'noMinions' },
] as const)('$plugin.id defaults to the sole absence answer when no player can register as its target type', async ({ plugin, type }) => {
  const { form } = await run(plugin, { type }, (ctx, state) => {
    state.players[1]!.role = 'monk';
    state.players[2]!.role = 'soldier';
    return ctx;
  });
  expect(form.plan.options.map(option => option.message)).toEqual([{ type }]);
  expect(form.plan.defaultOptionId).toBe(form.plan.options[0]!.id);
});

it('dead players remain eligible first-knowledge targets and retain their misregistration ability', async () => {
  await run(investigator, pair(3, 4, 'poisoner'), (ctx, state) => {
    state.players[2]!.alive = false;
    return { ...ctx, players: ctx.players.map(player => player.seat === 3 ? { ...player, alive: false } : player) };
  });
});

it.each([false, true])('Vortox can negate a Spy hit only with an authorized non-Minion registration, source poisoned: %s', async poisoned => {
  const { state, form } = await run(investigator, pair(2, 4, 'spy'), ctx => ({ ...ctx, informationPolicy: { falseTownsfolk: true } }), poisoned ? [{ seat: 1, kind: 'poisoned' }] : []);
  const changes = state.journal.entries.flatMap(entry => entry.event.type === 'registration.resolved' ? [entry.event] : []);
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({ seat: 2, before: { role: 'spy' } });
  expect(changes[0]!.after).toMatchObject({ team: expect.stringMatching(/^(townsfolk|outsider)$/) });
  expect(form.plan.options.map(option => option.message)).not.toContainEqual(pair(1, 5, 'investigator'));
});

it.each(['poisoned', 'drunk'] as const)('a %s registrar cannot create a false identity hit', async kind => {
  const { state, form } = await run(investigator, pair(2, 4, 'spy'), undefined, [{ seat: 3, kind }]);
  expect(form.plan.options.map(option => option.message)).not.toContainEqual(pair(3, 4, 'poisoner'));
  expect(state.journal.entries.some(entry => entry.event.type === 'registration.resolved')).toBe(false);
  const washer = await run(washerwoman, pair(4, 5, 'monk'), undefined, [{ seat: 2, kind }]);
  expect(washer.form.plan.options.map(option => option.message)).not.toContainEqual(pair(2, 4, 'ravenkeeper'));
});

it('an impaired information source can send arbitrary information without inventing registration changes', async () => {
  const { state } = await run(investigator, pair(1, 4, 'poisoner'), undefined, [{ seat: 1, kind: 'poisoned' }]);
  expect(state.journal.entries.some(entry => entry.event.type === 'registration.resolved')).toBe(false);
});

it('a fixed dead Outsider prevents Librarian zero even if the Recluse can register as a Minion', async () => {
  const { form } = await run(librarian, pair(4, 5, 'drunk'), (ctx, state) => {
    state.players[4]!.role = 'drunk';
    state.players[4]!.alive = false;
    return ctx;
  });
  expect(form.plan.options.map(option => option.message)).not.toContainEqual({ type: 'noOutsiders' });
});

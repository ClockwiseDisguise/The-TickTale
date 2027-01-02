import {expect, it} from 'vitest';
import {createGameEngine, randomSetupPresets, setupRequirements, statusOf, validateSetup, type CharacterPlugin, type GameId, type RandomSource} from '@ticktale/core';
import {createStubDecisionGateway} from '@ticktale/core/testing';
import {officialInteractions} from '../src/interactions/index.js';
import {makeRegistry} from '../../core/test/night-test-kit.js';
import {alchemist} from '../src/townsfolk/alchemist.js';
import {summoner} from '../src/minions/summoner.js';
import {baron} from '../src/minions/baron.js';
import {godfather} from '../src/minions/godfather.js';
import {ganshiren} from '../src/minions/ganshiren.js';
import {xaan} from '../src/minions/xaan.js';
const roles: CharacterPlugin[] = [alchemist, summoner, {id: 'demon', team: 'demon', hooks: {}}, {id: 'minion', team: 'minion', hooks: {}},
  ...Array.from({length: 3}, (_, i) => ({id: `town-${i}`, team: 'townsfolk' as const, hooks: {}}))];
const registry = makeRegistry(roles);
const random: RandomSource = {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values};
it('an explicit Alchemist ability preparation declares the no-Demon bag before initialization', () => {
  const result = validateSetup({script: {roles: roles.map(p => p.id), minPlayers: 5, maxPlayers: 5},
    seats: ['alchemist', 'town-0', 'town-1', 'town-2', 'minion'].map((role, i) => ({seat: i + 1, role})),
    setupChoices: new Map([[1, {ability: 'summoner'}]])}, {registry});
  expect(result.issues).toEqual([]);
});
it('ordinary Alchemist setup keeps its previous composition without requiring a new preparation answer', () => {
  const result = validateSetup({script: {roles: roles.map(p => p.id), minPlayers: 5, maxPlayers: 5},
    seats: ['alchemist', 'town-0', 'town-1', 'minion', 'demon'].map((role, i) => ({seat: i + 1, role})), setupChoices: new Map()}, {registry});
  expect(result.issues).toEqual([]);
});
it('炼金术士仅可预选会改变初始牌袋的配方', () => {
  const pool = [...roles, baron, godfather, xaan, ganshiren];
  const view = { registry: makeRegistry(pool), scriptRoles: pool.map(role => role.id), seats: [{ seat: 1, role: 'alchemist' }] };
  const [requirement] = setupRequirements('alchemist', view);
  expect(requirement?.candidates(view)).toEqual(['summoner', 'baron', 'godfather', 'xaan', 'ganshiren']);
});
it('普通配方不在随机发牌时分配，进入首夜后再由说书人指定', async () => {
  const script = { roles: ['alchemist', 'town-0', 'town-1', 'minion', 'demon'], minPlayers: 5, maxPlayers: 5 };
  const seats = randomSetupPresets(script, 5, registry, random)!;
  const owner = seats.find(seat => seat.role === 'alchemist')!;
  expect(owner).not.toHaveProperty('choices.ability');
  expect(setupRequirements('alchemist', { registry, scriptRoles: script.roles, seats })).toEqual([]);
  const engine = createGameEngine({ registry, random, deferFirstNight: true, gateway: createStubDecisionGateway(['minion']) });
  await engine.start({gameId: 'ordinary-alchemist' as GameId, script, seats, setupChoices: new Map(), options: {spectatorVisibility: 'public'}});
  expect(engine.state.grantedAbilities ?? []).toEqual([]);
  await engine.dispatch({type: 'enterNight', actor: {kind: 'storyteller'}});
  expect(engine.state.grantedAbilities).toMatchObject([{seat: owner.seat, role: 'minion'}]);
});
it('旧档中的普通配方可回放，首夜不再重复追问', async () => {
  const script = { roles: ['alchemist', 'town-0', 'town-1', 'minion', 'demon'], minPlayers: 5, maxPlayers: 5 };
  const engine = createGameEngine({ registry, random, gateway: createStubDecisionGateway([]) });
  await engine.start({gameId: 'legacy-alchemist' as GameId, script, options: {spectatorVisibility: 'public'},
    seats: script.roles.map((role, i) => ({seat: i + 1, role})), setupChoices: new Map([[1, {ability: 'minion'}]])});
  expect(engine.state.grantedAbilities).toMatchObject([{seat: 1, role: 'minion'}]);
});
it('旧档已选的炼金术士配方仍受在场与不在场限制', () => {
  const restricted = ['spy', 'widow', 'wraith', 'marionette', 'organgrinder', 'mastermind'];
  const registry = makeRegistry([...roles, ...restricted.map(id => ({ id, team: 'minion' as const, hooks: {} }))]);
  const candidates = alchemist.setup!.requirements![0]!.candidates;
  const view = { registry, scriptRoles: [...roles.map(role => role.id), ...restricted], seats: [{ seat: 1, role: 'alchemist' }] };
  const absent = candidates(view);
  expect(restricted.filter(role => absent.includes(role))).toEqual(['mastermind']);
  const present = candidates({ ...view, seats: restricted.map((role, i) => ({ seat: i + 2, role })) });
  expect(restricted.filter(role => present.includes(role))).toEqual(restricted.slice(0, -1));
});
it('a prepared Alchemist Baron adds two Outsiders to the initial bag', () => {
  const pool = [...roles, baron, { id: 'outsider-a', team: 'outsider' as const, hooks: {} },
    { id: 'outsider-b', team: 'outsider' as const, hooks: {} }];
  const registry = makeRegistry(pool);
  const request = { script: { roles: pool.map(role => role.id), minPlayers: 5, maxPlayers: 5 },
    seats: ['alchemist', 'outsider-a', 'outsider-b', 'minion', 'demon'].map((role, i) => ({ seat: i + 1, role })),
    setupChoices: new Map([[1, { ability: 'baron' }]]) };
  expect(validateSetup(request, { registry }).issues).toEqual([]);
  expect(validateSetup({ ...request, seats: ['alchemist', 'town-0', 'town-1', 'minion', 'demon']
    .map((role, i) => ({ seat: i + 1, role })) }, { registry }).issues.length).toBeGreaterThan(0);
});
it.each([['godfather', -1, 0], ['godfather', 1, 2], ['xaan', undefined, 2]] as const)(
  'prepared Alchemist %s applies outsider modifier %s', (ability, adjustment, outsiders) => {
    const pool = [...roles, godfather, xaan, { id: 'outsider-a', team: 'outsider' as const, hooks: {} },
      { id: 'outsider-b', team: 'outsider' as const, hooks: {} }];
    const bag = ['alchemist', ...Array.from({ length: 3 - outsiders }, (_, i) => `town-${i}`),
      ...['outsider-a', 'outsider-b'].slice(0, outsiders), 'minion', 'demon'];
    expect(validateSetup({ script: { roles: pool.map(role => role.id), minPlayers: 6, maxPlayers: 6 },
      seats: bag.map((role, i) => ({ seat: i + 1, role })), setupChoices: new Map([[1, { ability }]]),
      outsiderChoices: adjustment === undefined ? new Map() : new Map([[1, adjustment]]) },
    { registry: makeRegistry(pool) }).issues).toEqual([]);
  });
it('炼金术士获得限，首夜自毒延续至白天，其他镇民的毒随来源失效而暂停', async () => {
  const pool = [...roles, xaan, { id: 'outsider', team: 'outsider' as const, hooks: {} }];
  const engine = createGameEngine({registry: makeRegistry(pool), random, deferFirstNight: true,
    gateway: createStubDecisionGateway([], { autoConfirm: true })});
  await engine.start({gameId: 'alchemist-xaan' as GameId, script: {roles: pool.map(p => p.id), minPlayers: 5, maxPlayers: 5},
    seats: ['alchemist', 'town-0', 'outsider', 'minion', 'demon'].map((role, i) => ({seat: i + 1, role})),
    setupChoices: new Map([[1, {ability: 'xaan'}]]), options: {spectatorVisibility: 'public'}});
  const actor = {kind: 'storyteller'} as const;
  const poisoned = () => engine.state.players.filter(p => statusOf(p).poisoned).map(p => p.seat);
  await engine.dispatch({type: 'enterNight', actor});
  expect(poisoned()).toEqual([1]);
  await engine.dispatch({type: 'enterDay', actor});
  expect(poisoned()).toEqual([1]);
});
it('the engine initializes a prepared Alchemist Summoner without a Demon or Summoner bluffs', async () => {
  Object.assign(registry, {interactions: officialInteractions});
  const engine = createGameEngine({registry, random, gateway: createStubDecisionGateway([], {autoConfirm: true})});
  await engine.start({gameId: 'prepared-alchemist' as GameId, script: {roles: roles.map(p => p.id), minPlayers: 5, maxPlayers: 5},
    seats: ['alchemist', 'town-0', 'town-1', 'town-2', 'minion'].map((role, i) => ({seat: i + 1, role})),
    setupChoices: new Map([[1, {ability: 'summoner'}]]), options: {spectatorVisibility: 'public'}});
  expect(engine.state.status).toBe('running');
  expect(engine.state.grantedAbilities).toEqual(expect.arrayContaining([expect.objectContaining({seat: 1, role: 'summoner'})]));
  expect(engine.state.journal.entries.some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'demonBluffs')).toBe(false);
});

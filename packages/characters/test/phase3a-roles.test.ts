import {expect, it} from 'vitest';
import {createGameEngine, createInteractionRegistry, createNightScheduler, runNight, type CharacterPlugin, type GameId, type InteractionRegistry} from '@ticktale/core';
import {createStubDecisionGateway} from '@ticktale/core/testing';
import {makeRegistry, testPlayer, testState} from '../../core/test/night-test-kit.js';
import {createTestHost} from '../../core/test/production-test-host.js';
import {officialInteractions} from '../src/interactions/index.js';
import {engineer} from '../src/townsfolk/engineer.js';
import {hatter} from '../src/outsiders/hatter.js';
import {kazali} from '../src/demons/kazali.js';
import {bountyHunter} from '../src/townsfolk/bounty-hunter.js';
import {huntsman} from '../src/townsfolk/huntsman.js';
import {damsel} from '../src/outsiders/damsel.js';
import {king} from '../src/townsfolk/king.js';
import {choirboy} from '../src/townsfolk/choirboy.js';
import {drunk} from '../src/outsiders/drunk.js';
import {marionette} from '../src/minions/marionette.js';

const extra: CharacterPlugin[] = [
  {id: 'plain', team: 'townsfolk', hooks: {}}, {id: 'minion-a', team: 'minion', hooks: {}},
  {id: 'minion-b', team: 'minion', hooks: {}}, {id: 'demon-a', team: 'demon', hooks: {}}, {id: 'demon-b', team: 'demon', hooks: {}},
];
function fixture(role: string, answers: unknown[], roles = [role, 'minion-a', 'minion-b', 'demon-a', 'plain'], interactions: InteractionRegistry = officialInteractions) {
  const registry = makeRegistry([engineer, hatter, kazali, bountyHunter, ...extra]); Object.assign(registry, {interactions});
  const state = testState('night', 1, roles.map((role, index) => testPlayer(index + 1, {role, alignment: ['demon', 'minion'].includes(registry.get(role)!.team) ? 'evil' : 'good'})));
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, {autoConfirm: true}));
  const ctx = (seat = 1) => host.factory.buildContext(state.players[seat - 1]!);
  const night = async () => { const scheduler = createNightScheduler(state, registry); await runNight(state, {registry, scheduler, buildContext: r => host.factory.buildNightContext(r)}); };
  return {registry, state, host, ctx, night};
}
it('Engineer collects a full Minion plan and swaps the two tokens atomically', async () => {
  const h = fixture('engineer', [['minion-b', 'minion-a'], [2]]);
  await h.night(); expect(h.state.players.slice(1, 3).map(p => p.role)).toEqual(['minion-b', 'minion-a']);
  expect(h.state.players.slice(1, 3).map(p => p.alignment)).toEqual(['evil', 'evil']);
});
it('rejects duplicate and mixed Engineer plans before changing a player', async () => {
  for (const roles of [['minion-a','minion-a'], ['demon-a','minion-a']]) {
    const h = fixture('engineer', [roles]);
    await expect(h.night()).rejects.toThrow(/scripted answer did not pass validation/);
    expect(h.state.players.slice(1, 3).map(p => p.role)).toEqual(['minion-a','minion-b']);
  }
});
it('Engineer assigns the only Minion without a redundant seat decision', async () => {
  const h = fixture('engineer', ['minion-b'], ['engineer', 'plain', 'plain', 'demon-a', 'minion-a']);
  await h.night();
  expect(h.state.players[4]!.role).toBe('minion-b');
  expect(h.state.journal.entries.filter(e => e.event.type === 'identity.changed')).toHaveLength(1);
});
it('Engineer uses a single Demon plan once per ability instance', async () => {
  const h = fixture('engineer', ['demon-b']); await h.night();
  expect(h.state.players[3]!.role).toBe('demon-b'); h.state.dayNumber++; await h.night();
  expect(h.state.journal.entries.filter(e => e.event.type === 'identity.changed')).toHaveLength(1);
});
it('a poisoned Engineer spends the choice but never changes another player', async () => {
  const h = fixture('engineer', ['demon-b']); await h.ctx(4).update(d => {d.effects.create({target: 1, kind: 'poisoned'});});
  await h.night(); expect(h.state.players[3]!.role).toBe('demon-a');
  expect(h.host.pluginStates.get(1)?.engineerUsed).toBe(true);
});
it('an actually living Engineer can use its ability while registered dead', async () => {
  const h = fixture('engineer', ['demon-b']); await h.ctx().appearDead(); await h.night();
  expect(h.state.players[3]!.role).toBe('demon-b');
});
it('a Hatter killed while healthy allows the evil players to exchange their tokens that night', async () => {
  const h = fixture('hatter', ['minion-b', 'minion-a', null]); h.state.phase = 'day';
  await h.ctx(4).kill(h.state.players[0]!); h.state.phase = 'night'; await h.night();
  expect(h.state.players.slice(1, 3).map(p => p.role)).toEqual(['minion-b', 'minion-a']);
});
it('a poisoned Hatter death never opens the replacement choices', async () => {
  const h = fixture('hatter', []); h.state.phase = 'day'; await h.ctx(4).update(d => {d.effects.create({target: 1, kind: 'poisoned'});});
  await h.ctx(4).kill(h.state.players[0]!); h.state.phase = 'night'; await h.night();
  expect(h.state.players.slice(1, 3).map(p => p.role)).toEqual(['minion-a', 'minion-b']);
});
it('Kazali has an ordinary single-target Demon kill after the first night', async () => {
  const h = fixture('kazali', [[5]]); await h.night(); expect(h.state.players[4]!.alive).toBe(false);
  expect(h.state.journal.entries.some(e => e.event.type === 'life.changed' && !e.event.alive)).toBe(true);
});
it('Kazali replaces an initial Bounty Hunter before any alignment setup and preserves the Drunk deal', async () => {
  const registry = makeRegistry([kazali, bountyHunter, huntsman, damsel, king, choirboy, drunk, ...extra]);
  Object.assign(registry, {interactions: officialInteractions});
  const initial = ['kazali', 'bountyhunter', 'huntsman', 'damsel', 'choirboy', 'king', 'drunk'];
  let dealt: ReadonlyMap<number, {role: string; alignment: string}> | undefined;
  const engine = createGameEngine({registry, deferFirstNight: true,
    gateway: createStubDecisionGateway([[2], 'minion-a', []], {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values},
    onDealt: identities => {dealt = identities;},
  });
  await engine.start({gameId: 'kazali-deferred' as GameId, script: {roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 15},
    seats: initial.map((role, index) => ({seat: index + 1, role})), setupChoices: new Map([[7, {disguise: 'plain'}]]), options: {spectatorVisibility: 'public'}});
  expect(dealt?.get(7)).toEqual({role: 'plain', alignment: 'good'});
  expect(engine.state.players.filter(player => player.alignment === 'evil')).toHaveLength(1);
  await engine.dispatch({type: 'enterNight', actor: {kind: 'storyteller'}});
  expect(engine.state.players[1]).toMatchObject({role: 'minion-a', alignment: 'evil'});
  expect(engine.state.players.filter(player => player.alignment === 'evil')).toHaveLength(2);
  expect(engine.state.journal.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 7
    && entry.event.actualMessage.type === 'identity').map(entry => entry.event.type === 'information.received' ? entry.event.actualMessage : null)).toEqual([{type: 'identity', role: 'plain', alignment: 'good'}]);
});
it('a Bounty Hunter left by the initial Kazali assignment creates exactly one evil Townsfolk', async () => {
  const h = fixture('engineer', [[1]], ['engineer', 'minion-a', 'minion-b', 'demon-a', 'bountyhunter']);
  await h.ctx().gameFlags.set('interaction.kazali.initialParticipants', h.ctx().players.map(player => ({seat: player.seat, role: player.role, instance: h.ctx().abilityInstanceIdFor(player)})));
  await bountyHunter.hooks.onSetup!(h.ctx(5)); await bountyHunter.hooks.onSetup!(h.ctx(5));
  expect(h.state.players.filter(player => player.alignment === 'evil' && h.registry.get(player.role)?.team === 'townsfolk').map(player => player.seat)).toEqual([1]);
});
it('a granted Engineer obeys its own none impairment policy rather than its poisoned carrier', async () => {
  const h = fixture('plain', ['demon-b']);
  await h.ctx().grantAbility!({role: 'engineer', impairmentMode: 'none', granter: null});
  await h.ctx(4).update(draft => {draft.effects.create({target: 1, kind: 'poisoned'});});
  await h.night(); expect(h.state.players[3]!.role).toBe('demon-b'); expect(h.state.players[0]!.role).toBe('plain');
});
it('Hatter retries a conflicting full plan without committing any intermediate replacement', async () => {
  const h = fixture('hatter', ['minion-b', null, null, 'minion-b', 'minion-a', null]); h.state.phase = 'day';
  await h.ctx(4).kill(h.state.players[0]!); h.state.phase = 'night'; await h.night();
  expect(h.state.players.slice(1, 3).map(player => player.role)).toEqual(['minion-b', 'minion-a']);
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'identity.changed')).toHaveLength(2);
});
it('gaining Kazali during play runs no initial Minion assignment', async () => {
  const h = fixture('plain', [[5]]); await h.ctx().grantAbility!({role: 'kazali', granter: null});
  await h.night(); expect(h.state.players[4]!.alive).toBe(false);
  expect(h.state.players.slice(1, 3).map(player => player.role)).toEqual(['minion-a', 'minion-b']);
});
it('deferred Kazali creates a neighboring Marionette without ever delivering its true character', async () => {
  const plainRoles: CharacterPlugin[] = ['plain', 'plain-2', 'plain-3', 'unused-town'].map(id => ({id, team: 'townsfolk', hooks: {}}));
  const registry = makeRegistry([kazali, marionette, drunk, ...plainRoles]); Object.assign(registry, {interactions: officialInteractions});
  const engine = createGameEngine({registry, deferFirstNight: true, gateway: createStubDecisionGateway([[5], 'marionette', 'unused-town'], {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values}});
  await engine.start({gameId: 'kazali-marionette' as GameId, script: {roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 15},
    seats: ['kazali', 'plain', 'plain-2', 'plain-3', 'drunk'].map((role, index) => ({seat: index + 1, role})),
    setupChoices: new Map([[5, {disguise: 'unused-town'}]]), options: {spectatorVisibility: 'public'}});
  await engine.dispatch({type: 'enterNight', actor: {kind: 'storyteller'}});
  expect(engine.state.players[4]).toMatchObject({role: 'marionette', alignment: 'evil'});
  const identities = engine.state.journal.entries.flatMap(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 5
    && entry.event.actualMessage.type === 'identity' ? [entry.event.actualMessage] : []);
  expect(identities).toEqual([{type: 'identity', role: 'unused-town', alignment: 'good'}]);
});
it('a Hatter killed after its ordinary night slot still resolves that same night', async () => {
  const h = fixture('hatter', ['minion-b', 'minion-a', null]);
  h.registry.register({id: 'demon-a', team: 'demon', order: 180, hooks: {onNight: async ctx => {await ctx.kill(h.state.players[0]!);}}});
  await h.night(); expect(h.state.players.slice(1, 3).map(player => player.role)).toEqual(['minion-b', 'minion-a']);
  expect(h.host.pluginStates.get(1)?.hatterDueNight).toBeUndefined();
});
it('Kazali retries an interaction-forbidden assignment without committing its rejected plan', async () => {
  const registry = makeRegistry([kazali, ...extra, ...['plain-2', 'plain-3', 'plain-4'].map(id => ({id, team: 'townsfolk' as const, hooks: {}}))]);
  Object.assign(registry, {interactions: createInteractionRegistry([...officialInteractions.all(), {
    id: 'test-assignment', participants: ['kazali', 'minion-a'], revision: 'test', source: {url: 'https://example.test/rule', checkedAt: '2026-12-08'}, publicText: 'test constraint', support: 'automatic',
    hooks: {allowsRoleChange: (_ctx, _target, role) => role === 'minion-a' ? false : undefined},
  }], 'phase3a-test')});
  const engine = createGameEngine({registry, deferFirstNight: true, gateway: createStubDecisionGateway([[2], 'minion-a', [3], 'minion-b'], {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values}});
  await engine.start({gameId: 'kazali-retry' as GameId, script: {roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 15},
    seats: ['kazali', 'plain', 'plain-2', 'plain-3', 'plain-4'].map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
  await engine.dispatch({type: 'enterNight', actor: {kind: 'storyteller'}});
  expect(engine.state.players[1]).toMatchObject({role: 'plain', alignment: 'good'});
  expect(engine.state.players[2]).toMatchObject({role: 'minion-b', alignment: 'evil'});
  expect(engine.state.journal.entries.filter(entry => entry.event.type === 'identity.changed')).toHaveLength(1);
});
it('赏金猎人入夜后才由说书人指定邪恶镇民，先于其他角色初始化且不泄露认知身份', async () => {
  const registry = makeRegistry([bountyHunter, ...extra, {
    id: 'masked', team: 'townsfolk', setup: {initialization: 'beforeFirstNight'},
    hooks: {
      onDealIdentity: () => ({role: 'mask', alignment: 'good'}),
      onSetup: ctx => { expect(ctx.self.alignment).toBe('evil'); },
    },
  }]);
  const engine = createGameEngine({registry, deferFirstNight: true, gateway: createStubDecisionGateway([
    [2], {type: 'bountyHunterPlayer', player: {seat: 2}},
  ], {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values}});
  const seats = ['plain', 'masked', 'bountyhunter', 'minion-a', 'demon-a'].map((role, index) => ({seat: index + 1, role}));
  const request = { gameId: 'hunter-deal' as GameId, script: { roles: seats.map(item => item.role), minPlayers: 5, maxPlayers: 15 },
    seats, setupChoices: new Map(), options: { spectatorVisibility: 'public' as const } };
  await engine.start(request);
  expect(engine.state.players.map(player => player.alignment)).toEqual(['good', 'good', 'good', 'evil', 'evil']);
  await engine.dispatch({type: 'enterNight', actor: {kind: 'storyteller'}});
  expect(engine.state.players.map(player => player.alignment)).toEqual(['good', 'evil', 'good', 'evil', 'evil']);
  expect(engine.state.journal.entries.flatMap(({event}) => event.type === 'information.received' && event.recipientSeat === 2
    ? [event.actualMessage] : [])).toEqual([
    {type: 'identity', role: 'mask', alignment: 'good'},
    {type: 'identity', role: 'mask', alignment: 'evil'},
  ]);
  expect(engine.state.journal.entries.some(({event}) => event.type === 'information.received' && event.recipientSeat === 3
    && event.actualMessage.type === 'bountyHunterPlayer' && event.actualMessage.player.seat === 2)).toBe(true);
});

it('a retained Bounty Hunter setup sends the final evil identity exactly once', async () => {
  const quietHunter: CharacterPlugin = {...bountyHunter, hooks: {onSetup: bountyHunter.hooks.onSetup}};
  const registry = makeRegistry([kazali, quietHunter, ...extra, ...['plain-2', 'plain-3'].map(id => ({id, team: 'townsfolk' as const, hooks: {}}))]);
  Object.assign(registry, {interactions: officialInteractions});
  const engine = createGameEngine({registry, deferFirstNight: true, gateway: createStubDecisionGateway([[3], 'minion-a', [2]], {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values}});
  await engine.start({gameId: 'kazali-bounty-delivery' as GameId, script: {roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 15},
    seats: ['kazali', 'bountyhunter', 'plain', 'plain-2', 'plain-3'].map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
  await engine.dispatch({type: 'enterNight', actor: {kind: 'storyteller'}});
  expect(engine.state.journal.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2
    && entry.event.actualMessage.type === 'identity' && entry.event.actualMessage.alignment === 'evil')).toHaveLength(1);
});
it('Kazali repicks a complete target set when only a neighboring Marionette can fill the second Minion slot', async () => {
  const plains: CharacterPlugin[] = Array.from({length: 9}, (_, index) => ({id: 'plain-' + (index + 2), team: 'townsfolk', hooks: {}}));
  const registry = makeRegistry([kazali, marionette, extra[1]!, ...plains]); Object.assign(registry, {interactions: officialInteractions});
  const engine = createGameEngine({registry, deferFirstNight: true,
    gateway: createStubDecisionGateway([[3, 4], [2, 3], 'marionette', 'minion-a', 'plain-2'], {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values}});
  await engine.start({gameId: 'kazali-empty-pool' as GameId, script: {roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 15},
    seats: ['kazali', ...plains.map(role => role.id)].map((role, index) => ({seat: index + 1, role})), options: {spectatorVisibility: 'public'}});
  await engine.dispatch({type: 'enterNight', actor: {kind: 'storyteller'}});
  expect(engine.state.players[1]!.role).toBe('marionette'); expect(engine.state.players[2]!.role).toBe('minion-a');
  expect(engine.state.players[3]!.role).toBe('plain-4');
  expect(engine.state.journal.entries.filter(entry => entry.event.type === 'identity.changed')).toHaveLength(2);
});
it('a Hatter death that already triggered is not erased by poisoning before its scheduled effect', async () => {
  const h = fixture('hatter', ['minion-b', 'minion-a', null]); h.state.phase = 'day'; await h.ctx(4).kill(h.state.players[0]!);
  h.registry.register({id: 'plain', team: 'townsfolk', order: 12, hooks: {onNight: async ctx => {await ctx.update(draft => {draft.effects.create({target: 1, kind: 'poisoned'});});}}});
  h.state.phase = 'night'; await h.night();
  expect(h.state.players.slice(1, 3).map(player => player.role)).toEqual(['minion-b', 'minion-a']);
});
it('Engineer keeps its chance when an invalid healthy plan is followed by cancelling the retry', async () => {
  const interactions = createInteractionRegistry([...officialInteractions.all(), {id: 'test-engineer-retry', participants: ['engineer', 'demon-b'],
    revision: 'test', source: {url: 'https://example.test/rule', checkedAt: '2026-12-08'}, publicText: 'test constraint', support: 'automatic',
    hooks: {allowsRoleChange: (_ctx, _target, role) => role === 'demon-b' ? false : undefined}}], 'engineer-retry-test');
  const h = fixture('engineer', ['demon-b', null, 'demon-a'], undefined, interactions);
  await h.night(); expect(h.host.pluginStates.get(1)?.engineerUsed).not.toBe(true);
  h.state.dayNumber++; await h.night(); expect(h.host.pluginStates.get(1)?.engineerUsed).toBe(true);
});

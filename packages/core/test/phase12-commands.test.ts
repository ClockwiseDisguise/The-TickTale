import { expect, it } from 'vitest';
import { createGameEngine, type CharacterPlugin, type GameId } from '../src/index.js';
import { makeRegistry } from './night-test-kit.js';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';

it('authenticates and deduplicates phrase evidence and storyteller ability requests', async () => {
  const phrases: unknown[] = [];
  const plugins = ['word', 'plain-a', 'plain-b', 'minion', 'demon'].map(id => ({
    id, team: id === 'minion' ? 'minion' : id === 'demon' ? 'demon' : 'townsfolk',
    hooks: id === 'word' ? {
      onPhraseTriggered: async (_ctx: unknown, event: unknown) => { phrases.push(event); },
      onStorytellerAction: async (ctx: { kill(target: { seat: number; alive: boolean }): Promise<unknown> }, event: { targets: { seat: number; alive: boolean }[] }) => { await ctx.kill(event.targets[0]!); },
    } : {},
  })) as unknown as CharacterPlugin[];
  const engine = createGameEngine({ registry: makeRegistry(plugins), deferFirstNight: true,
    gateway: createStubDecisionGateway(), random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
  await engine.start({ gameId: 'phrase-test' as GameId, script: { roles: plugins.map(plugin => plugin.id), minPlayers: 5, maxPlayers: 5 },
    seats: plugins.map((plugin, index) => ({ seat: index + 1, role: plugin.id })), options: { spectatorVisibility: 'public' } });
  await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  const phrase = { type: 'recordPhraseTrigger', actor: { kind: 'storyteller' }, seat: 2, phraseKey: 'secret', channel: 'private', count: 1, intentId: 'phrase-1' } as const;
  await engine.dispatch(phrase as never);
  await engine.dispatch(phrase as never);
  expect(phrases).toHaveLength(1);
  await expect(engine.dispatch({ ...phrase, intentId: 'unauthorized', actor: { kind: 'player', seat: 1 } } as never)).rejects.toThrow();
  const action = { type: 'useStorytellerAbility', actor: { kind: 'storyteller' }, seat: 1, abilityId: 'custom-kill', targets: [3], intentId: 'kill-1' } as const;
  await engine.dispatch(action as never);
  await engine.dispatch(action as never);
  expect(engine.state.players[2]?.alive).toBe(false);
});

it('retries failed phrase delivery without replaying successful listeners or duplicating its truth record', async () => {
  let successfulCalls = 0, failingCalls = 0;
  const plugins: CharacterPlugin[] = [
    { id: 'first', team: 'townsfolk', hooks: { onPhraseTriggered: async () => { successfulCalls++; } } },
    { id: 'second', team: 'townsfolk', hooks: { onPhraseTriggered: async () => { if (++failingCalls === 1) throw new Error('retry listener'); } } },
    { id: 'plain', team: 'townsfolk', hooks: {} },
    { id: 'minion', team: 'minion', hooks: {} },
    { id: 'demon', team: 'demon', hooks: {} },
  ];
  const engine = createGameEngine({ registry: makeRegistry(plugins), deferFirstNight: true,
    gateway: createStubDecisionGateway(), random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
  await engine.start({ gameId: 'phrase-retry' as GameId, script: { roles: plugins.map(plugin => plugin.id), minPlayers: 5, maxPlayers: 5 },
    seats: plugins.map((plugin, index) => ({ seat: index + 1, role: plugin.id })), options: { spectatorVisibility: 'public' } });
  await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  const command = { type: 'recordPhraseTrigger', actor: { kind: 'storyteller' }, seat: 3, phraseKey: 'secret', channel: 'public', intentId: 'retry' } as const;
  await expect(engine.dispatch(command)).rejects.toThrow('retry listener');
  await engine.dispatch(command);
  expect(successfulCalls).toBe(1);
  expect(failingCalls).toBe(2);
  expect(engine.state.journal.entries.filter(entry => entry.event.type === 'phrase.triggered')).toHaveLength(1);
});

it('retries a storyteller action without replaying a successful ability on the same carrier', async () => {
  let successfulCalls = 0, failingCalls = 0;
  const plugins: CharacterPlugin[] = [
    { id: 'host', team: 'townsfolk', hooks: {
      onSetup: async ctx => { await ctx.grantAbility!({ role: 'extra' }); },
      onStorytellerAction: async () => { successfulCalls++; },
    } },
    { id: 'plain-a', team: 'townsfolk', hooks: {} },
    { id: 'plain-b', team: 'townsfolk', hooks: {} },
    { id: 'minion', team: 'minion', hooks: {} },
    { id: 'demon', team: 'demon', hooks: {} },
    { id: 'extra', team: 'townsfolk', hooks: {
      onStorytellerAction: async () => { if (++failingCalls === 1) throw new Error('retry action'); },
    } },
  ];
  const engine = createGameEngine({ registry: makeRegistry(plugins), deferFirstNight: true,
    gateway: createStubDecisionGateway(), random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
  await engine.start({ gameId: 'storyteller-retry' as GameId, script: { roles: plugins.map(plugin => plugin.id), minPlayers: 5, maxPlayers: 5 },
    seats: plugins.slice(0, 5).map((plugin, index) => ({ seat: index + 1, role: plugin.id })), options: { spectatorVisibility: 'public' } });
  await engine.dispatch({ type: 'enterNight', actor: { kind: 'storyteller' } });
  const command = { type: 'useStorytellerAbility', actor: { kind: 'storyteller' }, seat: 1,
    abilityId: 'shared-action', targets: [3], intentId: 'retry' } as const;
  await expect(engine.dispatch(command)).rejects.toThrow('retry action');
  await engine.dispatch(command);
  expect(successfulCalls).toBe(1);
  expect(failingCalls).toBe(2);
});

import { expect, it } from 'vitest';
import { createContextFactory, createDeathResolver, createGameLoop, assertCommand, recordGameEvent, type ContextFactory, type GameState, type PluginState, type Command } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { createCharacterRegistry, createOfficialRegistry, officialCharacters } from '../src/registry.js';
import { artist } from '../src/townsfolk/artist.js';
import { savant } from '../src/townsfolk/savant.js';
import { mutant } from '../src/outsiders/mutant.js';

function fixture(answers: readonly unknown[]) {
  const registry = createCharacterRegistry([...officialCharacters, artist, savant, mutant]);
  const state: GameState = {
    gameId: 'snv-day-entry' as GameState['gameId'],
    players: ['artist', 'savant', 'mutant', 'imp', 'poisoner'].map((role, index) => ({ seat: index + 1, role, alignment: index >= 3 ? 'evil' : 'good', alive: true, votes: 99999, status: { effects: [] } })),
    setup: { spectatorVisibility: 'public' }, phase: 'day', dayNumber: 1, status: 'running', verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false }, journal: { entries: [], revealed: false },
  };
  const gateway = createStubDecisionGateway(answers, { autoConfirm: true });
  let contexts!: ContextFactory;
  const deathResolver = createDeathResolver(state, { registry, buildContext: player => contexts.buildContext(player) });
  contexts = createContextFactory({ state, registry, gateway, deathResolver, pluginStates: new Map<number, PluginState>(state.players.map(player => [player.seat, {}])), random: { next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values } });
  return { state, registry, loop: createGameLoop({ state, registry, gateway, deathResolver, contexts }) };
}

it('本人私访只把博学者信息交给该玩家，重复intent不会再次询问', async () => {
  const h = fixture([{ type: 'savantStatements', statements: ['1号善良', '1号邪恶'], truths: [true, false] }]);
  expect(h.loop.privateVisit).toBeTypeOf('function');
  await h.loop.privateVisit(2, { type: 'savant' }, 'visit-one');
  await h.loop.privateVisit(2, { type: 'savant' }, 'visit-one');
  const receipts = h.state.journal.entries.filter(entry => entry.event.type === 'information.received');
  expect(receipts).toHaveLength(1);
  expect(receipts[0]).toMatchObject({ audience: { kind: 'seat', seat: 2 }, event: { actualMessage: { type: 'savantStatements', statements: ['1号善良', '1号邪恶'] } } });
  expect(h.state.journal.entries.filter(entry => entry.audience.kind === 'public')).toHaveLength(0);
});

it('私访按插件规则校验本人、公开存活、白天和问题，不泄漏尚未公告的死亡', () => {
  const h = fixture([]);
  const command = { type: 'privateVisit', actor: { kind: 'player', seat: 1 }, request: { type: 'artist', question: '4号是恶魔吗？' }, intentId: 'artist-one' } as const;
  expect(() => assertCommand(h.state, command as unknown as Command, h.registry)).not.toThrow();
  expect(() => assertCommand(h.state, { ...command, actor: { kind: 'storyteller' } } as unknown as Command, h.registry)).toThrow();
  h.state.players[0]!.alive = false;
  expect(() => assertCommand(h.state, command as unknown as Command, h.registry)).not.toThrow();
  recordGameEvent(h.state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 1, alive: false } });
  expect(() => assertCommand(h.state, command as unknown as Command, h.registry)).toThrow();
  h.state.players[0]!.alive = true; h.state.phase = 'night';
  expect(() => assertCommand(h.state, command as unknown as Command, h.registry)).toThrow();
});

it('夜间疯狂处决使用标准处决钩子，但不占用次日提名也不提前公告死亡', async () => {
  const h = fixture([{ execute: true }]);
  h.state.phase = 'night';
  expect(h.loop.judgeMadness).toBeTypeOf('function');
  await h.loop.judgeMadness(3, '公开坚持自己是外来者', 'madness-one');
  expect(h.state.players[2]!.alive).toBe(false);
  expect(h.state.dayState.executedToday).toBe(false);
  expect(h.state.journal.entries.filter(entry => entry.audience.kind === 'public' && (entry.event.type === 'life.announced' || entry.event.type === 'execution.resolved'))).toHaveLength(0);
  expect(h.state.journal.entries.find(entry => entry.event.type === 'execution.resolved')?.event).toMatchObject({ seat: 3, died: true });
});

it('白天疯狂处决会关闭提名并公开死亡，重试不会重复处决', async () => {
  const h = fixture([{ execute: true }]);
  expect(h.loop.judgeMadness).toBeTypeOf('function');
  await h.loop.judgeMadness(3, '公开坚持自己是外来者', 'madness-one');
  await h.loop.judgeMadness(3, '公开坚持自己是外来者', 'madness-one');
  expect(h.state.dayState.executedToday).toBe(true);
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'execution.resolved')).toHaveLength(1);
  expect(h.state.journal.entries.find(entry => entry.event.type === 'life.announced')).toMatchObject({ audience: { kind: 'public' }, event: { seat: 3 } });
});

it('独立审查：今天已有一次标准处决后，疯狂裁定不能再进行第二次处决', async () => {
  const registry = createOfficialRegistry();
  const state = testState('day', 1, ['artist', 'savant', 'mutant', 'imp', 'poisoner'].map((role, index) => testPlayer(index + 1, { role, alignment: index >= 3 ? 'evil' : 'good' })));
  const gateway = createStubDecisionGateway([{ execute: true }], { autoConfirm: true });
  const host = createTestHost(state, registry, gateway);
  const loop = createGameLoop({ state, registry, gateway, contexts: host.factory, deathResolver: host.deathResolver });
  state.dayState.nominations = [{ nominator: 1, nominee: 2, votes: 3, result: 'passed' }];
  state.dayState.pendingExecution = 2;
  await loop.execute();
  await loop.judgeMadness(3, '坚持证明自己是外来者', 'after-daily-execution').catch(() => {});
  expect(state.journal.entries.filter(entry => entry.event.type === 'execution.resolved')).toHaveLength(1);
  expect(state.players[2]!.alive).toBe(true);
});

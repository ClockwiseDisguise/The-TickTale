import { describe, expect, it } from 'vitest';
import {
  createContextFactory, createDeathResolver, createNightScheduler, recordGameEvent, runNight,
  type ContextFactory, type GameState, type NightContext, type Player, type PluginState,
} from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry } from '../src/registry.js';
import { shabaloth } from '../src/demons/shabaloth.js';
import { drunk } from '../src/outsiders/drunk.js';
import { grandmother } from '../src/townsfolk/grandmother.js';
import { godfather } from '../src/minions/godfather.js';
import { chambermaid } from '../src/townsfolk/chambermaid.js';
import { empath } from '../src/townsfolk/empath.js';
import { professor } from '../src/townsfolk/professor.js';
import { courtier } from '../src/townsfolk/courtier.js';

function harness(role: 'drunk' | 'grandmother' | 'godfather', answers: readonly unknown[]) {
  const players: Player[] = Array.from({ length: 8 }, (_, index) => ({
    seat: index + 1,
    role: index === 0 ? 'shabaloth' : index === 1 ? role : `target-${index + 1}`,
    alignment: index === 0 || (index === 1 && role === 'godfather') ? 'evil' : 'good',
    alive: true, votes: 1, status: { effects: [] },
  }));
  const state: GameState = {
    gameId: 'bmr-revival-interactions' as GameState['gameId'], players,
    setup: { spectatorVisibility: 'public' }, phase: 'night', dayNumber: 1,
    status: 'running', verdict: null,
    dayState: { nominations: [], pendingExecution: null, executedToday: false, dayEnded: false },
    journal: { entries: [], revealed: false },
  };
  const registry = createCharacterRegistry([
    shabaloth, drunk, grandmother, godfather, chambermaid, empath, professor, courtier,
    ...players.slice(2).map(player => ({ id: player.role, team: 'townsfolk' as const, hooks: {} })),
    { id: 'outsider', team: 'outsider', hooks: {} },
  ]);
  const pluginStates = new Map<number, PluginState>(players.map(player => [player.seat, {}]));
  let contexts!: ContextFactory;
  const deathResolver = createDeathResolver(state, { registry, buildContext: player => contexts.buildContext(player) });
  contexts = createContextFactory({
    state, registry, pluginStates, deathResolver,
    gateway: createStubDecisionGateway(answers, { autoConfirm: true }),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const player = (seat: number) => players[seat - 1]!;
  const ctx = (seat = 2) => contexts.buildContext(player(seat));
  const nightCtx = (seat = 2, nightNumber = 1): NightContext => contexts.buildNightContext({
    owner: player(seat), role: player(seat).role, nightNumber,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  });
  const prepareDrunk = async () => {
    await drunk.hooks.onSetup!(ctx());
    await drunk.hooks.onFirstNight!(nightCtx());
  };
  const night = async (number: number) => {
    state.dayNumber = number - 1;
    const ran: Array<{ seat: number; order: number }> = [];
    const scheduler = createNightScheduler(state, registry, progress => {
      if (progress.state === 'running') ran.push({ seat: progress.actorSeat, order: progress.order });
    });
    const before = state.journal.entries.length;
    await runNight(state, { registry, scheduler, buildContext: request => contexts.buildNightContext(request) });
    return { ran, entries: state.journal.entries.slice(before) };
  };
  const announceDead = (...seats: number[]) => {
    for (const seat of seats) recordGameEvent(state, {
      audience: { kind: 'public' }, event: { type: 'life.announced', seat, alive: false },
    });
  };
  const drunkMemory = () => ctx().state.drunk as { readonly disguise: string; readonly simulatedState?: PluginState };
  const retainSetting = () => ctx().update(draft => {
    const memory = draft.state.drunk as { simulatedState: PluginState };
    memory.simulatedState.retainedSetup = { seat: 8 };
  });
  return { state, player, ctx, nightCtx, prepareDrunk, night, announceDead, drunkMemory, retainSetting };
}

describe('夜初已死亡的酒鬼由真实沙巴洛斯反刍', () => {
  it('侍女伪装当夜312重新选择并收到假报，派生行动只补一次', async () => {
    const h = harness('drunk', ['chambermaid', [2], [3], [2], [4], [5], [6, 7], { type: 'wokeCount', count: 2 }]);
    await h.prepareDrunk();
    await h.night(2);
    expect(h.player(2).alive).toBe(false);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2)).toHaveLength(0);

    const revivedNight = await h.night(3);
    expect(h.player(2).alive).toBe(true);
    expect(h.ctx().self.status.drunk).toBe(true);
    expect(h.drunkMemory().disguise).toBe('chambermaid');
    expect(revivedNight.ran.filter(action => action.seat === 2 && action.order === 312)).toHaveLength(1);
    const choices = revivedNight.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 2);
    expect(choices).toHaveLength(1);
    expect(choices[0]!.event).toMatchObject({ displayRole: 'chambermaid', selection: { seats: [6, 7] } });
    const information = revivedNight.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2);
    expect(information).toHaveLength(1);
    expect(information[0]!.event).toMatchObject({ actualMessage: { type: 'wokeCount', count: 2 } });
    expect(revivedNight.entries.find(entry => entry.event.type === 'action.resolved' && entry.event.role === 'chambermaid')?.event).toMatchObject({ outcome: 'ineffective', referenceMessage: { type: 'wokeCount', count: 0 } });
    expect(h.ctx().nightAwakened).toContain(2);
  });

  it('共情者伪装当夜248重新获知假报，保留原伪装与永久醉酒', async () => {
    const h = harness('drunk', ['empath', [2], [3], [2], [4], [5], { type: 'evilNeighborCount', count: 0 }]);
    await h.prepareDrunk();
    await h.night(2);
    expect(h.player(2).alive).toBe(false);

    const revivedNight = await h.night(3);
    expect(h.player(2).alive).toBe(true);
    expect(h.drunkMemory().disguise).toBe('empath');
    expect(h.ctx().self.status.drunk).toBe(true);
    expect(revivedNight.ran.filter(action => action.seat === 2 && action.order === 248)).toHaveLength(1);
    const information = revivedNight.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2);
    expect(information).toHaveLength(1);
    expect(information[0]!.event).toMatchObject({ actualMessage: { type: 'evilNeighborCount', count: 0 } });
    expect(revivedNight.entries.find(entry => entry.event.type === 'action.resolved' && entry.event.role === 'empath')?.event).toMatchObject({ outcome: 'ineffective', referenceMessage: { type: 'evilNeighborCount', count: 1 } });
    expect(h.ctx().nightAwakened).toContain(2);
  });

  it('已用假教授反刍后重获当夜244正式选择，递归重置次数而保留设置', async () => {
    const h = harness('drunk', ['professor', [4], [5], [3], [], [2], [6], [2], [7], [8], [3]]);
    h.player(3).alive = false;
    h.announceDead(3);
    await h.prepareDrunk();
    await h.night(2);
    expect(h.drunkMemory().simulatedState?.usesRemaining?.professor).toBe(0);
    await h.retainSetting();
    await h.night(3);
    expect(h.player(2).alive).toBe(false);
    expect(h.drunkMemory().simulatedState?.usesRemaining?.professor).toBe(0);

    const revivedNight = await h.night(4);
    expect(h.player(2).alive).toBe(true);
    expect(h.player(3).alive).toBe(false);
    expect(h.drunkMemory()).toMatchObject({ disguise: 'professor', simulatedState: { retainedSetup: { seat: 8 }, usesRemaining: { professor: 0 } } });
    expect(revivedNight.ran.filter(action => action.seat === 2 && action.order === 244)).toHaveLength(1);
    const choices = revivedNight.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 2);
    expect(choices).toHaveLength(1);
    expect(choices[0]!.event).toMatchObject({ displayRole: 'professor', selection: { seats: [3] } });
    expect(revivedNight.entries.find(entry => entry.event.type === 'action.resolved' && entry.event.role === 'professor')?.event).toMatchObject({ outcome: 'ineffective', reason: 'simulated' });
  });

  it('已用假侍臣反刍当晚不补过期68，下一夜重新获得一次正式角色选择', async () => {
    const h = harness('drunk', ['courtier', 'target-6', [4], [5], [], [2], [6], [2], [7], [8], 'target-3', [], [4], [5]]);
    await h.prepareDrunk();
    await h.night(2);
    expect(h.drunkMemory().simulatedState?.usesRemaining?.courtier).toBe(0);
    await h.retainSetting();
    await h.night(3);
    expect(h.player(2).alive).toBe(false);

    const revivedNight = await h.night(4);
    expect(h.player(2).alive).toBe(true);
    expect(h.drunkMemory()).toMatchObject({ disguise: 'courtier', simulatedState: { retainedSetup: { seat: 8 } } });
    expect(h.drunkMemory().simulatedState?.usesRemaining?.courtier).toBeUndefined();
    expect(revivedNight.ran.filter(action => action.seat === 2 && action.order === 68)).toHaveLength(0);
    expect(revivedNight.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 2)).toHaveLength(0);
    expect(h.ctx().nightAwakened).not.toContain(2);

    const followingNight = await h.night(5);
    expect(followingNight.ran.filter(action => action.seat === 2)).toEqual([{ seat: 2, order: 68 }]);
    const choices = followingNight.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 2);
    expect(choices).toHaveLength(1);
    expect(choices[0]!.event).toMatchObject({ displayRole: 'courtier', selection: { role: 'target-3' } });
    expect(h.drunkMemory().simulatedState?.usesRemaining?.courtier).toBe(0);
    expect(h.drunkMemory().simulatedState?.retainedSetup).toEqual({ seat: 8 });
    expect(h.player(3).status.effects).toEqual([]);
  });

  it('首夜专属祖母伪装在反刍当夜立即重获一条假信息', async () => {
    const h = harness('drunk', [
      'grandmother', true, ['chambermaid', 'empath', 'professor'],
      [6], { type: 'playerRole', player: { seat: 6 }, role: 'courtier' },
      [2], [3], [2], [7], { type: 'playerRole', player: { seat: 7 }, role: 'professor' }, [4], [5],
    ]);
    await h.prepareDrunk();
    await h.night(1);
    expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2)).toHaveLength(1);
    await h.night(2);
    expect(h.player(2).alive).toBe(false);

    const revivedNight = await h.night(3);
    expect(h.player(2).alive).toBe(true);
    expect(h.drunkMemory().disguise).toBe('grandmother');
    const information = revivedNight.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2);
    expect(information).toHaveLength(1);
    expect(information[0]!.event).toMatchObject({ actualMessage: { type: 'playerRole', player: { seat: 7 }, role: 'professor' } });
    expect(revivedNight.ran.some(action => action.seat === 2 && action.order === 159.5)).toBe(true);
    expect(revivedNight.entries.find(entry => entry.event.type === 'action.resolved' && entry.event.role === 'grandmother')?.event).toMatchObject({ outcome: 'ineffective', referenceMessage: { type: 'playerRole', player: { seat: 7 }, role: 'target-7' } });
  });
});

describe('沙巴洛斯复活后重新获得首夜信息', () => {
  it('祖母夜初已死，159反刍后159.5重选孙辈并只告知一次', async () => {
    const h = harness('grandmother', [[6], [2], [3], [2], [7], [4], [5]]);
    await grandmother.hooks.onFirstNight!(h.nightCtx());
    expect(h.ctx().state.grandmother).toEqual({ seat: 6 });
    await h.night(2);
    expect(h.player(2).alive).toBe(false);
    expect(h.ctx().state.grandmother).toBeUndefined();

    const revivedNight = await h.night(3);
    expect(h.player(2).alive).toBe(true);
    expect(h.ctx().state.grandmother).toEqual({ seat: 7 });
    expect(revivedNight.ran.filter(action => action.seat === 2)).toEqual([{ seat: 2, order: 159.5 }]);
    const information = revivedNight.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2);
    expect(information).toHaveLength(1);
    expect(information[0]!.event).toMatchObject({ actualMessage: { type: 'playerRole', player: { seat: 7 }, role: 'target-7' } });
  });

  it('教父有常规206夜序仍在159.5重获首夜外来者列表，且不重复告知', async () => {
    const h = harness('godfather', [[2], [3], [2], [4], [5]]);
    h.player(3).role = 'outsider';
    await godfather.hooks.onFirstNight!(h.nightCtx());
    const initial = h.state.journal.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2);
    expect(initial).toHaveLength(1);
    expect(initial[0]!.event).toMatchObject({ actualMessage: { type: 'outsiderRoles', roles: ['outsider'] } });
    await h.night(2);
    expect(h.player(2).alive).toBe(false);

    const revivedNight = await h.night(3);
    expect(h.player(2).alive).toBe(true);
    expect(revivedNight.ran.filter(action => action.seat === 2 && action.order === 159.5)).toHaveLength(1);
    const information = revivedNight.entries.filter(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === 2);
    expect(information).toHaveLength(1);
    expect(information[0]!.event).toMatchObject({ actualMessage: { type: 'outsiderRoles', roles: ['outsider'] } });
    expect(revivedNight.entries.filter(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 2)).toHaveLength(0);
    expect(h.ctx().nightAwakened).toContain(2);
  });
});

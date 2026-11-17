import { describe, expect, it } from 'vitest';
import { createContextFactory, createDeathResolver, createNightScheduler, projectGameView, runNight, statusOf, type CharacterPlugin, type ContextFactory, type EffectId, type GameState, type NightContext, type Player, type PluginState, } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createCharacterRegistry } from '../src/registry.js';
import { pukka } from '../src/demons/pukka.js';
function harness(answers: readonly number[], extras: readonly CharacterPlugin[] = []) {
  const players: Player[] = [1, 2, 3, 4, 5].map(seat => ({
    seat, role: seat === 1 ? 'pukka' : seat === 5 ? 'controller' : `villager-${seat}`,
    alignment: seat === 1 ? 'evil' : 'good', alive: true, votes: 99999,
    status: {
      effects: []
    },
  }));
  const state: GameState = {
    gameId: 'pukka-test' as GameState['gameId'], players,
    setup: {
      spectatorVisibility: 'public'
    }, phase: 'night', dayNumber: 0,
    status: 'running', verdict: null,
    dayState: {
      nominations: [], pendingExecution: null, executedToday: false, dayEnded: false
    },
    journal: {
      entries: [], revealed: false
    },
  };
  const plugins: CharacterPlugin[] = [pukka, ...players.slice(1).map(player => ({
      id: player.role, team: 'townsfolk' as const, hooks: {},
    })), ...['washerwoman', 'chef', 'empath'].map(id => ({
      id, team: 'townsfolk' as const, hooks: {},
    }))];
  const registry = createCharacterRegistry(plugins);
  for (const plugin of extras)
    registry.register(plugin);
  const pluginStates = new Map<number, PluginState>(players.map(player => [player.seat, {}]));
  let contexts: ContextFactory;
  const death = createDeathResolver(state, {
    registry, buildContext: player => contexts.buildContext(player),
  });
  contexts = createContextFactory({
    state, registry, pluginStates, deathResolver: death,
    gateway: createStubDecisionGateway([
      ...(registry.byTeam('minion').length ? [true] : []),
      true, ['washerwoman', 'chef', 'empath'],
      ...answers.map(seat => [seat]),
    ], { autoConfirm: true }),
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items },
  });
  const owner = () => contexts.buildContext(players[0]!);
  const controller = () => contexts.buildContext(players[4]!);
  const context = (nightNumber: number): NightContext => contexts.buildNightContext({
    owner: players[0]!, role: 'pukka', nightNumber,
    night: {
      insert() {
      }, suppress() {
      }, suppressWake() {
      }, awaken() {
      }
    },
  }, {
    tags: ['demon-ability']
  });
  async function night(n: number, suppressed = false) {
    state.dayNumber = n - 1;
    const scheduler = createNightScheduler(state, registry);
    if (suppressed)
      scheduler.controlFor(5, 'controller').suppressWake({
        seat: 1, alive: true
      });
    await runNight(state, {
      registry, scheduler,
      buildContext: request => contexts.buildNightContext(request, {
        tags: ['demon-ability']
      }),
    });
  }
  async function afflict(target: number, kind: 'drunk' | 'poisoned' = 'drunk') {
    let id!: EffectId;
    await controller().update(draft => {
      id = draft.effects.create({
        target, kind, key: 'test-external'
      });
    });
    return id;
  }
  const end = (id: EffectId) => controller().update(draft => draft.effects.end(id));
  return {
    state, players, contexts, owner, controller, context, night, afflict, end
  };
}
describe('普卡：可信插件管理跨夜中毒', () => {
  it('首夜先完成邪恶互认与恶魔伪装，再在普卡时段下毒', async () => {
    let checkedBeforePoison = false;
    const h = harness([2], [{
        id: 'villager-3', team: 'minion', firstNightOrder: 20, hooks: {
          onFirstNight: async (ctx) => {
            expect(ctx.players.find(player => player.seat === 2)?.status.poisoned).toBe(false);
            expect(h.state.journal.entries.filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type !== 'identity')).toHaveLength(3);
            checkedBeforePoison = true;
          },
        }
      }]);
    const drunk = await h.afflict(1);
    await h.night(1);
    expect(checkedBeforePoison).toBe(true);
    const info = h.state.journal.entries.filter(entry => entry.event.type === 'information.received');
    expect(info.map(entry => (entry.event.type === 'information.received' ? entry.event.actualMessage : entry.event).type)).toEqual(['evilRecognition', 'evilRecognition', 'demonBluffs']);
    expect(info[0]?.audience).toEqual({
      kind: 'seat', seat: 3
    });
    expect(info[1]?.audience).toEqual({
      kind: 'seat', seat: 1
    });
    expect((info[2]?.event.type === 'information.received' ? info[2].event.actualMessage : undefined)).toMatchObject({
      bluffs: ['washerwoman', 'chef', 'empath']
    });
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    await h.end(drunk);
  });
  it('醉酒时照常选择，但不建立会在以后结算的中毒记录', async () => {
    const h = harness([2, 3]);
    const drunk = await h.afflict(1);
    await h.night(1);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    await h.end(drunk);
    await h.night(2);
    expect(h.players[1]!.alive).toBe(true);
    expect(h.players[2]!.alive).toBe(true);
    expect(statusOf(h.players[2]!).poisoned).toBe(true);
  });
  it('暂停旧毒且保留目标，恢复同一个效果，随后夜晚才杀旧目标', async () => {
    const h = harness([2, 3, 4]);
    await h.night(1);
    const before = structuredClone(h.owner().state.pukka) as {
      poisonings: {
        effectId: EffectId;
      }[];
    };
    const id = before.poisonings[0]!.effectId;
    expect(statusOf(h.players[1]!).poisoned).toBe(true);
    const drunk = await h.afflict(1);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    expect(h.owner().effects.get(id)?.state).toBe('suspended');
    await h.night(2);
    expect(h.owner().state.pukka).toEqual(before);
    expect(h.players[1]!.alive).toBe(true);
    expect(statusOf(h.players[2]!).poisoned).toBe(false);
    await h.end(drunk);
    expect(h.owner().effects.get(id)?.state).toBe('active');
    expect(statusOf(h.players[1]!).poisoned).toBe(true);
    expect(h.players[1]!.alive).toBe(true);
    await h.night(3);
    expect(h.players[1]!.alive).toBe(false);
    expect(h.owner().effects.get(id)?.state).toBe('ended');
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    expect(h.players[2]!.alive).toBe(true);
    expect(statusOf(h.players[3]!).poisoned).toBe(true);
    expect(h.players[3]!.alive).toBe(true);
  });
  it('多重醉毒必须全部解除，目标的其他毒源也不被普卡暂停或清除', async () => {
    const h = harness([2, 3]);
    await h.night(1);
    const other = await h.afflict(2, 'poisoned');
    const drunk = await h.afflict(1);
    const poison = await h.afflict(1, 'poisoned');
    expect(statusOf(h.players[1]!).poisoned).toBe(true);
    await h.end(drunk);
    expect(h.owner().self.status.poisoned).toBe(true);
    await h.end(poison);
    await h.night(2);
    expect(h.players[1]!.alive).toBe(false);
    expect(h.controller().effects.get(other)?.state).toBe('active');
    expect(statusOf(h.players[1]!).poisoned).toBe(true);
  });
  it('死亡被保护阻止仍结束旧毒，新目标留到下一夜', async () => {
    const h = harness([2, 3], [{
        id: 'villager-4', team: 'townsfolk', hooks: {
          passive: {
            deathImmunity: (_ctx, intent) => intent.target.seat === 2
          },
        }
      }]);
    await h.night(1);
    await h.night(2);
    expect(h.players[1]!.alive).toBe(true);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    expect(h.players[2]!.alive).toBe(true);
    expect(statusOf(h.players[2]!).poisoned).toBe(true);
  });
  it('死亡触发完成前旧目标仍中毒，返回后才结束毒效', async () => {
    const observed: boolean[] = [];
    const h = harness([2, 3], [{
        id: 'villager-2', team: 'townsfolk', hooks: {
          onDeath: async (ctx) => {
            observed.push(ctx.self.status.poisoned);
          },
        }
      }]);
    await h.night(1);
    await h.night(2);
    expect(observed).toEqual([true]);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
  });
  it('同一人连续被选中时只结束旧 ID，保留新毒', async () => {
    const h = harness([2, 2]);
    await h.night(1);
    await h.night(2);
    expect(h.players[1]!.alive).toBe(false);
    expect(statusOf(h.players[1]!).poisoned).toBe(true);
  });
  it('被禁止唤醒时没有新选择，但仍结算旧目标', async () => {
    const h = harness([2]);
    await h.night(1);
    await h.night(2, true);
    expect(h.players[1]!.alive).toBe(false);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
  });
  it.each(['death', 'roleChange'] as const)('%s 会结束所有旧效果，包括暂停中的效果', async (reason) => {
    const h = harness([2]);
    await h.night(1);
    const drunk = await h.afflict(1);
    const ctx = h.owner();
    await pukka.hooks.onAbilityLost!(ctx, {
      reason
    });
    await h.end(drunk);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    expect((h.owner().state.pukka as {
      poisonings: unknown[];
    } | undefined)?.poisonings ?? []).toEqual([]);
  });
  it('自毒不会通过自动暂停自身产生反复恢复，且旧目标暂停结算', async () => {
    const h = harness([2, 1]);
    await h.night(1);
    await h.night(2);
    expect(statusOf(h.players[0]!).poisoned).toBe(true);
    expect(h.players[0]!.alive).toBe(true);
    expect(h.players[1]!.alive).toBe(true);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
  });
  it('新目标使普卡中毒后，同一夜的旧目标结算读取最新状态', async () => {
    const h = harness([2, 3], [{
        id: 'villager-3', team: 'townsfolk', hooks: {
          onStatusChanged: async (ctx, event) => {
            if (event.player.seat !== 3 || !event.after.poisoned || ctx.state.reacted)
              return;
            await ctx.update(draft => {
              draft.state.reacted = true;
              draft.effects.create({
                target: 1, kind: 'poisoned'
              });
            });
          },
        }
      }]);
    await h.night(1);
    await h.night(2);
    expect(h.owner().self.status.poisoned).toBe(true);
    expect(h.players[1]!.alive).toBe(true);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    expect(statusOf(h.players[2]!).poisoned).toBe(false);
  });
  it('普卡时段之后恢复清醒，也要等下一夜才杀旧目标', async () => {
    let drunk!: EffectId;
    const h = harness([2, 3, 4], [{
        id: 'controller', team: 'townsfolk', order: 200, hooks: {
          onNight: async (ctx) => {
            if (ctx.nightNumber === 2)
              await ctx.update(draft => draft.effects.end(drunk));
          },
        }
      }]);
    await h.night(1);
    drunk = await h.afflict(1);
    await h.night(2);
    expect(h.players[1]!.alive).toBe(true);
    expect(statusOf(h.players[1]!).poisoned).toBe(true);
    expect(statusOf(h.players[2]!).poisoned).toBe(false);
    await h.night(3);
    expect(h.players[1]!.alive).toBe(false);
  });
  it('旧目标已经死亡，结算仍清除旧毒并保留新毒', async () => {
    const h = harness([2, 3]);
    await h.night(1);
    await h.controller().kill(h.players[1]!);
    await h.night(2);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    expect(statusOf(h.players[2]!).poisoned).toBe(true);
  });
  it('实际换角再变回普卡时，旧实例效果保持结束，新实例独立下毒', async () => {
    const h = harness([2, 3]);
    await h.night(1);
    const old = h.owner().ability.instanceId;
    const id = (h.owner().state.pukka as {
      poisonings: {
        effectId: EffectId;
      }[];
    }).poisonings[0]!.effectId;
    const drunk = await h.afflict(1);
    await h.controller().changeRole(h.players[0]!, 'villager-2');
    await h.controller().changeRole(h.players[0]!, 'pukka');
    await h.end(drunk);
    expect(h.owner().ability.instanceId).not.toBe(old);
    expect(h.owner().effects.get(id)?.state).toBe('ended');
    await h.night(2);
    expect(h.players[1]!.alive).toBe(true);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    expect(statusOf(h.players[2]!).poisoned).toBe(true);
  });
  it('实际死亡管道终止普卡的暂停效果，清醒也不会复活旧毒', async () => {
    const h = harness([2]);
    await h.night(1);
    const drunk = await h.afflict(1);
    await h.controller().kill(h.players[0]!);
    await h.end(drunk);
    expect(h.players[0]!.alive).toBe(false);
    expect(statusOf(h.players[1]!).poisoned).toBe(false);
    expect((h.owner().state.pukka as {
      poisonings: unknown[];
    }).poisonings).toEqual([]);
  });
  it('新效果只影响说书人状态投影，不向玩家或旁观者泄漏效果与来源', async () => {
    const h = harness([2]);
    await h.night(1);
    const publicBefore = projectGameView(h.state, {
      kind: 'spectator'
    });
    const playerBefore = projectGameView(h.state, {
      kind: 'player', seat: 2
    });
    const truth = projectGameView(h.state, {
      kind: 'storyteller'
    });
    expect(truth.players[1]).toMatchObject({
      status: {
        poisoned: true
      }
    });
    const drunk = await h.afflict(1);
    expect(projectGameView(h.state, {
      kind: 'spectator'
    })).toEqual(publicBefore);
    expect(projectGameView(h.state, {
      kind: 'player', seat: 2
    })).toEqual(playerBefore);
    expect(projectGameView(h.state, {
      kind: 'storyteller'
    }).players[1])
      .toMatchObject({
      status: {
        poisoned: false
      }
    });
    for (const view of [publicBefore, playerBefore]) {
      expect(JSON.stringify(view)).not.toContain('effect:');
      expect(JSON.stringify(view)).not.toContain('instanceId');
    }
    await h.end(drunk);
    expect(projectGameView(h.state, {
      kind: 'storyteller'
    }).players[1])
      .toMatchObject({
      status: {
        poisoned: true
      }
    });
  });
});
describe('Pukka journal ancestry', () => {
  it('records scheduling and a distinct next-night settlement linked to the original action', async () => {
    const h = harness([2, 3]);
    await h.night(1);
    const scheduled = h.state.journal.entries.find(e => e.event.type === 'action.resolved' && e.event.abilityKey === 'poison');
    expect(scheduled?.event).toMatchObject({
      outcome: 'scheduled', targetSeat: 2
    });
    await h.night(2);
    const settlement = h.state.journal.entries.find(e => e.event.type === 'action.started' && e.event.abilityKey === 'settlePoison');
    expect(settlement?.event).toMatchObject({
      parentActionId: scheduled?.actionId
    });
    expect(settlement?.actionId).not.toBe(scheduled?.actionId);
    expect(h.state.journal.entries.find(e => e.event.type === 'death.resolved' && e.event.seat === 2)).toMatchObject({
      actionId: settlement?.actionId, event: {
        originActionId: scheduled?.actionId
      }
    });
    expect(h.state.journal.entries.find(e => e.event.type === 'effect.changed' && e.event.targetSeat === 2 && e.event.state === 'ended')).toMatchObject({
      actionId: settlement?.actionId, event: {
        originActionId: scheduled?.actionId
      }
    });
  });
});


describe('Pukka failed settlement journal', () => {
  it('retains old poison and its scheduled record when a real post-death callback throws', async () => {
    const failure = new Error('target death callback failed');
    const h = harness([2, 3], [{
      id: 'villager-2',
      team: 'townsfolk',
      hooks: {
        onDeath: async ctx => {
          expect(ctx.self.alive).toBe(false);
          expect(ctx.self.status.poisoned).toBe(true);
          throw failure;
        },
      },
    }]);
    await h.night(1);
    const original = structuredClone((h.owner().state.pukka as {
      poisonings: { effectId: EffectId; target: number; dueNight: number; originActionId: string; settling: boolean }[];
    }).poisonings[0]!);
    const before = h.state.journal.entries.length;

    await expect(h.night(2)).rejects.toThrow('target death callback failed');

    expect(h.players[1]!.alive).toBe(false);
    expect(statusOf(h.players[1]!).poisoned).toBe(true);
    expect(h.owner().effects.get(original.effectId)).toMatchObject({ state: 'active' });
    expect((h.owner().state.pukka as { poisonings: unknown[] }).poisonings).toContainEqual({
      ...original,
      settling: true,
    });
    const appended = h.state.journal.entries.slice(before);
    const settlement = appended.find(entry =>
      entry.event.type === 'action.started' && entry.event.abilityKey === 'settlePoison');
    expect(settlement).toMatchObject({ event: { parentActionId: original.originActionId } });
    expect(appended.find(entry => entry.event.type === 'life.changed' && entry.event.seat === 2))
      .toMatchObject({ actionId: settlement!.actionId, event: { alive: false } });
    expect(appended.filter(entry => entry.event.type === 'action.resolved' &&
      entry.event.abilityKey === 'settlePoison')).toEqual([]);
    expect(appended.filter(entry => entry.event.type === 'effect.changed' &&
      entry.event.effectId === original.effectId && entry.event.state === 'ended')).toEqual([]);
    expect(appended.filter(entry => entry.event.type === 'death.resolved' && entry.event.seat === 2)).toEqual([]);
    expect(h.controller().action.id).toBeUndefined();
  });
});

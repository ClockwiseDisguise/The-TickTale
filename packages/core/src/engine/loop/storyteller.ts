import type { DayBus } from '../../day/day-bus.js';
import { executeSeat } from '../../day/execution.js';
import type { AbilityRef } from '../../death/death-intent.js';
import { findPlayer } from '../../domain/game-state.js';
import { recordGameEvent } from '../../journal/index.js';
import { activeAbilityBindings } from '../../plugin/ability-presence.js';
import type { Command, MadnessSpeech } from '../command.js';
import type { GameLoopDeps } from '../game-loop.js';
import { GameLoopError, type GameLoopResult, type LoopLifecycle } from './lifecycle.js';

/** 说书人直接下刀的能力来源；不归因到任何玩家，命中按 `pierce` 处理。 */
const STORYTELLER_KILL_SOURCE = 'engine:storyteller-kill' as AbilityRef;

type StorytellerDeps = Pick<GameLoopDeps, 'state' | 'registry' | 'contexts' | 'deathResolver' | 'isSpeechCurrent'>;

export function createStorytellerCommands(deps: StorytellerDeps, lifecycle: LoopLifecycle, bus: DayBus) {
  const { state, registry, contexts, deathResolver } = deps;
  const { assertRunning, result, completedIntent, completeIntent, checkpoint, announcePublicLifecycle } = lifecycle;

  const recordPhraseTrigger = async (request: Extract<Command, { type: 'recordPhraseTrigger' }>): Promise<GameLoopResult> => {
    const key = `recordPhraseTrigger:${request.intentId}`;
    const signature = JSON.stringify([state.dayNumber, state.phase, request.seat, request.phraseKey, request.channel, request.count ?? 1]);
    if (completedIntent(key, signature)) return result();
    assertRunning(request.type);
    const player = findPlayer(state, request.seat)!;
    const event = { player: { seat: player.seat, alive: player.alive }, phraseKey: request.phraseKey,
      channel: request.channel, count: request.count ?? 1, intentId: request.intentId };
    const journalKey = `${key}:journal`;
    if (!completedIntent(journalKey, signature)) {
      recordGameEvent(state, { audience: { kind: 'truth' }, event: { type: 'phrase.triggered', ...event, player: player.seat } });
      completeIntent(journalKey, signature);
    }
    for (const entry of activeAbilityBindings(state, registry, contexts)) {
      const hook = entry.plugin.hooks.onPhraseTriggered;
      if (!hook) continue;
      const ctx = entry.buildContext();
      const deliveryKey = `${key}:ability:${entry.grant?.id ?? ctx.ability.instanceId}`;
      if (completedIntent(deliveryKey, signature)) continue;
      await hook(ctx, event);
      completeIntent(deliveryKey, signature);
    }
    completeIntent(key, signature);
    return result([await checkpoint('ability')]);
  };

  const useStorytellerAbility = async (request: Extract<Command, { type: 'useStorytellerAbility' }>): Promise<GameLoopResult> => {
    const key = `useStorytellerAbility:${request.intentId}`;
    const signature = JSON.stringify([state.dayNumber, state.phase, request.seat, request.abilityId, request.targets, request.instanceId]);
    if (completedIntent(key, signature)) return result();
    assertRunning(request.type);
    const event = { abilityId: request.abilityId, targets: request.targets.map(seat => {
      const target = findPlayer(state, seat)!;
      return { seat, alive: target.alive };
    }), intentId: request.intentId };
    for (const entry of activeAbilityBindings(state, registry, contexts, { seat: request.seat, includePlayer: () => true })) {
      const hook = entry.plugin.hooks.onStorytellerAction;
      if (!hook) continue;
      const ctx = entry.buildContext();
      if (entry.player && !ctx.ability.active) continue;
      const instanceId = entry.grant?.id ?? ctx.ability.instanceId;
      if (request.instanceId && request.instanceId !== instanceId) continue;
      const deliveryKey = `${key}:ability:${instanceId}`;
      if (completedIntent(deliveryKey, signature)) continue;
      await hook(ctx, event);
      completeIntent(deliveryKey, signature);
    }
    completeIntent(key, signature);
    const checkpoints = [await checkpoint('ability')];
    if (state.phase === 'day') announcePublicLifecycle();
    return result(checkpoints);
  };

  const executionAvailable = () => state.phase !== 'day' || (!state.dayState.executedToday && !state.dayState.dayEnded);
  const immediateMadnessBinding = () => {
    if (state.status === 'ended' || !executionAvailable()) return;
    for (const entry of activeAbilityBindings(state, registry, contexts)) {
      const hook = entry.plugin.hooks.onImmediateMadness;
      if (!hook) continue;
      const ctx = entry.buildContext();
      if (ctx.ability.active && !ctx.ability.impaired) return { ctx, hook, role: entry.role, seat: entry.seat };
    }
  };

  const judgeMadness = async (target: number, evidence: string, intentId: string, speech?: MadnessSpeech): Promise<GameLoopResult> => {
    const player = findPlayer(state, target);
    if (!player) throw new GameLoopError('unknown madness target');
    const key = `judgeMadness:${intentId}`;
    const signature = JSON.stringify({ day: state.dayNumber, phase: state.phase, target, evidence, speech });
    if (completedIntent(key, signature)) return result();
    assertRunning('judgeMadness');
    const executionAllowed = executionAvailable();
    const event = { player: { seat: target, alive: player.alive }, evidence, executionAllowed };
    let execution: number | undefined;
    if (speech) {
      // The host can retry a submission, but cannot put the same utterance on trial twice.
      const speechKey = speech.kind === 'public' ? `speech:public:${speech.seq}` : `speech:witness:${target}:${speech.at}`;
      const current = () => player.alive && executionAvailable() && deps.isSpeechCurrent?.(target, evidence, speech) === true;
      const source = immediateMadnessBinding();
      if (!source || state.ruleState?.[speechKey] || !current()) return result();
      const response = await source.hook(source.ctx, { ...event, current });
      if (response?.immediateExecution?.seat === target && current()) execution = target;
      completeIntent(speechKey, intentId);
      if (execution === undefined) {
        completeIntent(key, signature);
        return result();
      }
    } else {
      for (const entry of activeAbilityBindings(state, registry, contexts)) {
        const response = await entry.plugin.hooks.onMadness?.(entry.buildContext(), event);
        if (response?.immediateExecution && executionAllowed) {
          execution = response.immediateExecution.seat;
          break;
        }
      }
    }
    if (execution !== undefined) {
      await executeSeat(state, execution, { bus, registry, deathResolver, announceAtNight: !!speech });
      if (state.phase === 'day') {
        state.dayState.pendingExecution = null;
        delete state.dayState.acceptedNomination;
      }
    }
    completeIntent(key, signature);
    // Check once after all direct deaths or after the requested execution, then publish day life.
    const checkpoints = [await checkpoint(execution === undefined ? 'death' : 'execution')];
    if (state.phase === 'day') announcePublicLifecycle();
    return result(checkpoints);
  };

  const storytellerKill = async (target: number): Promise<GameLoopResult> => {
    assertRunning('storytellerKill');
    const player = findPlayer(state, target);
    if (!player) {
      throw new GameLoopError(`no player occupies seat ${target}`);
    }

    await deathResolver.submit({
      target: { seat: player.seat, alive: player.alive },
      source: STORYTELLER_KILL_SOURCE,
      sourceSeat: null,
      tags: ['pierce'],
    });

    const checkpoints = [await checkpoint('death')];
    if (state.phase === 'day') {
      announcePublicLifecycle();
    }
    return result(checkpoints);
  };

  return {
    recordPhraseTrigger, useStorytellerAbility, judgeMadness, storytellerKill,
    get immediateMadnessSource() {
      const binding = immediateMadnessBinding();
      if (binding) return { role: binding.role, seat: binding.seat, instanceId: binding.ctx.ability.instanceId };
    },
  };
}

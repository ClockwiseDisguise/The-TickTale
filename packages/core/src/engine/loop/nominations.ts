import { confirmDayAction } from '../../day/confirmation.js';
import type { DayBus } from '../../day/day-bus.js';
import { executeSeat } from '../../day/execution.js';
import {
  acceptNomination as acceptDay,
  assertCanNominate,
  prepareVoteVisibility,
  voteAcceptedNomination,
  type NominationRequest,
  type NominationResolution,
} from '../../day/nomination.js';
import { createDayPolicies } from '../../day/policy.js';
import { createVotingInterruption } from '../../day/voting-interruption.js';
import { findPlayer } from '../../domain/game-state.js';
import { activeAbilityBindings } from '../../plugin/ability-presence.js';
import { STORYTELLER_SEAT } from '../../plugin/granted-ability.js';
import type { GameLoopDeps, NominationCommandResult } from '../game-loop.js';
import { GameLoopError, type GameLoopResult, type LoopLifecycle, type WinCheckpoint } from './lifecycle.js';

type NominationDeps = Pick<GameLoopDeps,
  'state' | 'registry' | 'gateway' | 'deathResolver' | 'contexts' | 'scriptRoles' | 'publicDayPolicy'
>;

export function createNominationCommands(deps: NominationDeps, lifecycle: LoopLifecycle, bus: DayBus) {
  const { state, registry, gateway, deathResolver, contexts } = deps;
  const { assertRunningDay, result, checkpoint, announcePublicLifecycle } = lifecycle;
  const defaults = createDayPolicies(state, registry, contexts, deps.scriptRoles);
  const policies = { ...defaults, public: deps.publicDayPolicy ?? defaults.public };
  const assertCanAttemptNomination = (request: NominationRequest) => {
    assertCanNominate(state, request, policies.public(request.nominator), 'public', !!policies.storytellerExecution);
  };

  // The ballot remains the sole writer. An execution or day end invalidates any outstanding votes.
  const interruption = createVotingInterruption<() => Promise<GameLoopResult>, GameLoopResult>(async execute => {
    const outcome = await execute();
    if (state.dayState.executedToday || state.dayState.dayEnded) {
      for (const decision of gateway.pending()) {
        if (decision.kind === 'vote') gateway.abandon(decision.id);
      }
    }
    return outcome;
  });

  /**
   * 发起提名。普通提名只跑计票；若 `onNomination` 要求立即处决（贞洁者），
   * 则同一命令内按标准处决流程结算并跑 `execution` 检查点。
   *
   * 处决一旦发生，今天的提名即关闭（`executeSeat` 置 `executedToday`），
   * 先前挂着的待处决项一并作废 —— 今天的处决已经用掉了。白天本身不在这里
   * 收尾：`onDusk`、`dusk` 检查点与 `dayEnded` 仍留给说书人的 `endDay`，
   * 与普通白天一致。
   */
  const acceptNomination = async (request: NominationRequest): Promise<GameLoopResult> => {
    assertRunningDay('nominate');
    assertCanAttemptNomination(request);
    if (request.nominee === STORYTELLER_SEAT && !state.dayState.acceptedNomination?.acceptance) {
      const ctx = contexts.buildContext(findPlayer(state, request.nominator)!);
      await confirmDayAction(ctx, '确认受理本次提名', {
        action: 'accept-nomination', targets: [request.nominator], storyteller: true,
      });
    } else if (!state.dayState.acceptedNomination?.acceptance) {
      const nominee = findPlayer(state, request.nominee)!;
      const ctx = contexts.buildContext(nominee);
      const event = {
        nominator: { seat: request.nominator, alive: findPlayer(state, request.nominator)!.alive },
        nominee: { seat: request.nominee, alive: nominee.alive },
      };
      let reference = registry.get(nominee.role)?.dayAbilities?.nominationReference?.(ctx, event);
      if (!reference) {
        for (const entry of activeAbilityBindings(state, registry, contexts, { seat: nominee.seat, includePlayer: () => false })) {
          reference = entry.plugin.dayAbilities?.nominationReference?.(entry.buildContext(), event);
          if (reference) break;
        }
      }
      // A role may add details (e.g. uses remaining) without replacing the nomination itself.
      const confirmation = reference == null || (typeof reference === 'object' && !Array.isArray(reference) && !('action' in reference))
        ? { ...reference, action: 'accept-nomination', targets: [request.nominator, request.nominee],
            nomineeRole: nominee.role, alive: nominee.alive, drunk: ctx.self.status.drunk, poisoned: ctx.self.status.poisoned }
        : reference;
      await confirmDayAction(ctx, '确认受理本次提名', confirmation);
    }
    return (await resolveAcceptance(request)).result;
  };

  function assertNominationDeathSettled(): void {
    if (state.deathResolutionFailed) throw new GameLoopError('cannot continue a nomination after an interrupted death resolution');
  }

  const resolveAcceptance = async (request: NominationRequest): Promise<{
    result: GameLoopResult;
    outcome?: NominationResolution;
  }> => {
    assertNominationDeathSettled();
    const stopped = await acceptDay(state, request, { bus, gateway, policies });
    // A listener may have caught an error after the death pipeline partially committed.
    assertNominationDeathSettled();
    // Nomination listeners can change life before the ballot. Publish at this
    // day boundary so both voters and the next dawn see the correct baseline.
    announcePublicLifecycle();
    const checkpoints: WinCheckpoint[] = [];
    // The nomination fact bounds the complete delivery, including listeners from a previous attempt.
    for (let i = state.journal.entries.length - 1; i >= 0; i--) {
      const { event } = state.journal.entries[i]!;
      if (event.type === 'nomination.made') break;
      if (event.type === 'death.resolved' && event.outcome === 'killed') {
        checkpoints.push(await checkpoint('death'));
        break;
      }
    }
    if (state.status === 'ended') {
      delete state.dayState.acceptedNomination;
      return { result: result(checkpoints), outcome: { ...request, cancelled: true, interrupted: false,
        votes: 0, threshold: 0, result: 'rejected', tied: false, invalidated: false } };
    }
    if (stopped) return finishNomination(stopped, checkpoints);
    return { result: result(checkpoints) };
  };

  const startVote = async (token: string, checkpoints: readonly WinCheckpoint[] = []): Promise<NominationCommandResult> => {
    assertRunningDay('startVote');
    assertNominationDeathSettled();
    const outcome = await voteAcceptedNomination(state, token, { bus, gateway, interruption, policies });
    return finishNomination(outcome, checkpoints);
  };

  const nominate = async (
    request: NominationRequest,
  ): Promise<NominationCommandResult> => {
    assertRunningDay('nominate');
    const prior = state.dayState.acceptedNomination;
    if (prior?.completion && prior.nominator === request.nominator && prior.nominee === request.nominee) {
      return startVote(prior.token);
    }
    const accepted = await resolveAcceptance(request);
    if (accepted.outcome) return { outcome: accepted.outcome, result: accepted.result };
    return startVote(state.dayState.acceptedNomination!.token, accepted.result.checkpoints);
  };

  const finishNomination = async (outcome: NominationResolution, checkpoints: readonly WinCheckpoint[]): Promise<NominationCommandResult> => {
    if (outcome.executionSeat === undefined) {
      return { outcome, result: result(checkpoints) };
    }

    const progress = state.dayState.acceptedNomination?.completion?.execution;
    const execution = await executeSeat(state, outcome.executionSeat, { bus, registry, deathResolver, progress,
      storytellerExecution: policies.storytellerExecution },
      !outcome.interrupted && outcome.executionSeat === outcome.nominee ? outcome.nominator : undefined);
    // 贞洁者的立即处决就是今天的处决：此前通过的提名不再执行。
    state.dayState.pendingExecution = null;
    const settled = result([...checkpoints, await checkpoint('execution', execution.verdict)]);
    if (progress) delete state.dayState.acceptedNomination;
    return { outcome, result: settled };
  };

  /**
   * 提名阶段结束只是推进信号，不落状态、不结算待处决项 —— 处决统一在
   * `endDay` 里结算，晚点提名也仍然合法（Architecture.md §5 / §9-2）。
   */
  const endNominations = async (): Promise<GameLoopResult> => {
    assertRunningDay('endNominations');
    return result();
  };

  return {
    storytellerExecution: policies.storytellerExecution,
    assertCanAttemptNomination,
    getPublicDayPolicy: policies.public,
    prepareVoteVisibility: (token: string) => prepareVoteVisibility(state, token, policies),
    acceptNomination, nominate, startVote, endNominations,
    get canInterruptDay() { return interruption.available; },
    enqueue: interruption.enqueue,
  };
}

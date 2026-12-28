import {
  assertCommand, resolveDayPrivateVisit, type AccountId, type CommandActor, type CommandResult,
  type GameLoopResult, type StartGameRequest,
} from '@ticktale/core';
import { commandStateMarker } from '../command-state.js';
import { RoomError } from '../errors.js';
import { toEngineCommand, type RoomCommandResult, type RoomGameCommand } from '../game-command.js';
import type { SessionDay } from './day.js';
import type { SessionDecisions, SessionDelivery } from './decisions.js';
import { createSessionDeclarations } from './declarations.js';
import type { SessionJournal } from './journal.js';
import type { GameSessionDeps, SessionLifecycle, SessionRuntime } from './types.js';

type Operation = NonNullable<SessionRuntime['operation']>;

/** 房间队列拥有写入权。对局在一个命令内完成发布、提交与恢复，审核和中断沿用当前写入权。 */
export function createSessionCommands(runtime: SessionRuntime, deps: GameSessionDeps, journal: SessionJournal,
  day: SessionDay, decisions: SessionDecisions, delivery: SessionDelivery) {
  const { engine, changed, speech } = runtime;
  const errors = new Map<AccountId, string>();
  let started = false;
  let lifecycle: SessionLifecycle = 'starting';
  let operation: Operation | undefined;

  function checkpoint() {
    const committed = journal.commit(engine.state);
    lifecycle = committed.status === 'ended' ? 'ended' : operation === 'start' ? 'ready' : 'running';
    if (lifecycle === 'ended') delivery.close();
  }
  const declarations = createSessionDeclarations(runtime, deps, day, journal, delivery, checkpoint);

  function recover(name: Operation, before: string | null) {
    let mutated = false;
    try { mutated = before !== commandStateMarker(engine.state); } catch { /* No mutation before initialization. */ }
    const receipt = engine.initialized ? engine.state.dayState.acceptedNomination : undefined;
    const recoverable = (name === 'nominate' && receipt?.acceptance)
      || (name === 'startVote' && receipt?.completion && !receipt.completion.execution?.failedInsideDeath);
    const fatalDeath = engine.initialized && engine.state.deathResolutionFailed;
    if (!fatalDeath && recoverable) {
      journal.capture();
    } else if (fatalDeath || name === 'start' || mutated || (name === 'enterNight' && lifecycle === 'ready')) {
      journal.capture();
      deps.archive?.interrupted(deps.gameId);
      lifecycle = 'failed'; decisions.control.dispose(); delivery.close();
      try { decisions.gateway.close(); } catch { /* Preserve the operation failure. */ }
    }
  }

  async function run<T extends GameLoopResult & Pick<CommandResult, 'nomination'>>(
    actorId: AccountId | undefined, name: Operation, action: () => Promise<T>,
  ): Promise<T> {
    if (operation) throw new RoomError('game-busy', '请先完成当前行动或投票');
    operation = name;
    if (actorId) errors.delete(actorId);
    changed();
    let before: string | null = null;
    let journalHead = 0;
    let failed = false;
    try { before = commandStateMarker(engine.state); journalHead = engine.state.journal.entries.at(-1)?.seq ?? 0; } catch { /* Not initialized yet. */ }
    try {
      const result = await action();
      if (engine.state.deathResolutionFailed) throw new RoomError('invalid-game', '死亡结算中断，对局无法继续');
      // A winning shot closes the engine ballot before its public result is due.
      // The original ballot writer and the declaration share one publication.
      if (name === 'startVote' && declarations.ballotDeclaration) await declarations.ballotDeclaration;
      if (['nominate', 'execute', 'enterDay', 'endDay', 'storytellerKill', 'judgeMadness'].includes(name)) await delivery.waitForResult(name, journalHead);
      // A terminal interruption already published its result and closed the delivery clock.
      if (name === 'enterNight' && engine.state.status === 'ended' && lifecycle !== 'ended') await delivery.waitForResult(name, journalHead);
      if (runtime.disposed) throw new RoomError('invalid-game', 'session was closed');
      if (name === 'enterDay') day.recordDawn(journalHead);
      // An approved declaration settles privately. Its public baseline is committed by declare after reveal.
      if (name !== 'publicClaim') checkpoint();
      if (name === 'enterNight' && engine.state.phase === 'night') journal.completeNight(engine.state.dayNumber + 1);
      day.afterCommand(name, result);
      return result;
    } catch (cause) {
      failed = true;
      if (actorId) errors.set(actorId, name === 'start' ? '开局失败，请检查配置。' : '操作未完成，请检查当前阶段、目标和提名次数后重试。');
      recover(name, before);
      throw cause;
    } finally {
      operation = undefined;
      day.finishCommand(name, failed);
      changed();
    }
  }

  function validate(command: RoomGameCommand, actor: CommandActor): void {
    if (runtime.disposed || lifecycle === 'failed') throw new RoomError('invalid-game', 'session cannot continue');
    if (command.type === 'groupChoiceClock') return decisions.validateClock(command, actor);
    if (command.type === 'reviewDeclaration') return declarations.validateReview(command, actor);
    if (declarations.inProgress) throw new RoomError('game-busy', '请先完成当前声明');
    if (operation) throw new RoomError('game-busy', '请先完成当前行动或投票');
    const { stage: dayStage, executionResolved } = day;
    const receipt = engine.initialized ? engine.state.dayState.acceptedNomination : undefined;
    if ((receipt?.acceptance && command.type !== 'nominate' || receipt?.completion && command.type !== 'startVote') && command.type !== 'forceEnd') {
      throw new RoomError('game-busy', '请先完成当前提名');
    }
    if (['nominations', 'startVote', 'lastCall', 'extend', 'endNominations'].includes(command.type)) {
      return day.validateControl(command.type, actor);
    }
    const authenticated = toEngineCommand(command, actor);
    assertCommand(engine.state, authenticated, deps.registry);
    if (command.type === 'judgeMadness' && command.speech && !speech.current(command.target, command.evidence, command.speech)) {
      throw new RoomError('invalid-game', '该发言已失效或与记录不符');
    }
    if (command.type === 'publicClaim') declarations.validateDeclaration(command, actor);
    if (lifecycle === 'ready' && command.type !== 'enterNight' && command.type !== 'forceEnd') {
      throw new RoomError('wrong-phase', '角色已分发，请先由说书人进入首夜');
    }
    if (authenticated.type === 'nominate') {
      engine.assertCanAttemptNomination({ nominator: authenticated.actor.seat, nominee: authenticated.nominee });
      if ((dayStage !== 'nominations' && !(dayStage === 'accepting' && receipt?.acceptance)) || executionResolved) throw new RoomError('invalid-game', '当前不在提名等待阶段');
    }
    if (command.type === 'privateVisit') {
      const definition = resolveDayPrivateVisit(deps.registry, command.request);
      if (!definition || !(definition.stages ?? ['chat', 'nominations', 'execution', 'complete']).includes(dayStage)) throw new RoomError('wrong-phase', '当前阶段不能使用此能力');
    }
    if (dayStage === 'debate' && command.type !== 'forceEnd' && command.type !== 'judgeMadness'
      && !(command.type === 'publicClaim' && engine.canInterruptDeclaration(declarations.normalizedClaim(command.claim), 'debate'))
      && !(command.type === 'privateVisit' && resolveDayPrivateVisit(deps.registry, command.request)?.stages?.includes('debate'))) throw new RoomError('game-busy', '请先完成当前提名');
    if (command.type === 'execute' && (executionResolved || dayStage !== 'execution')) throw new RoomError('invalid-game', '请先结束提名，再结算今天的处决');
  }

  return {
    get started() { return started; },
    get lifecycle() { return lifecycle; },
    get operation() { return operation; },
    declarations, validate,
    errorFor(actorId: AccountId) { return errors.get(actorId); },
    recordError(actorId: AccountId) {
      errors.set(actorId, '操作未完成，请检查当前对局状态后重试。');
      changed();
    },
    async start(request: StartGameRequest, actorId?: AccountId) {
      if (started || runtime.disposed) throw new Error('game has already started');
      started = true;
      journal.prepare(request);
      return run(actorId, 'start', () => engine.start(request));
    },
    async dispatch(command: RoomGameCommand, actor: CommandActor, actorId?: AccountId): Promise<RoomCommandResult> {
      const replay = declarations.declarationReplay(command, actor); if (replay) return replay;
      if (command.type === 'judgeMadness' && command.speech && declarations.supportsMadnessInterrupt()) return declarations.interruptMadness(command, actor);
      validate(command, actor);
      if (command.type === 'groupChoiceClock') {
        decisions.updateClock(command);
        return { type: 'groupChoiceClock', accepted: true };
      }
      if (command.type === 'reviewDeclaration') {
        declarations.reviewDeclaration(command);
        return { type: 'reviewDeclaration', accepted: true };
      }
      if (command.type === 'publicClaim') {
        const authenticated = toEngineCommand({ ...command,
          intentId: declarations.declarationId(command, actor), claim: declarations.normalizedClaim(command.claim) }, actor);
        return declarations.declare(command, actor, () => run(actorId, 'publicClaim', () => engine.dispatch(authenticated)));
      }
      if (command.type === 'privateVisit' || command.type === 'judgeMadness') {
        const authenticated = toEngineCommand(command, actor);
        if (command.type === 'judgeMadness') speech.begin(command);
        const promise = run(actorId, command.type, () => engine.dispatch(authenticated)).finally(() => {
          if (command.type === 'judgeMadness') speech.finish(command);
        });
        return declarations.rememberAbility(command, actor, promise);
      }
      if (command.type === 'nominate' && actor.kind === 'player') {
        day.accept(actor.seat, command.nominee);
        return run(actorId, 'nominate', () => engine.dispatch({
          type: 'nominate', actor: { kind: 'player', seat: actor.seat }, nominee: command.nominee, acceptOnly: true,
        }));
      }
      if (command.type === 'nominations' || command.type === 'lastCall' || command.type === 'extend' || command.type === 'endNominations') {
        day.control(command.type);
        return { type: command.type, accepted: true };
      }
      if (command.type === 'startVote') {
        const token = day.prepareVote();
        return run(actorId, 'startVote', () => engine.dispatch({ type: 'startVote', actor: { kind: 'storyteller' }, token }));
      }
      const authenticated = toEngineCommand(command, actor);
      return run(actorId, command.type, async () => {
        if (authenticated.type === 'enterNight' && lifecycle !== 'ready' && !engine.state.dayState.dayEnded) {
          const ended = await engine.dispatch({ type: 'endDay', actor: { kind: 'storyteller' } });
          if (ended.ended || engine.state.dayState.acceptedNomination) return ended;
        }
        return engine.dispatch(authenticated);
      });
    },
  };
}

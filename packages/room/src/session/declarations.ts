import {
  assertCommand, declarationQuota, declarationStages, statusOf,
  type CommandActor, type PublicClaim, type PublicClaimRequest, type RegistrationPlan,
} from '@ticktale/core';
import { createDeclarationPresentation } from '../declaration-presentation.js';
import { RoomError } from '../errors.js';
import { toEngineCommand, type RoomCommandResult, type RoomGameCommand, type RoomPublicClaim } from '../game-command.js';
import type { SessionDay } from './day.js';
import type { SessionDelivery } from './decisions.js';
import type { SessionJournal } from './journal.js';
import type {
  DeclarationReview, DeclarationReviewResult, GameSessionDeps, PublicDeclaration, SessionDayStage, SessionRuntime,
} from './types.js';

type ClaimCommand = Extract<RoomGameCommand, { type: 'publicClaim' }>;
type ReviewCommand = Extract<RoomGameCommand, { type: 'reviewDeclaration' }>;
type AbilityCommand = Extract<RoomGameCommand, { type: 'privateVisit' | 'judgeMadness' }>;
interface ActiveReview {
  readonly review: DeclarationReview;
  stage: 'preparing' | 'review' | 'settling';
  pending: boolean;
  settle?: (allowed: boolean) => void;
  registrationPlan?: RegistrationPlan;
  effect?: string;
}

function abilityKey(command: AbilityCommand, actor: CommandActor) {
  return `${actor.kind === 'player' ? actor.seat : 'storyteller'}:${command.type}:${command.intentId}`;
}

/** 每个意图只受理一次。审核、私下结算和公开揭示共享同一份完成回执。 */
export function createSessionDeclarations(runtime: SessionRuntime, deps: Pick<GameSessionDeps, 'registry' | 'automatedHost' | 'liveStorytelling'>,
  day: Pick<SessionDay, 'stage' | 'knownAbilities' | 'awaitingVotes' | 'pause' | 'finishJudgment'>,
  journal: Pick<SessionJournal, 'publicAlive' | 'scriptRoles' | 'baseline' | 'openDeclarationDialog'>,
  delivery: Pick<SessionDelivery, 'waitForResult' | 'waitForDecline'>, checkpoint: () => void) {
  const { now, changed, engine, speech } = runtime;
  const { publicAlive } = journal;
  let pendingDeclaration: PublicDeclaration | undefined;
  let declarationResult: (PublicDeclaration & { text: string }) | undefined;
  let active: ActiveReview | undefined;
  let declarationInProgress = false;
  let ballotDeclaration: Promise<RoomCommandResult> | undefined;
  const declarationReviewResults = new Map<number, DeclarationReviewResult>();
  let lastDeclarationReviewResult: DeclarationReviewResult | undefined;
  const declarationUses = new Map<string, {day: number; units: number; execution?: number}>();
  const declarationIntents = new Map<string, { signature: string; completed: boolean; intentId: string; actor: number; promise: Promise<RoomCommandResult> }>();
  const abilityIntents = new Map<string, { signature: string; promise: Promise<RoomCommandResult> }>();
  const declarationPresentation = createDeclarationPresentation(now, changed, deps.liveStorytelling);
  let declarationDay: number | undefined;
  let declarationStage: SessionDayStage | undefined;

  function declarationId(command: ClaimCommand, actor: CommandActor): string {
    return 'intentId' in command.claim
      ? command.claim.intentId
      : command.intentId ?? `declaration-${engine.state.dayNumber}-${actor.kind === 'player' ? actor.seat : 0}-${declarationLabel(command.claim).replace(/[^A-Za-z0-9_-]/g, '-')}`;
  }
  function normalizedClaim(claim: RoomPublicClaim): PublicClaim {
    if (!('guesses' in claim)) return structuredClone(claim);
    const target = (guess: {target: number | {seat:number}}) => {
      // Admission sees only public life; actual effects query their bound plugin context.
      const seat = typeof guess.target === 'number' ? guess.target : guess.target.seat;
      const player = engine.state.players.find(player => player.seat === seat);
      if (!player) throw new RoomError('invalid-game', '声明目标不存在');
      return { seat, alive: publicAlive.get(seat) ?? true };
    };
    return claim.type === 'teamGuess'
      ? { ...claim, guesses: claim.guesses.map(guess => ({team:guess.team,target:target(guess)})) }
      : { ...claim, guesses: claim.guesses.map(guess => ({role:guess.role,target:target(guess)})) };
  }
  function claimSignature(claim: RoomPublicClaim): string {
    return JSON.stringify('guesses' in claim ? { ...claim, guesses: claim.guesses.map(({target,...guess}) => ({ ...guess, target: typeof target === 'number' ? target : target.seat })) } : claim);
  }
  function declarationLabel(claim: RoomPublicClaim): string {
    return 'tag' in claim ? claim.type + '-' + claim.tag : claim.type;
  }
  function declarationUseKey(seat: number, claim: PublicClaim): string {
    return seat + ':' + declarationQuota(engine.getDayDeclaration(claim), claim).key;
  }
  function validateDeclaration(command: ClaimCommand, actor: CommandActor): void {
    if (actor.kind !== 'player') throw new RoomError('forbidden', '只有入座玩家可以提交声明');
    const claim = normalizedClaim(command.claim);
    const definition = engine.getDayDeclaration(claim);
    const quota = declarationQuota(definition, claim, engine.state);
    if (definition.quota?.scope === 'execution' && quota.execution === undefined) throw new RoomError('wrong-phase', '请在处决后、入夜前声明');
    const previous = declarationUses.get(declarationUseKey(actor.seat, claim));
    const used = previous?.day === engine.state.dayNumber && previous.execution === quota.execution ? previous.units : 0;
    const knownRemaining = day.knownAbilities(actor.seat).declarationRemaining?.[definition.id];
    if (used + quota.units > quota.limit || (knownRemaining !== undefined && quota.units > knownRemaining)) {
      if (quota.execution !== undefined) throw new RoomError('invalid-game', '本次处决后的声明次数已用完');
      throw new RoomError('invalid-game', quota.limit === 1 ? '每个白天只能提交一次声明' : '本次声明超出当前可用额度');
    }
    const dayStage = day.stage;
    const interruptible = (dayStage === 'debate' || dayStage === 'vote') && engine.canInterruptDeclaration(claim, dayStage);
    if (!declarationStages(definition).includes(dayStage) && !interruptible) throw new RoomError('wrong-phase', '当前阶段不能提交声明');
    const id = declarationId(command, actor);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new RoomError('invalid-game', '声明标识无效');
    if (publicAlive.get(actor.seat) === false && !definition.allowDead) throw new RoomError('invalid-game', '死亡玩家不能发表普通声明');
    definition.validate?.(claim, (seat, condition) => engine.state.players.some(player => player.seat === seat)
      && (condition !== 'living' || publicAlive.get(seat) !== false), journal.scriptRoles.map(role => role.id));
  }
  function declarationReplay(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult> | undefined {
    if (command.type === 'privateVisit' || command.type === 'judgeMadness') {
      const key = abilityKey(command, actor);
      const old = abilityIntents.get(key);
      if (old && old.signature !== JSON.stringify(command)) throw new RoomError('invalid-game', '该操作标识已用于其他内容');
      return old?.promise;
    }
    if (command.type !== 'publicClaim' || actor.kind !== 'player') return;
    const old = declarationIntents.get(actor.seat + ':' + declarationId(command, actor));
    if (old && old.signature !== claimSignature(command.claim)) throw new RoomError('invalid-game', '声明标识已用于其他内容');
    return old?.promise;
  }

  function rememberAbility(command: AbilityCommand, actor: CommandActor, promise: Promise<RoomCommandResult>) {
    abilityIntents.set(abilityKey(command, actor), { signature: JSON.stringify(command), promise });
    return promise;
  }

  function validateReview(command: ReviewCommand, actor: CommandActor) {
    if (actor.kind !== 'storyteller') throw new RoomError('forbidden', '只有说书人可以审核声明');
    const review = active?.review;
    if (typeof command.allow !== 'boolean' || !active?.pending || !active.settle || !review ||
        review.id !== command.id || review.actor !== command.actor || review.day !== command.day) {
      throw new RoomError('invalid-game', '该声明审核已结束或已过期');
    }
  }

  function reviewDeclaration(command: ReviewCommand) {
    const { review, stage, settle } = active!;
    if (command.allow && stage === 'preparing') throw new RoomError('invalid-game', '声明登记候选仍在准备');
    if (!command.allow && command.registration !== undefined) throw new RoomError('invalid-game', '驳回声明不能提交登记答案');
    if (command.statementTruth !== undefined && (!command.allow || !engine.getDayDeclarationStatus(command.actor, review.claim)?.eligible)) {
      throw new RoomError('invalid-game', '本次声明无需裁定真假');
    }
    if (command.allow) engine.approveDeclaration({ player: review.actor, claim: review.claim, intentId: review.id },
      command.registration, command.statementTruth);
    active!.settle = undefined;
    settle!(command.allow);
  }

  function prepareReview(current: ActiveReview, request: PublicClaimRequest) {
    const { review } = current;
    const automate = () => {
      if (!deps.automatedHost || runtime.disposed || !current.settle) return;
      // 自动受理不代填登记裁决，所需的私下裁决仍由执行阶段的说书人网关处理。
      engine.cancelDeclarationReview(request);
      engine.approveDeclaration(request);
      current.settle(true);
    };
    return new Promise<boolean>((resolve, reject) => {
      current.settle = resolve;
      const preparation = engine.prepareDeclarationReview(request);
      const effect = engine.getDayDeclarationStatus(review.actor, review.claim)?.prepareReviewEffect?.();
      if (preparation || effect instanceof Promise) {
        current.stage = 'preparing';
        void Promise.all([preparation, effect]).then(([plan, note]) => {
          if (runtime.disposed || active !== current) return;
          current.registrationPlan = plan;
          current.effect = note;
          current.stage = 'review';
          changed();
          automate();
        }).catch(reject);
      } else {
        current.effect = effect;
        automate();
      }
    });
  }

  function declare(command: ClaimCommand, actor: CommandActor, action: () => Promise<RoomCommandResult>) {
    if (actor.kind !== 'player') throw new RoomError('invalid-game', 'invalid declaration');
    const claim = normalizedClaim(command.claim);
    const definition = engine.getDayDeclaration(claim);
    const quota = declarationQuota(definition, claim, engine.state);
    const intentId = declarationId(command, actor);
    const review: DeclarationReview = { id: intentId, actor: actor.seat, day: engine.state.dayNumber, claim };
    const useKey = declarationUseKey(actor.seat, claim);
    const previous = declarationUses.get(useKey);
    const resume = day.pause('all');
    declarationUses.set(useKey, {day: engine.state.dayNumber, execution: quota.execution,
      units: (previous?.day === engine.state.dayNumber && previous.execution === quota.execution ? previous.units : 0) + quota.units});
    declarationInProgress = true;
    const current: ActiveReview = { review, stage: 'review', pending: true };
    const closeDialog = deps.liveStorytelling ? journal.openDeclarationDialog() : undefined;
    active = current;
    changed();
    const request = { player: actor.seat, claim, intentId };
    const verdict = prepareReview(current, request);
    const promise: Promise<RoomCommandResult> = verdict.then(async allowed => {
      if (runtime.disposed) throw new RoomError('invalid-game', 'session was closed');
      current.pending = false;
      const result = { id: review.id, actor: review.actor, day: review.day, allowed };
      if (!allowed) {
        engine.cancelDeclarationReview(request);
        if (!deps.liveStorytelling) await delivery.waitForDecline(review.day, review.actor, review.id);
        if (runtime.disposed) throw new RoomError('invalid-game', 'session was closed');
        declarationReviewResults.set(actor.seat, result); lastDeclarationReviewResult = result;
        return { type: 'publicClaim', accepted: true, allowed: false } as const;
      }
      current.stage = 'settling';
      // Keep the author waiting through private downstream rulings without exposing
      // the host's plan, true eligibility or effects before public publication.
      declarationReviewResults.set(actor.seat, result);
      changed();
      const outcome = await action();
      active = undefined;
      const presentation = definition.presentation?.(claim);
      const resolution = engine.state.journal.entries.findLast(entry => entry.event.type === 'declaration.resolved'
        && entry.event.actor === actor.seat && entry.event.intentId === intentId);
      const resultText = definition.resultText?.(claim, resolution?.event.type === 'declaration.resolved' && resolution.event.died) ?? '';
      if (presentation) pendingDeclaration = { actor: actor.seat, ...presentation, intentId };
      if (declarationDay !== engine.state.dayNumber || declarationStage !== day.stage) declarationResult = undefined;
      declarationDay = engine.state.dayNumber;
      declarationStage = day.stage;
      await declarationPresentation.reveal(intentId, actor.seat, claim, resultText);
      if (runtime.disposed) throw new RoomError('invalid-game', 'session was closed');
      declarationReviewResults.set(actor.seat, result); lastDeclarationReviewResult = result;
      return outcome;
    }).then(result => {
      checkpoint();
      const intent = declarationIntents.get(actor.seat + ':' + intentId);
      if (intent) intent.completed = true;
      if (pendingDeclaration && definition.resultText) {
        const entry = engine.state.journal.entries.findLast(entry => entry.event.type === 'declaration.resolved'
          && entry.event.actor === actor.seat && entry.event.intentId === intentId);
        declarationResult = {...pendingDeclaration, text: definition.resultText(claim,
          entry?.event.type === 'declaration.resolved' && entry.event.died)};
      }
      return result;
    }).finally(() => {
      closeDialog?.();
      pendingDeclaration = undefined;
      active = undefined;
      declarationInProgress = false;
      resume();
      changed();
    });
    declarationIntents.set(actor.seat + ':' + intentId, { signature: claimSignature(claim), actor: actor.seat, intentId, completed: false, promise });
    return promise;
  }

  function canInterruptDeclaration() {
    return day.awaitingVotes && runtime.operation === 'startVote' && engine.canInterruptDay && !declarationInProgress;
  }
  function supportsDeclarationInterrupt(claim: RoomPublicClaim): boolean {
    return canInterruptDeclaration() && engine.canInterruptDeclaration(normalizedClaim(claim), 'vote');
  }
  function supportsMadnessInterrupt(): boolean {
    if (runtime.operation === 'enterNight' && engine.canInterruptNight) return !declarationInProgress;
    return runtime.lifecycle === 'running' && canInterruptDeclaration();
  }

  function trackBallot(promise: Promise<RoomCommandResult>) {
    ballotDeclaration = promise;
    const clear = () => { if (ballotDeclaration === promise) ballotDeclaration = undefined; };
    void promise.then(clear, clear);
    return promise;
  }

  function interruptMadness(command: Extract<RoomGameCommand, { type: 'judgeMadness' }>, actor: CommandActor): Promise<RoomCommandResult> {
    const authenticated = toEngineCommand(command, actor);
    assertCommand(engine.state, authenticated, deps.registry);
    const replay = declarationReplay(command, actor); if (replay) return replay;
    if (runtime.disposed || !supportsMadnessInterrupt()) throw new RoomError('game-busy', '请先完成当前行动');
    if (authenticated.type !== 'judgeMadness') throw new RoomError('invalid-game', 'invalid madness judgment');
    const night = engine.state.phase === 'night';
    if (night && !command.speech) throw new RoomError('game-busy', '夜间仅能插入即时言论裁定');
    speech.begin(command);
    const resume = day.pause('vote');
    declarationInProgress = true;
    changed();
    const journalHead = engine.state.journal.entries.at(-1)?.seq ?? 0;
    const publish = async () => {
      await delivery.waitForResult('judgeMadness', journalHead);
      if (runtime.disposed) throw new RoomError('invalid-game', 'session was closed');
      checkpoint();
      if (!night) day.finishJudgment();
    };
    const promise = engine.interruptMadness(authenticated, night ? publish : undefined).then(async result => {
      if (!night) await publish();
      return result;
    }).finally(() => {
      speech.finish(command);
      declarationInProgress = false;
      resume();
      changed();
    });
    rememberAbility(command, actor, promise);
    return night ? promise : trackBallot(promise);
  }

  function interruptDeclaration(command: RoomGameCommand, actor: CommandActor): Promise<RoomCommandResult> {
    const replay = declarationReplay(command, actor); if (replay) return replay;
    if (runtime.disposed || runtime.lifecycle !== 'running' || command.type !== 'publicClaim' || !supportsDeclarationInterrupt(command.claim)) {
      throw new RoomError('game-busy', '请先完成当前行动');
    }
    const authenticated = toEngineCommand({...command, intentId: declarationId(command, actor)}, actor);
    assertCommand(engine.state, authenticated, deps.registry);
    validateDeclaration(command, actor);
    if (authenticated.type !== 'publicClaim') throw new RoomError('invalid-game', 'invalid declaration');
    const declaration = declare(command, actor, async () => {
      const result = await engine.interruptPublicClaim(authenticated);
      return result;
    });
    return trackBallot(declaration);
  }

  function reviewDetails({ review, stage, effect, registrationPlan }: ActiveReview) {
    const actor = engine.state.players.find(player => player.seat === review.actor)!;
    const actual = engine.getDayDeclarationStatus(actor.seat, review.claim);
    return {
      id: review.id, actor: review.actor, day: review.day, stage,
      ability: engine.getDayDeclaration(review.claim).id,
      actualRole: actor.role, ...statusOf(actor), eligible: actual?.eligible ?? false,
      ...(effect && stage === 'review' ? { reviewEffect: effect } : {}),
      ...(registrationPlan ? { registrationPlan: structuredClone(registrationPlan) } : {}),
      ...(actual ? { remaining: actual.remaining } : {}),
    };
  }

  return {
    releaseSeat(seat: number) {
      declarationReviewResults.delete(seat);
      const prefix = seat + ':';
      for (const cache of [declarationUses, declarationIntents, abilityIntents])
        for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key);
    },
    get inProgress() { return declarationInProgress; },
    get ballotDeclaration() { return ballotDeclaration; },
    canInterruptDeclaration, supportsDeclarationInterrupt, interruptDeclaration,
    supportsMadnessInterrupt, interruptMadness,
    validateReview, reviewDeclaration, validateDeclaration, declare,
    declarationReplay, rememberAbility, declarationId, normalizedClaim,
    snapshot(seat: number | null, isStoryteller: boolean) {
      const pending = active?.pending ? active.review : undefined;
      const result = isStoryteller ? lastDeclarationReviewResult : seat === null ? undefined : declarationReviewResults.get(seat);
      const visible = engine.state.phase === 'day' && declarationStage === day.stage && declarationDay === engine.state.dayNumber;
      const presentation = visible && declarationPresentation.current;
      return {
        ...(pending && (isStoryteller || seat === pending.actor) ? { pendingDeclarationReview: structuredClone(pending) } : {}),
        ...(active && isStoryteller ? { declarationReviewDetails: reviewDetails(active) } : {}),
        ...(presentation ? { declarationPresentation: presentation } : {}),
        ...(result?.day === engine.state.dayNumber ? { declarationReviewResult: { ...result } } : {}),
        ...(pendingDeclaration ? { pendingDeclaration } : {}),
        ...(visible && declarationResult ? { declarationResult } : {}),
        ...(seat !== null ? { usedDeclarationsToday: [...declarationUses.entries()]
          .filter(([key, use]) => use.day === engine.state.dayNumber && key.startsWith(`${seat}:`)
            && (use.execution === undefined || use.execution === journal.baseline?.journal.entries.findLast(entry =>
              entry.audience.kind === 'public' && entry.event.type === 'execution.resolved')?.seq))
          .map(([key]) => key.slice(String(seat).length + 1)),
          completedDeclarationIntents: [...declarationIntents.values()].filter(intent => intent.actor === seat && intent.completed).map(intent => intent.intentId) } : {}),
      };
    },
    tick: declarationPresentation.tick,
    close() {
      declarationPresentation.close();
      active?.settle?.(false);
    },
  };
}

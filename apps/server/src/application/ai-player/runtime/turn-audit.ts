import { LlmPlayerCapacityError, LlmPlayerError, type LlmPlayerFailure } from '@ticktale/llm';
import type {
  PlayerActionAnswer, PlayerCallOptions, PlayerDayStage, PlayerSpeechTrigger, PlayerTask, SpeechAnswer,
} from '@ticktale/llm/player';

export type CancelReason = 'phase_changed' | 'deadline_exceeded' | 'human_interrupt' | 'cursor_passed'
  | 'prefetch_superseded' | 'budget_denied' | 'disposed';

export interface AiTurnAuditEvent {
  readonly requestId: string;
  readonly seat: number;
  readonly day: number;
  readonly stage: PlayerDayStage | 'night';
  readonly taskKind: PlayerTask['kind'];
  readonly trigger?: PlayerSpeechTrigger;
  readonly channel?: 'public' | 'direct' | 'evil';
  readonly route: 'model' | 'shortcut' | 'fallback';
  readonly prefetched?: boolean;
  readonly fastPath?: boolean;
  readonly styleAngle?: string;
  readonly riskAlerts?: readonly string[];
  readonly orderIndex?: number;
  readonly nominator?: number;
  readonly nominee?: number;
  readonly raised?: boolean;
  readonly useDeadVote?: boolean;
  readonly targetSeat?: number;
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly attempts: number;
  /** Largest physical request, including any format retry. */
  readonly inputChars: number;
  readonly latencyMs: number;
  readonly modelMs?: number;
  readonly modelOutcome: 'ok' | 'silent' | 'skip' | 'timeout' | 'aborted' | 'error';
  readonly modelFailure?: LlmPlayerFailure;
  /** Rejected before dispatch. Never count these characters as a transmitted prompt. */
  readonly capacityRejection?: { inputChars: number; capacityChars: number };
  readonly acceptedOutcome: 'accepted' | 'rejected' | 'skipped';
  readonly publishedOutcome: 'published' | 'dropped' | 'not_applicable';
  readonly cancelReason?: CancelReason;
}

export type TurnObserver = (event: AiTurnAuditEvent) => void;
export type TurnAudit = NonNullable<ReturnType<typeof createTurnAudit>>;

export function createTurnAudit(options: {
  requestId: string; seat: number; day: number; stage?: PlayerDayStage | 'night';
  task: PlayerTask; now: () => number; trace?: TurnObserver;
  orderIndex?: number; route?: AiTurnAuditEvent['route'];
}) {
  const { trace, now, requestId, seat, day, stage, orderIndex, route = 'model' } = options;
  if (!trace) return;
  let task = options.task;
  const startedAt = now();
  let finished = false;
  let cancelReason: CancelReason | undefined;
  let attempts = 0;
  let inputChars = 0;
  let fastPath: boolean | undefined;
  let styleAngle: string | undefined;
  let modelStart: number | undefined;
  let modelMs: number | undefined;
  let modelOutcome: AiTurnAuditEvent['modelOutcome'] | undefined = route === 'model' ? undefined : 'skip';
  let modelFailure: LlmPlayerFailure | undefined;
  let capacityRejection: AiTurnAuditEvent['capacityRejection'];
  let choice: Pick<AiTurnAuditEvent, 'raised' | 'useDeadVote' | 'targetSeat'> = {};

  function recordTime() {
    if (modelStart !== undefined) modelMs ??= Math.max(0, now() - modelStart);
  }
  function cancel(reason: CancelReason) { cancelReason ??= reason; }
  function answer(result: SpeechAnswer | PlayerActionAnswer, angle?: string) {
    recordTime();
    if (route === 'model') modelOutcome = 'silent' in result ? 'silent'
      : 'kind' in result && result.kind === 'skip' ? 'skip' : 'ok';
    if ('kind' in result && result.kind === 'vote') choice = { raised: result.raised, useDeadVote: result.useDeadVote };
    if ('kind' in result && result.kind === 'nominate') choice = { targetSeat: result.targetSeat };
    if ('say' in result) styleAngle = angle;
  }
  function failure(error: unknown) {
    recordTime();
    const reason = error && typeof error === 'object' && 'reason' in error ? error.reason : undefined;
    if (error instanceof LlmPlayerError) modelFailure = error.reason;
    if (error instanceof LlmPlayerCapacityError) {
      capacityRejection = { inputChars: error.inputChars, capacityChars: error.capacityChars };
    }
    if (reason === 'budget') cancel('budget_denied');
    if (reason === 'timeout') cancel('deadline_exceeded');
    modelOutcome ??= reason === 'timeout' ? 'timeout' : reason === 'cancelled' || reason === 'budget' ? 'aborted' : 'error';
  }
  const prompt: NonNullable<PlayerCallOptions['onPrompt']> = info => {
    attempts++;
    inputChars = Math.max(inputChars, info.inputChars);
    fastPath = info.fastPath;
  };
  function finish(status: 'accepted' | 'discarded' | 'cancelled') {
    if (finished) return;
    finished = true;
    recordTime();
    const finishedAt = now();
    const accepted = status === 'accepted';
    const skipped = route === 'model' && (modelOutcome === 'silent' || modelOutcome === 'skip');
    const outcome = modelOutcome ?? (cancelReason === 'deadline_exceeded' ? 'timeout'
      : status === 'cancelled' || cancelReason ? 'aborted' : 'error');
    const event: AiTurnAuditEvent = {
      requestId, seat, day, stage: stage ?? 'night', taskKind: task.kind, route,
      ...(task.kind === 'speech' && { trigger: task.trigger, channel: task.channel }),
      ...(task.kind === 'vote' && { nominator: task.nominator, nominee: task.nominee,
        prefetched: task.prefetched === true, orderIndex }),
      ...('riskAlerts' in task && task.riskAlerts?.length && { riskAlerts: [...task.riskAlerts] }),
      ...(modelFailure && { modelFailure }), ...(capacityRejection && { capacityRejection }),
      ...choice, styleAngle, fastPath, startedAt, finishedAt, attempts, inputChars, modelMs,
      latencyMs: Math.max(0, finishedAt - startedAt), modelOutcome: outcome,
      acceptedOutcome: accepted ? skipped ? 'skipped' : 'accepted' : 'rejected',
      publishedOutcome: skipped ? 'not_applicable' : accepted ? 'published' : 'dropped',
      ...(!accepted && (cancelReason || status === 'cancelled') && { cancelReason: cancelReason ?? 'phase_changed' }),
    };
    try { trace!(event); } catch { /* Telemetry cannot alter seat ownership or the receipt. */ }
  }
  return { prompt, answer, cancel, failure, finish, start() { modelStart = now(); }, task(visible: PlayerTask) { task = visible; } };
}

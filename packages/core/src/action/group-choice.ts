import type { JsonValue } from '../domain/json.js';
import type { ActionPresentationRef } from './presentation.js';
import type { DecisionId } from '../domain/ids.js';
import type { PlayerRef } from '../domain/player-ref.js';
import { DecisionAbandonedError, type DecisionGateway } from '../ports/decision-gateway.js';

export type GroupChoiceQuestion =
  | { readonly type: 'option'; readonly options: readonly { readonly id: string; readonly label: string }[] }
  | { readonly type: 'player'; readonly candidates: readonly PlayerRef[] };
export interface GroupChoiceRequest {
  /** Safe wording visible to every participant, independent of their own role. */
  readonly choiceContext?: string;
  readonly seats: readonly number[];
  readonly mode: 'parallel' | 'sequential';
  readonly visibility: 'sealed' | 'public';
  readonly prompt: string;
  /** Alternative for a participant who must not learn the source ability. */
  readonly concealedPrompt?: string;
  readonly questionFor: (seat: number) => GroupChoiceQuestion;
  readonly timeoutMs?: number;
  readonly shareDrafts?: boolean;
  readonly mutableUntilDeadline?: boolean;
  readonly beforeEach?: (seat: number) => Promise<void>;
}
/** Trusted transport metadata. Never project seats: sequential future owners are secret. */
export interface GroupChoiceMetadata {
  readonly id: string;
  readonly mode: GroupChoiceRequest['mode'];
  readonly visibility: GroupChoiceRequest['visibility'];
  readonly seats: readonly number[];
  readonly timeoutMs?: number;
  readonly shareDrafts?: boolean;
  readonly mutableUntilDeadline?: boolean;
}
/** Authorized wire/AI view, constructed by the room for each viewer. */
export interface GroupChoiceView {
  readonly id: string;
  readonly mode: GroupChoiceRequest['mode'];
  readonly visibility: GroupChoiceRequest['visibility'];
  readonly startedAt: number;
  readonly deadlineAt?: number;
  readonly mutableUntilDeadline?: boolean;
  readonly shareDrafts?: boolean;
  readonly ownDraft?: JsonValue;
  readonly drafts?: readonly { readonly seat: number; readonly value: JsonValue }[];
}
/** No clock or voting mutations: the host owns timeout and freezing. */
export async function collectGroupChoices(request: GroupChoiceRequest, deps: {
  readonly concealSeat?: number;
  readonly publishOptionLabels?: boolean;
  readonly nextPresentation?: () => ActionPresentationRef;
  readonly gateway: DecisionGateway;
  readonly nextId: () => DecisionId;
  readonly validSeat: (seat: number) => boolean;
  readonly resolved: (seat: number, value: JsonValue | undefined, groupId: string, optionLabel?: string) => void;
}): Promise<ReadonlyMap<number, JsonValue | undefined>> {
  if (new Set(request.seats).size !== request.seats.length || request.seats.some(seat => !deps.validSeat(seat))) throw new Error('invalid group participants');
  if (request.timeoutMs !== undefined && (!Number.isSafeInteger(request.timeoutMs) || request.timeoutMs <= 0)) throw new Error('invalid group timeout');
  const group: GroupChoiceMetadata = { id: `${deps.nextId()}:group`, seats: [...request.seats], mode: request.mode, visibility: request.visibility,
    ...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
    ...(request.shareDrafts ? { shareDrafts: true } : {}), ...(request.mutableUntilDeadline ? { mutableUntilDeadline: true } : {}) };
  const choices = new Map<number, JsonValue | undefined>();
  const labels = new Map<number, string>();
  // Publish a simultaneous round only once every answer is final. Mutable
  // public drafts remain visible through the live group view.
  const deferResults = request.mode === 'parallel';
  async function collect(seat: number) {
    if (deps.gateway.isGroupAbandoned?.(group.id)) { choices.set(seat, undefined); return; }
    if (request.beforeEach) await request.beforeEach(seat);
    if (deps.gateway.isGroupAbandoned?.(group.id)) { choices.set(seat, undefined); return; }
    const question = request.questionFor(seat);
    const concealed = seat === deps.concealSeat;
    const prompt = concealed ? request.concealedPrompt ?? '请按提示选择一项。' : request.prompt;
    const choiceContext = concealed ? '额外行动' : request.choiceContext;
    const wire = question.type === 'option'
      ? { type: 'chooseOption', prompt, options: question.options.map(option => ({ ...option })) }
      : { type: 'choosePlayer', prompt, candidates: question.candidates.map(player => ({ seat: player.seat, alive: player.alive })), count: { min: 1, max: 1 } };
    let value: JsonValue | undefined;
    try {
      const id = deps.nextId();
      value = await deps.gateway.open({ id, kind: 'choose', ownerSeat: seat, group,
        question: { ...wire, ...(seat > 0 ? { actorSeat: seat } : {}),
          ...(choiceContext ? { choiceContext } : {}),
          presentation: deps.nextPresentation?.() ?? { actionId: `${id}:action`, groupId: group.id, stepIndex: 0 } },
        parse: raw => {
          const candidate = question.type === 'player' && Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
          if (question.type === 'option' && typeof candidate === 'string' && question.options.some(option => option.id === candidate)) return candidate;
          if (question.type === 'player' && typeof candidate === 'number' && question.candidates.some(player => player.seat === candidate)) return candidate;
          throw new Error('answer is outside group choice candidates');
        } });
    } catch (error) { if (!(error instanceof DecisionAbandonedError)) throw error; }
    // 只记录本座实际见到并选中的选项。并行题仍等全员定稿后统一写日志。
    if ((request.visibility === 'sealed' || deps.publishOptionLabels) && question.type === 'option' && typeof value === 'string') {
      const label = question.options.find(option => option.id === value)?.label;
      if (label) labels.set(seat, label);
    }
    choices.set(seat, value);
    if (!deferResults) deps.resolved(seat, value, group.id, labels.get(seat));
  }
  if (request.mode === 'parallel') await Promise.all(request.seats.map(collect));
  else for (const seat of request.seats) await collect(seat);
  if (deferResults) for (const seat of request.seats) deps.resolved(seat, choices.get(seat), group.id, labels.get(seat));
  return new Map(request.seats.map(seat => [seat, choices.get(seat)]));
}

import type { SeatChatRoute } from '@ticktale/communication';
import type { PlayerCallOptions, PlayerRequestTask, PlayerSpeechTask, PlayerTurnResult, SpeechAnswer } from '@ticktale/llm/player';
import type { SeatStateSnapshot } from './room-ai-state.js';
import type { createSeatTurns, SeatTurn, TurnReceipt } from './room-ai-turns.js';
import type { TurnAudit } from './turn-audit.js';

export interface SpeechRequest {
  readonly opportunityId: string;
  readonly requestId: string;
  readonly playerId: string;
  readonly requestTask: Extract<PlayerRequestTask, 'public-chat' | 'human-private-chat' | 'ai-private-chat'>;
  readonly task: PlayerSpeechTask;
  readonly route: SeatChatRoute;
  readonly deadlineAt: number;
  readonly turns: ReturnType<typeof createSeatTurns>;
  readonly audit?: TurnAudit;
  readonly debouncedHumanWake?: boolean;
  /** A prepared draft may wait for an earlier seat or a human response. */
  readyToPublish?(): boolean;
  tailValid(): boolean;
  refresh(): Promise<void>;
  valid(): boolean;
  generate(snapshot: SeatStateSnapshot, call: PlayerCallOptions): Promise<PlayerTurnResult<SpeechAnswer>>;
  write(say: string, canPublish: () => boolean, operationId: string): Promise<Awaited<ReturnType<SeatTurn['write']>> | 'retry'>;
  lookup(operationId: string): ReturnType<SeatTurn['lookup']>;
}

type SpeechIdentity = Pick<SpeechRequest, 'opportunityId' | 'requestId' | 'playerId' | 'requestTask' | 'task' | 'deadlineAt'>;

export interface SpeechScheduled extends SpeechIdentity {
  readonly seat: number;
}

export type SpeechCompletion = SpeechIdentity & (
  | { readonly kind: 'speech-ready'; readonly result: PlayerTurnResult<Extract<SpeechAnswer, { say: readonly string[] }>>; readonly receipt: TurnReceipt; readonly lastSeq: number }
  | { readonly kind: 'silent'; readonly result: PlayerTurnResult<Extract<SpeechAnswer, { silent: true }>> }
  | { readonly kind: 'expired'; readonly waitingForChannel: boolean }
  | { readonly kind: 'cancelled' | 'failed' }
);

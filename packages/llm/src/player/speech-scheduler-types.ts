import type { LlmPlayer, PlayerContext, PlayerResult, PlayerSpeechIntent, PlayerSpeechOpportunity } from './types.js';

export type PlayerSpeechTrigger = 'opening' | 'proactive' | 'mentioned' | 'reply' | 'defense';
export type SpeechTimeRange = readonly [min: number, max: number];
/** All times are milliseconds. Random ranges include both endpoints. */
export interface PlayerSpeechTiming {
  readonly delaysMs?: Partial<Readonly<Record<PlayerSpeechTrigger, SpeechTimeRange>>>;
  /** Smaller values run first when multiple messages are eligible. */
  readonly priority?: Partial<Readonly<Record<PlayerSpeechTrigger, number>>>;
  readonly publicGapMs?: SpeechTimeRange;
  readonly publicCooldownMs?: SpeechTimeRange;
  readonly directCooldownMs?: SpeechTimeRange;
  readonly humanPauseMs?: number;
}
export interface PlayerSpeechState {
  readonly context: PlayerContext;
  /** A version of this player's authorized context, including relevant conversation. */
  readonly revision: string;
}
export interface PlayerSpeechRequest {
  readonly playerId: string;
  readonly opportunity: PlayerSpeechOpportunity;
  readonly trigger: PlayerSpeechTrigger;
  /** Absolute milliseconds in the same clock as now(). */
  readonly expiresAt: number;
}
export interface ScheduledPlayerSpeech {
  readonly id: string;
  readonly trigger: PlayerSpeechTrigger;
  readonly revision: string;
  readonly result: PlayerResult<Exclude<PlayerSpeechIntent, { readonly kind: 'silent' }>>;
}
export interface PlayerSpeechFailure {
  readonly id: string;
  readonly playerId: string;
  readonly reason: 'model-failed' | 'invalid-result' | 'state-unavailable';
}
export interface PlayerSpeechSchedulerOptions {
  readonly gameId: string;
  readonly player: Pick<LlmPlayer, 'speak'>;
  readonly getState: (playerId: string, opportunity: PlayerSpeechOpportunity) => PlayerSpeechState | undefined;
  readonly timing?: PlayerSpeechTiming;
  readonly now?: () => number;
  /** Must return a finite value in [0, 1). */
  readonly random?: () => number;
  readonly onFailure?: (failure: PlayerSpeechFailure) => void;
  /** An unsent opportunity expired, was cancelled, or was superseded. */
  readonly onDiscard?: () => void;
}
export interface PlayerSpeechScheduler {
  schedule(request: PlayerSpeechRequest): string;
  noteHumanTyping(pair?: { readonly senderId: string; readonly recipientId: string }): void;
  noteHumanMessage(message: { readonly senderId: string; readonly recipientId?: string }): void;
  /** Starts eligible generation and returns ready intents once. Cooldowns start at release. */
  tick(): readonly ScheduledPlayerSpeech[];
  cancel(id: string): boolean;
  dispose(): void;
}

import type { PersonaCard } from '@ticktale/content/personas';
import type { Category } from '@ticktale/content/roles';
import type { PlayerChoiceOrigin, PlayerCountRange } from '@ticktale/core';
import type { AbortSignalLike, RequestTask } from '../client/chat-completion.js';

export type PlayerPhase = 'setup' | 'night' | 'day';
export type PlayerDayStage = 'chat' | 'nominations' | 'accepting' | 'debate' | 'vote' | 'execution' | 'complete';
export type PlayerAlignment = 'good' | 'evil';
export const PLAYER_TURN_PROTOCOL_VERSION = 'player-turn-v6';

export interface PublicRoleCard {
  readonly id: string;
  readonly name: string;
  readonly ability: string;
  readonly category?: Category;
}

export interface PlayerSelf {
  readonly seat: number;
  readonly name: string;
  readonly role: string | null;
  readonly alignment: PlayerAlignment | null;
  readonly alive: boolean;
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly dayStage?: PlayerDayStage;
  readonly table: readonly { readonly seat: number; readonly name: string; readonly alive: boolean }[];
  readonly pendingNomination?: { readonly nominator: number; readonly nominee: number };
  readonly tallyConcealed?: true;
  readonly dayPolicy?: import('@ticktale/core').ResolvedDayPolicy;
  readonly voting?: {
    readonly visibility?: 'blind' | 'public';
    readonly nominator: number;
    readonly nominee: number;
    readonly threshold?: number;
    readonly pendingExecution?: number | null;
    readonly highestVotes?: number | null;
    readonly votesToLead?: number;
    readonly order?: readonly number[];
    readonly cursor?: number;
    readonly myOrderIndex?: number;
    readonly confirmedYesVotes?: number;
    readonly remainingVotersAfterMe?: number;
    readonly ballots?: readonly { readonly seat: number; readonly raised: boolean; readonly votes?: number; readonly counted?: boolean }[];
  };
  readonly butlerVote?: { readonly master: number | null; readonly unlocked: boolean };
  readonly deadVoteAvailable?: boolean;
  readonly remaining?: 0 | 1;
}

interface PlayerDeliveredText {
  readonly id: string;
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly text: string;
}

export interface PlayerInformation extends PlayerDeliveredText {
  /** Formal recognition delivered to this seat, never inferred from prose. */
  readonly recognition?:
    | { readonly demon: number; readonly minions: readonly number[] }
    | { readonly audience: 'demon' | 'minions'; readonly demons: readonly number[]; readonly minions: readonly number[] };
  readonly roleInPlay?: string;
}
export interface PlayerActionRecord extends PlayerDeliveredText {
  readonly targetSeats?: readonly number[];
  readonly abilityRole?: string;
}
export interface ActionCandidateHint {
  readonly seat: number;
  readonly alive: boolean;
  readonly isSelf?: true;
  readonly knownTeammate?: 'demon' | 'minion';
  /** Delivered recognition candidates can include a Magician and do not certify true roles. */
  readonly recognitionCandidate?: 'demon' | 'minion';
  readonly priorTargetDays?: readonly number[];
}
export type PlayerChatSpeaker = number | {
  readonly kind: 'storyteller' | 'spectator';
  readonly id: string;
  readonly name: string;
};
export type PlayerLogEntry = PlayerDeliveredText & (
  | { readonly kind: 'chat'; readonly channel?: 'evil'; readonly from: PlayerChatSpeaker; readonly to?: PlayerChatSpeaker }
  | { readonly kind: 'public' | 'death' }
);

export const bluffReasons = ['magnet', 'bait', 'cover', 'stall', 'blend', 'pollute', 'frame'] as const;
export const bluffStages = ['planned', 'claimed', 'covering', 'dropped'] as const;
export const bluffExitMethods = ['jam', 'counter', 'pass'] as const;
export const strategyStances = ['push', 'watch', 'defend'] as const;
export const disclosureModes = ['full', 'half', 'fake', 'others-only'] as const;
export const moodKinds = ['calm', 'pressed', 'angry', 'eager', 'uneasy'] as const;
export const moodIntensities = [1, 2, 3] as const;
export const seatLeans = ['good', 'sus', 'evil', 'unknown'] as const;
export type SeatLean = typeof seatLeans[number];
export const voteIntents = ['push', 'willing', 'hold', 'avoid'] as const;
export type VoteIntent = typeof voteIntents[number];

export interface SeatBoardEntry {
  readonly claim?: string;
  readonly info?: string;
  readonly lean?: SeatLean;
  readonly vote?: VoteIntent;
  readonly note?: string;
}

export interface PlayerMemory {
  readonly notebook: string;
  readonly board?: Readonly<Record<string, SeatBoardEntry>>;
}

export interface PlayerBluff {
  readonly roleId: string;
  readonly why: typeof bluffReasons[number];
  readonly stage: typeof bluffStages[number];
  readonly reading?: string;
  readonly exit?: {
    readonly when?: string;
    readonly line?: string;
    readonly how?: typeof bluffExitMethods[number];
  };
}

export interface PlayerStrategy {
  readonly bluff: PlayerBluff | null;
  readonly stance: typeof strategyStances[number];
  readonly disclose: typeof disclosureModes[number];
  readonly push: { readonly target: number } | null;
  readonly note: string;
}

export interface PersonaSelection {
  readonly cardId: string;
}

export interface PlayerPersona {
  readonly cardId: string;
  readonly mood: {
    readonly kind: typeof moodKinds[number];
    readonly intensity: typeof moodIntensities[number];
  };
}

export interface PlayerState {
  readonly memory: PlayerMemory;
  readonly strategy: PlayerStrategy;
  readonly persona: PlayerPersona;
}

export interface PlayerContext extends PlayerState {
  readonly self: PlayerSelf;
  readonly information: readonly PlayerInformation[];
  readonly actions: readonly PlayerActionRecord[];
  readonly log: readonly PlayerLogEntry[];
}

export interface PlayerStatePatch {
  readonly memory?: {
    readonly notebook?: string;
    readonly board?: Readonly<Record<string, SeatBoardEntry | null>>;
  };
  readonly strategy?: Partial<Omit<PlayerStrategy, 'bluff'>> & {
    readonly bluff?: Partial<PlayerBluff> | null;
  };
  readonly persona?: { readonly mood?: Partial<PlayerPersona['mood']> };
}

export type StateScope = {
  readonly seats: readonly number[];
  readonly roleIds: readonly string[];
  readonly maxBubbles?: PersonaCard['maxBubbles'];
};

interface TaskInstruction {
  readonly prompt?: string;
  readonly group?: import('@ticktale/core').GroupChoiceView;
}

export type PlayerSpeechTrigger = 'opening' | 'proactive' | 'prosecute' | 'defense' | 'reply';
export type PlayerSpeechTask = TaskInstruction & {
  readonly kind: 'speech';
  readonly trigger: PlayerSpeechTrigger;
} & (
  | { readonly channel: 'public' | 'evil'; readonly to?: never }
  | { readonly channel: 'direct'; readonly to: PlayerChatSpeaker }
);

export type PlayerActionTask = TaskInstruction & (
  | (PlayerChoiceOrigin & PlayerCountRange & { readonly kind: 'choosePlayers'; readonly candidates: readonly number[]; readonly requiredSeats?: readonly number[] })
  | (PlayerChoiceOrigin & { readonly kind: 'chooseRole'; readonly candidates: readonly string[]; readonly allowSkip?: boolean })
  | { readonly kind: 'chooseAlignment'; readonly candidates: readonly PlayerAlignment[] }
  | { readonly kind: 'nominate'; readonly candidates: readonly number[] }
  | { readonly kind: 'teamGuess'; readonly candidates: readonly number[]; readonly allowSkip: true }
  | { readonly kind: 'vote'; readonly nominator: number; readonly nominee: number; readonly canRaise: boolean;
      readonly isDead: boolean; readonly deadVoteAvailable: boolean; readonly maxVotes?: number; readonly consumeDeadVote?: boolean }
  | { readonly kind: 'ability'; readonly options: readonly { readonly id: string; readonly description: string; readonly targetSeats?: readonly number[] }[];
      readonly allowSkip?: boolean }
  | { readonly kind: 'confirm' }
);

export type PlayerTask = PlayerSpeechTask | PlayerActionTask;
export type SpeechAnswer = { readonly say: readonly string[]; readonly mentions?: readonly number[] } | { readonly silent: true };

export type PlayerActionAnswer =
  | { readonly kind: 'choosePlayers'; readonly seats: readonly number[] }
  | { readonly kind: 'chooseRole'; readonly roleId: string | null }
  | { readonly kind: 'chooseAlignment'; readonly alignment: PlayerAlignment }
  | { readonly kind: 'nominate'; readonly targetSeat: number }
  | { readonly kind: 'teamGuess'; readonly guesses: readonly { readonly target: number; readonly team: 'minion' | 'demon' }[] }
  | { readonly kind: 'vote'; readonly raised: boolean; readonly useDeadVote: boolean; readonly votes?: number }
  | { readonly kind: 'ability'; readonly optionId: string }
  | { readonly kind: 'confirm' }
  | { readonly kind: 'skip' };

export type TurnOutput<A> = { readonly update: PlayerStatePatch; readonly answer: A };

interface PlayerTurnBinding {
  readonly gameId: string;
  readonly playerId: string;
  readonly requestId: string;
}

export interface PlayerTurnResult<A> extends TurnOutput<A>, PlayerTurnBinding {}

export type PlayerRequestTask = Exclude<RequestTask, 'storyteller'>;

export interface PlayerCallOptions extends PlayerTurnBinding {
  /** Host usage category, including who participates in a direct conversation. */
  readonly requestTask: PlayerRequestTask;
  readonly signal?: AbortSignalLike;
  /** Absolute milliseconds in the same clock as the provider's now(). */
  readonly deadlineAt?: number;
  /** For adaptive action windows, the host synchronously updates deadlineAt within the original opportunity. */
  readonly requestThinkingWindow?: (minimumMs: number) => void;
}

export interface LlmPlayer {
  speak(context: PlayerContext, task: PlayerSpeechTask, call: PlayerCallOptions): Promise<PlayerTurnResult<SpeechAnswer>>;
  decide(context: PlayerContext, task: PlayerActionTask, call: PlayerCallOptions): Promise<PlayerTurnResult<PlayerActionAnswer>>;
}

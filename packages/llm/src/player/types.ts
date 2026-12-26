import type { PersonaCard } from '@ticktale/content/personas';
import type { Category } from '@ticktale/content/roles';
import type { PlayerChoiceOrigin, PlayerCountRange, ResolvedDayPolicy } from '@ticktale/core';
import type { AbortSignalLike, RequestTask } from '../client/chat-completion.js';

export type PlayerPhase = 'setup' | 'night' | 'day';
export type PlayerDayStage = 'chat' | 'nominations' | 'accepting' | 'debate' | 'vote' | 'execution' | 'complete';
export type PlayerAlignment = 'good' | 'evil';
export const AI_PLAYER_PROTOCOL = 'ticktale-ai-player' as const;

export interface PublicRoleCard {
  readonly id: string;
  readonly name: string;
  readonly ability: string;
  readonly category?: Category;
}

export interface DeathRecord {
  readonly day: number;
  readonly phase: 'night' | 'day';
  readonly cause: 'night' | 'execution' | 'ability';
}

export type FormalRecognition =
  | { readonly demon: number; readonly minions: readonly number[] }
  | { readonly audience: 'demon' | 'minions'; readonly demons: readonly number[]; readonly minions: readonly number[] };

/** First-person identity anchor for the acting seat. */
export interface SelfAnchor {
  readonly seat: number;
  readonly name: string;
  readonly role: string | null;
  readonly roleName?: string | null;
  readonly alignment: PlayerAlignment | null;
  readonly alive: boolean;
  readonly deadVoteAvailable: boolean;
  readonly diedOn?: DeathRecord;
  readonly recognition?: FormalRecognition;
  readonly madnessConstraint?: string;
  readonly remaining?: 0 | 1;
}

/** Canonical read-only per-seat objective table state computed by the host. */
export interface BoardSeatFacts {
  readonly seat: number;
  readonly name: string;
  readonly isSelf?: true;
  readonly alive: boolean;
  readonly deadVoteUsed: boolean;
  readonly diedOn?: DeathRecord;
  readonly revivedOnDay?: number;
  readonly nominatedToday: boolean;
  readonly wasNominatedToday: boolean;
  readonly publicFlags?: readonly string[];
}

export type DayCourtOutcome = 'on_block' | 'tied' | 'failed' | 'invalidated' | 'immediate_execution';

export interface DayCourtRound {
  readonly index: number;
  readonly nominator: number;
  readonly nominee: number;
  readonly votes: number;
  readonly threshold: number;
  readonly yesVoters?: readonly number[];
  readonly outcome: DayCourtOutcome;
}

export interface ActiveCourtView {
  readonly mode: 'debate' | 'vote';
  readonly nominator: number;
  readonly nominee: number;
  readonly visibility?: 'blind' | 'public';
  readonly order?: readonly number[];
  readonly cursor?: number;
  readonly myOrderIndex?: number;
  readonly confirmedYesVotes?: number;
  readonly remainingVotersAfterMe?: number;
  readonly yesVotersSoFar?: readonly number[];
}

/** Tie-safe, stage-unified court ledger available across speech, nominate, and vote. */
export interface DayCourtView {
  readonly day: number;
  readonly stage: PlayerDayStage;
  readonly aliveCount: number;
  readonly voteThreshold: number;
  readonly onBlock: number | null;
  readonly highestVotesToBeat: number | null;
  readonly votesNeededToLead: number;
  readonly executedToday: number | null;
  readonly tallyConcealed?: true;
  readonly active?: ActiveCourtView;
  readonly rounds: readonly DayCourtRound[];
}

export interface YesterdayNominationSummary {
  readonly nominator: number;
  readonly nominee: number;
  readonly votes: number;
  readonly yesVoters?: readonly number[];
  readonly outcome: DayCourtOutcome;
}

export interface PublicLedgerDay {
  readonly day: number;
  readonly nightDeaths: readonly number[];
  readonly revivals?: readonly number[];
  readonly executed?: {
    readonly seat: number;
    readonly died: boolean;
    readonly via?: 'vote' | 'virgin' | 'ability';
  };
  readonly publicEvents?: readonly string[];
}

/** Tiered historical public ledger: today is in dayCourt, yesterday keeps compact yes-voters, older keeps major outcomes. */
export interface PublicLedger {
  readonly yesterdayNominations?: readonly YesterdayNominationSummary[];
  readonly days: readonly PublicLedgerDay[];
}

interface PlayerDeliveredText {
  readonly id: string;
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly text: string;
}

export interface PlayerInformation extends PlayerDeliveredText {
  /** Formal recognition delivered to this seat, never inferred from prose. */
  readonly recognition?: FormalRecognition;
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

export interface PublicChatEntry extends PlayerDeliveredText {
  readonly from: PlayerChatSpeaker;
}

export interface PrivateChatEntry extends PlayerDeliveredText {
  readonly channel: 'direct' | 'evil';
  readonly from: PlayerChatSpeaker;
  readonly to?: PlayerChatSpeaker;
}

export const bluffReasons = ['magnet', 'bait', 'cover', 'stall', 'blend', 'pollute', 'frame'] as const;
export const bluffStages = ['planned', 'claimed', 'covering', 'dropped'] as const;
export const bluffExitMethods = ['jam', 'counter', 'pass'] as const;
export const strategyStances = ['push', 'watch', 'defend'] as const;
export const disclosureModes = ['full', 'half', 'fake', 'others-only'] as const;
export const seatLeans = ['good', 'sus', 'evil', 'unknown'] as const;
export type SeatLean = typeof seatLeans[number];
export const voteIntents = ['push', 'willing', 'hold', 'avoid'] as const;
export type VoteIntent = typeof voteIntents[number];
export const nominationMotives = ['lead', 'self_defense', 'tie_save', 'virgin_test', 'overthrow'] as const;
export type NominationMotive = typeof nominationMotives[number];

/** Subjective per-seat read maintained by the player (never stores objective alive/vote facts or self seat). */
export interface SubjectiveSeatNote {
  readonly claim?: string;
  readonly info?: string;
  readonly lean?: SeatLean;
  readonly vote?: VoteIntent;
  readonly note?: string;
}

export interface PlayerMemory {
  /** First-person working thesis (<= 240 chars). */
  readonly thesis: string;
  /** Subjective per-seat reads keyed by seat number string (excluding self seat). */
  readonly reads: Readonly<Record<string, SubjectiveSeatNote>>;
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

export interface StrategyPush {
  readonly target: number;
  readonly day?: number;
  readonly reason?: string;
}

export interface WhisperIntent {
  readonly target: number;
  readonly topic: string;
  readonly day?: number;
}

export interface PlayerStrategy {
  readonly bluff: PlayerBluff | null;
  readonly stance: typeof strategyStances[number];
  readonly disclose: typeof disclosureModes[number];
  readonly push: StrategyPush | null;
  readonly whisperIntent: WhisperIntent | null;
  readonly note: string;
}

export interface PersonaSelection {
  readonly cardId: string;
}

export interface PlayerPersona {
  readonly cardId: string;
}

export interface PlayerState {
  readonly memory: PlayerMemory;
  readonly strategy: PlayerStrategy;
  readonly persona: PlayerPersona;
}

export interface PlayerContext extends PlayerState {
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly dayStage?: PlayerDayStage;
  readonly dayPolicy?: ResolvedDayPolicy;
  readonly butlerVote?: { readonly master: number | null; readonly unlocked: boolean };
  readonly self: SelfAnchor;
  readonly board: readonly BoardSeatFacts[];
  readonly dayCourt?: DayCourtView;
  readonly publicLedger: PublicLedger;
  readonly publicChat: readonly PublicChatEntry[];
  readonly currentCourtSpeeches?: readonly PublicChatEntry[];
  readonly privateChat: readonly PrivateChatEntry[];
  readonly information: readonly PlayerInformation[];
  readonly actions: readonly PlayerActionRecord[];
}

export interface PlayerStatePatch {
  readonly memory?: {
    readonly thesis?: string;
    readonly reads?: Readonly<Record<string, SubjectiveSeatNote | null>>;
  };
  readonly strategy?: Partial<Omit<PlayerStrategy, 'bluff'>> & {
    readonly bluff?: Partial<PlayerBluff> | null;
  };
}

export type StateScope = {
  readonly seats: readonly number[];
  readonly roleIds: readonly string[];
  readonly selfSeat?: number;
  /** The host's day at generation time, when validating a fresh model update. */
  readonly day?: number;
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
  /** Published public speech angles, oldest first. Never advanced by a cancelled draft. */
  readonly recentAngles?: readonly string[];
} & (
  | { readonly channel: 'public' | 'evil'; readonly to?: never }
  | { readonly channel: 'direct'; readonly to: PlayerChatSpeaker }
);

export type PlayerActionTask = TaskInstruction & (
  | (PlayerChoiceOrigin & PlayerCountRange & { readonly kind: 'choosePlayers'; readonly candidates: readonly number[]; readonly requiredSeats?: readonly number[] })
  | (PlayerChoiceOrigin & { readonly kind: 'chooseRole'; readonly candidates: readonly string[]; readonly allowSkip?: boolean })
  | { readonly kind: 'chooseAlignment'; readonly candidates: readonly PlayerAlignment[] }
  | { readonly kind: 'nominate'; readonly candidates: readonly number[];
      readonly riskAlerts?: readonly string[]; readonly nominationFallback?: boolean }
  | { readonly kind: 'teamGuess'; readonly candidates: readonly number[]; readonly allowSkip: true }
  | { readonly kind: 'vote'; readonly nominator: number; readonly nominee: number; readonly canRaise: boolean;
      readonly riskAlerts?: readonly string[]; readonly prefetched?: boolean;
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
  | { readonly kind: 'nominate'; readonly targetSeat: number; readonly motive?: NominationMotive }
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

export interface PlayerTurnResult<A> extends TurnOutput<A>, PlayerTurnBinding {
  /** Provider-owned style metadata, separate from the model's answer. */
  readonly styleAngle?: string;
}

export type PlayerRequestTask = Exclude<RequestTask, 'storyteller'>;

export interface PlayerCallOptions extends PlayerTurnBinding {
  /** Host usage category, including who participates in a direct conversation. */
  readonly requestTask: PlayerRequestTask;
  readonly signal?: AbortSignalLike;
  /** Absolute milliseconds in the same clock as the provider's now(). */
  readonly deadlineAt?: number;
  /** Admission floor for a short public prosecution or defense, in milliseconds. */
  readonly courtSpeechMinRemainingMs?: number;
  /** Effective time needed for ordinary speech after resolving the current credential. */
  readonly onSpeechWindow?: (minimumMs: number) => void;
  /** Per physical dispatch. Contains no message text or credentials. */
  readonly onPrompt?: (info: { inputChars: number; fastPath: boolean }) => void;
  /** For adaptive action windows, the host synchronously updates deadlineAt within the original opportunity. */
  readonly requestThinkingWindow?: (minimumMs: number) => void;
}

export interface LlmPlayer {
  speak(context: PlayerContext, task: PlayerSpeechTask, call: PlayerCallOptions): Promise<PlayerTurnResult<SpeechAnswer>>;
  decide(context: PlayerContext, task: PlayerActionTask, call: PlayerCallOptions): Promise<PlayerTurnResult<PlayerActionAnswer>>;
}

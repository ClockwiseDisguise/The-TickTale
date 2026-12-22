import type { RoomEntry } from '../../shared/types';
import type { RoomChat } from './chat/transport';
import type { InformationChoice, NightInformation } from './night/types';
export type { Category } from '../../shared/roles/catalog';
import type { AiSpeechConfigDto, ConfigurationDto, DecisionDto, GameDto, RoleDto, ScriptDto, CardContentDto, PhaseCompletionDto } from '@ticktale/protocol';
import type { JournalEntry } from '@ticktale/core';
type Mode = 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7';
export type Phase = 'setup' | 'night' | 'day' | 'finished';
export type DayStage = 'chat' | 'nominations' | 'accepting' | 'debate' | 'vote' | 'execution' | 'complete';
export type Faction = 'good' | 'evil';
export interface Seat { id: string; number: number; playerId?: string; guest?: true; cardBackId?: string; name?: string; avatar?: string; online: boolean; alive: boolean; deadVoteUsed: boolean; publicRole?: string; revealedRole?: string; revealedFaction?: Faction; perceivedReveal?: string }
export interface SecretSeat { id: string; trueRole?: string; perceivedRole?: string; trueFaction: Faction; drunk: boolean; poisoned: boolean; madness?: string; presetRole?: string; presetPerceivedRole?: string }
export interface NightAction { recipientIds?: string[]; draftNotice?: string; round?: number; decision?: DecisionDto; canAnswer?: boolean; recognition?: { recipientIds: string[]; playerIds: string[]; text: string }; setup?: 'redHerring'; informationNone?: boolean; informationChoice?: InformationChoice; id: string; actorId: string; roleId: string; mode: Mode; stage: 'choose' | 'decision' | 'complete'; status: 'waiting' | 'active' | 'done' | 'skipped' | 'delegated'; targets: string[]; roleTargets: string[]; targetCount: number; roleCount: number; eligiblePlayers: string[]; eligibleRoles: string[]; remainingUses?: number; deadline?: number; result?: string; canAdjust?: boolean; trigger?: string }
export interface Nomination { actorId: string; targetId: string; order: string[]; cursor: number; visibility?: 'public' | 'blind'; votes: Record<string, boolean>; voteCounts?: Record<string, number>; hands?: Record<string, { raised: boolean; votes?: number; useDeadVote: boolean }> }
export interface NightAction {
  ownerRoleId?: string;
  displayId?: string; queueLabel?: string; queueRoleId?: string;
  choiceOperation?: 'exchange' | 'kill' | 'assign'; assignmentRoles?: string[]; choiceIndex?: number; choiceTotal?: number; choiceContext?: string;
  cardRecipientId?: string;
  parallelChoiceId?: string;
  parallelChoices?: readonly { actorId: string; text?: string; targets: string[] }[];
  /** 只由说书人回看生成，每行保留该收件人实收的信息。 */
  outsiderChanges?: readonly { target: string; role?: string; receipt?: NightAction }[];
  parallelDeliveries?: readonly { recipientId: string; information: NightInformation }[];
  cardFamily?: 'target' | 'value' | 'review' | 'editor' | 'result';
  preparation?: true; decisionKind?: 'choose' | 'storyteller'; decisionType?: string;
  cardReference?: unknown;
  cardActualResult?: unknown;
  relatedEvents?: readonly unknown[];
  cardId?: string; eventId?: string; groupId?: string; actionId?: string; parentActionId?: string; stepIndex?: number; revision?: number;
  phaseKey?: `N${number}` | `D${number}`;
  cardStage?: 'waitingPlayer' | 'editing' | 'submitting' | 'accepted' | 'awaitingRuling' | 'settled' | 'completed' | 'delivered' | 'skipped' | 'failed';
  /** 说书人回看。正常结算与改变本次效果的因素分开呈现。 */
  outcomes?: string[];
  effects?: string[]; information?: NightInformation; grantedByOther?: boolean;
  content?: CardContentDto;
}
export interface VoteResult { actorId?: string; targetId: string; votes?: number; result?: 'passed' | 'rejected'; tallyConcealed?: true; ballots?: Record<string, boolean> }
export interface SelfRole { roleId: string; abilityRoleId?: string; abilityRoleIds?: string[]; faction: Faction; remaining?: number; evilInfo?: string[] }
export interface RoomMember { id: string; name: string; guest?: true; avatar?: string; avatarFrameId?: string; bubbleThemeId?: string; aiControlled?: boolean; personaId?: string; seat: number | null; host: boolean; storyteller: boolean; self: boolean }
export interface GameSnapshot {
  confirmRoutineActions?: boolean;
  phaseCompletions?: PhaseCompletionDto[];
  unifiedActions?: true;
  declarationPresentation?: GameDto['declarationPresentation'];
  declarationReviewDetails?: GameDto['declarationReviewDetails'];
  draftNotices?: { actionId: string; version: number; message: string }[];
  evilChat?: GameDto['evilChat'];
  manualProgression?: true;
  deliveryDelay: { minSeconds: number; maxSeconds: number };
  aiSpeech: AiSpeechConfigDto;
  storytellerKind?: 'human' | 'ai';
  roomTitle?: string;
  isRoomHost?: boolean;
  canStartGame?: boolean;
  gameId?: string;
  completedDeclarationIntents?: readonly string[];
  pendingDeclaration?: GameDto['pendingDeclaration']; declarationResult?: GameDto['declarationResult'];
  pendingDeclarationReview?: GameDto['pendingDeclarationReview'];
  declarationReviewResult?: GameDto['declarationReviewResult'];
  usedDeclarationsToday?: readonly string[];
  dayAbilities?: NonNullable<GameDto['self']>['dayAbilities'];
  dayPolicy?: NonNullable<GameDto['self']>['dayPolicy'];
  nominationCandidates?: string[];
  tallyConcealed?: true;
  executedToday?: boolean; dayPreview?: string[]; voteThreshold?: number;
  dawn?: { day: number; deathIds: string[] };
  grimoire?: GameDto['grimoire'];
  grimoireCompleted?: true;
  canRandomize?: boolean;
  distribution?: ConfigurationDto['distribution'];
  setupIssues?: ConfigurationDto['setupIssues'];
  presetCandidates?: { seat: number; roles: string[] }[];
  outsiderAdjustments?: { seat: number; options: readonly number[]; value?: number }[];
  lifecycle?: GameDto['lifecycle'];
  resolving?: boolean;
  rolesDealt?: boolean;
  network: { connection: 'connecting' | 'connected' | 'disconnected'; busy: boolean; error?: string; commandFailure?: number; enabledRoleIds: string[] };
  interactionRules?: GameDto['interactionRules'];
  script: ScriptDto | null; roles: RoleDto[]; setupChoices: { kind?: 'seat'; seat: number; id: string; prompt: string; candidates: string[]; value?: string }[]; storytellerControl?: GameDto['storytellerControl'];
  nightInformation?: NightInformation[];
  actionHistory?: NightAction[];
  viewer: RoomEntry['viewer']; phase: Phase; dayStage: DayStage; round: number; scriptId: string; seats: Seat[]; selfSeatId?: string;
  roomMembers: RoomMember[];
  hasKey?: boolean;
  personas: { id: string; nickname: string }[];
  memberLimit?: number;
  times: Record<'night' | 'chat' | 'nomination' | 'debate' | 'vote', number>; deadline?: number; paused: boolean; startedAt: number;
  checklist: { text: string; done: boolean }[];
  myRole?: SelfRole; myAction?: NightAction; journal: JournalEntry[];
  journalStatus?: { loading: boolean; error?: string; hasEarlier?: boolean; loadingEarlier?: boolean };
  nomination?: Nomination; voteResults: VoteResult[]; nominated: string[]; nominators: string[]; candidateId: string | null;
  butlerVote?: { master: string | null; unlocked: boolean };
  winner?: Faction; winnerReason?: string; winnerReasonKey?: string; playerVerdicts?: Record<string, 'win' | 'lose'>; eventNotice?: string;
}
export interface StorytellerPhraseTool {
  kind: 'mezepheles' | 'yaggababble';
  seatId: string;
  phraseKey: string;
  text: string;
  instanceId?: string;
  triggeredToday?: number;
  killsUsedToday?: number;
  triggered?: boolean;
}
export interface StorytellerSnapshot extends GameSnapshot { viewer: 'storyteller'; secretSeats: SecretSeat[]; queue: NightAction[]; storytellerPhraseTools?: StorytellerPhraseTool[]; immediateMadness?: GameDto['immediateMadness']; }
export type RoomSnapshot = GameSnapshot | StorytellerSnapshot;
export const isPreparing = (snapshot: RoomSnapshot) => snapshot.phase === 'setup' && !snapshot.rolesDealt;
export const isStoryteller = (snapshot: RoomSnapshot): snapshot is StorytellerSnapshot => snapshot.viewer === 'storyteller' && 'secretSeats' in snapshot;
export const guestViewer = (snapshot: RoomSnapshot) => snapshot.roomMembers.some(member => member.self && member.guest);
export const guestAiRestricted = (snapshot: RoomSnapshot) => snapshot.roomMembers.some(member => member.guest && (member.self || member.host));
export const canEditAiSpeech = (snapshot: RoomSnapshot) => snapshot.isRoomHost === true && isPreparing(snapshot) && !guestAiRestricted(snapshot);
export interface Command { aiSpeech?: AiSpeechConfigDto; minSeconds?: number; maxSeconds?: number; intentId?: string; type: 'loadHistory' | 'setRoutineConfirmation' | 'privateVisit' | 'judgeMadness' | 'recordPhraseTrigger' | 'useStorytellerAbility' | 'groupChoiceClock' | 'customClaim' | 'alsaahirClaim' | 'damselGuess' | 'jugglerClaim' | 'klutzClaim' | 'transferHost' | 'renameRoom' | 'setRoomKey' | 'chooseStoryteller' | 'transferStoryteller' | 'retryStoryteller' | 'reviewDeclaration' | 'slayerClaim' | 'moonchildClaim' | 'grimoireOpen' | 'grimoireClose' | 'grimoireFinish' | 'grimoireWait' | 'time' | 'deliveryDelay' | 'aiSpeech' | 'script' | 'preset' | 'roleChoice' | 'outsiderAdjustment' | 'randomize' | 'addSeat' | 'fillAiSeats' | 'addAiAtSeat' | 'setAiPersona' | 'clearAiSeats' | 'setSeatCount' | 'removeSeat' | 'distribute' | 'sit' | 'stand' | 'assignSeat' | 'removePlayer' | 'kick' | 'leave' | 'close' | 'selectInformation' | 'submitAction' | 'resolve' | 'tick' | 'nominate' | 'vote' | 'advanceVote' | 'dawn' | 'night' | 'execute' | 'nominations' | 'startVote' | 'endNominations' | 'lastCall' | 'extend' | 'forceFinish' | 'refresh' | 'answer' | 'abandon' | 'control' | 'publicClaim' | 'storytellerKill'; answer?: Extract<import('../../shared/network').Request, { type: 'decision.answer' }>['payload']['answer']; id?: string; actorId?: string; actionId?: string; voterId?: string; voteTargetId?: string; ids?: string[]; roleIds?: string[]; text?: string; text2?: string; yes?: boolean; useDeadVote?: boolean; value?: number; key?: string; now?: number; faction?: Faction; script?: ScriptDto; phraseKey?: string; channel?: 'public' | 'private'; abilityId?: string; instanceId?: string; teamGuesses?: { id: string; team: 'minion' | 'demon' }[] }
export interface GameAdapter { chat?: RoomChat; getSnapshot(): RoomSnapshot; dispatch(command: Command): void | Promise<void>; subscribe(listener: () => void): () => void; clear(): void; dispose?(): void; /** 本地派生数据（如好友备注）变化后重投影。 */ refresh?(): void }
export interface Command { removeKey?: true; statementTruth?: boolean; registration?: Extract<import('@ticktale/protocol').GameActionDto, {type:'reviewDeclaration'}>['registration'] }
export interface Command { speech?: Extract<import('@ticktale/protocol').GameActionDto, {type:'judgeMadness'}>['speech'] }
export const remoteWriteBlocked = (snapshot: RoomSnapshot) => (snapshot.network.connection !== 'connected' || snapshot.network.busy);

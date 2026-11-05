import type { RoomEntry } from '../../shared/types';
import type { AnswerChoice, InformationChoice, NightInformation } from './night/types';
import type { Mode } from './catalog';
import type { Distribution } from './rules';
export type Phase = 'setup' | 'night' | 'day' | 'finished';
export type DayStage = 'chat' | 'nominations' | 'debate' | 'vote' | 'execution' | 'complete';
export type Faction = 'good' | 'evil';
export interface Seat { id: string; number: number; playerId?: string; name?: string; avatar?: string; online: boolean; alive: boolean; deadVoteUsed: boolean; revealedRole?: string; revealedFaction?: Faction; perceivedReveal?: string }
export interface SecretSeat { id: string; trueRole?: string; perceivedRole?: string; trueFaction: Faction; drunk: boolean; poisoned: boolean; madness?: string; presetRole?: string; presetPerceivedRole?: string }
export interface GameLog { id: string; phase: string; text: string; type: string; time: number; public: boolean }
export interface Grimoire { actionId: string; expiresAt: number; seats: Seat[]; secretSeats: SecretSeat[] }
export interface ChatMessage { id: string; senderId: string; senderName: string; channel: string; text: string; time: number }
export interface NightAction { canAnswer?: boolean; recognition?: { recipientIds: string[]; playerIds: string[]; text: string }; setup?: 'redHerring'; answerChoice?: AnswerChoice; answerId?: string; informationNone?: boolean; informationChoice?: InformationChoice; id: string; actorId: string; roleId: string; mode: Mode; stage: 'offer' | 'choose' | 'decision' | 'information' | 'complete'; status: 'waiting' | 'active' | 'done' | 'skipped' | 'delegated'; targets: string[]; roleTargets: string[]; targetCount: number; roleCount: number; eligiblePlayers: string[]; eligibleRoles: string[]; remainingUses?: number; deadline?: number; result?: string; canAdjust?: boolean; trigger?: string; grimoire?: { seat: number; name: string; role: string; faction: Faction; states: string[] }[] }
export interface Nomination { actorId: string; targetId: string; order: string[]; cursor: number; votes: Record<string, boolean>; hands?: Record<string, { raised: boolean; useDeadVote: boolean }> }
export interface VoteResult { actorId?: string; targetId: string; votes: number; ballots?: Record<string, boolean> }
export interface SpecialDecision { id: string; kind: 'declaration' | 'visit' | 'special'; actorId: string; roleId: string; text: string; targetIds: string[]; matches?: boolean; reply?: string }
export interface SelfRole { roleId: string; abilityRoleId?: string; faction: Faction; remaining?: number; evilInfo?: string[] }
export interface RoomMember { id: string; name: string; seat: number | null; host: boolean; storyteller: boolean; self: boolean }
export interface GameSnapshot {
  remote?: { connection: 'connecting' | 'connected' | 'disconnected'; busy: boolean; error?: string; enabledRoleIds: string[] };
  grimoire?: Grimoire;
  spyLogRound?: number;
  nightInformation?: NightInformation[];
  viewer: RoomEntry['viewer']; phase: Phase; dayStage: DayStage; round: number; scriptId: string; seats: Seat[]; selfSeatId?: string;
  roomMembers?: RoomMember[];
  times: Record<'night' | 'chat' | 'nomination' | 'debate' | 'vote', number>; deadline?: number; paused: boolean; startedAt: number;
  checklist: { text: string; done: boolean }[]; distribution?: { current: Distribution; target: Distribution }; godfather: number;
  myRole?: SelfRole; myAction?: NightAction; ownLogs: GameLog[]; logs: GameLog[]; messages: ChatMessage[];
  nomination?: Nomination; voteResults: VoteResult[]; nominated: string[]; nominators: string[]; candidateId: string | null;
  winner?: Faction; winnerReason?: string; resultAt?: number; visitPending: boolean; usedDeclarations: string[]; eventNotice?: string;
}
export interface StorytellerSnapshot extends GameSnapshot { viewer: 'storyteller'; secretSeats: SecretSeat[]; drunkRoleChoices?: Record<string, string[]>; queue: NightAction[]; decisions: SpecialDecision[]; publishLogs: boolean }
export type RoomSnapshot = GameSnapshot | StorytellerSnapshot;
export const isStoryteller = (snapshot: RoomSnapshot): snapshot is StorytellerSnapshot => snapshot.viewer === 'storyteller' && 'secretSeats' in snapshot;
export interface Command { type: string; id?: string; actorId?: string; actionId?: string; voterId?: string; voteTargetId?: string; ids?: string[]; roleIds?: string[]; text?: string; text2?: string; yes?: boolean; useDeadVote?: boolean; value?: number; key?: string; now?: number; faction?: Faction }
export interface GameAdapter { getSnapshot(): RoomSnapshot; dispatch(command: Command): void | Promise<void>; subscribe(listener: () => void): () => void; clear(): void; dispose?(): void }
export const remoteWriteBlocked = (snapshot: RoomSnapshot) => !!snapshot.remote && (snapshot.remote.connection !== 'connected' || snapshot.remote.busy);

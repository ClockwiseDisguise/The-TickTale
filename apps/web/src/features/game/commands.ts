import type { AiSpeechConfigDto, GameActionDto, ScriptDto } from '@ticktale/protocol';
import type { TableAction } from '@ticktale/core';
import type { Request } from '../../shared/network';
import type { privateVisitInputs } from './day/dayCommand';

export type Faction = 'good' | 'evil';
export type DecisionAnswer = Extract<Request, { type: 'decision.answer' }>['payload']['answer'];
export type DeclarationRegistration = NonNullable<Extract<GameActionDto, { type: 'reviewDeclaration' }>['registration']>;
export type TeamGuess = { id: string; team: 'minion' | 'demon' };
export type PrivateVisitKey = keyof typeof privateVisitInputs;

export interface CommandMap {
  tick: { type: 'tick'; now?: number };
  refresh: { type: 'refresh' };
  loadHistory: { type: 'loadHistory'; key?: string };

  transferHost: { type: 'transferHost'; id: string };
  renameRoom: { type: 'renameRoom'; text: string };
  setRoomKey: { type: 'setRoomKey'; removeKey?: true; text?: string };
  chooseStoryteller: { type: 'chooseStoryteller'; key: 'human' | 'ai' };
  transferStoryteller: { type: 'transferStoryteller'; id: string };
  retryStoryteller: { type: 'retryStoryteller' };
  tableAction: { type: 'tableAction'; action: TableAction };
  deliveryDelay: { type: 'deliveryDelay'; minSeconds: number; maxSeconds: number };
  aiSpeech: { type: 'aiSpeech'; aiSpeech: AiSpeechConfigDto };
  sit: { type: 'sit'; id: string };
  stand: { type: 'stand' };
  assignSeat: { type: 'assignSeat'; id: string; value: number };
  removePlayer: { type: 'removePlayer'; id: string };
  kick: { type: 'kick'; id: string };
  leave: { type: 'leave' };
  close: { type: 'close' };
  abortRoom: { type: 'abortRoom'; gameId: string };
  addSeat: { type: 'addSeat' };
  setSeatCount: { type: 'setSeatCount'; value: number };
  removeSeat: { type: 'removeSeat'; id: string };
  fillAiSeats: { type: 'fillAiSeats' };
  clearAiSeats: { type: 'clearAiSeats' };
  addAiAtSeat: { type: 'addAiAtSeat'; id: string };
  setAiPersona: { type: 'setAiPersona'; id: string; text: string };

  time: { type: 'time'; key: string; value: number };
  script: { type: 'script'; script?: ScriptDto };
  preset: { type: 'preset'; id: string; text: string };
  roleChoice: { type: 'roleChoice'; id: string; key: string; text: string };
  outsiderAdjustment: { type: 'outsiderAdjustment'; id: string; value: number };
  reserveMarionette: { type: 'reserveMarionette'; enabled: boolean };
  randomize: { type: 'randomize' };
  distribute: { type: 'distribute' };

  answer: { type: 'answer'; actionId?: string; answer: DecisionAnswer };
  abandon: { type: 'abandon'; actionId?: string };
  selectInformation: { type: 'selectInformation'; actionId?: string; key: 'none' | 'role' | 'players' | 'player1' | 'player2'; id?: string; ids?: string[]; yes?: boolean };
  submitAction: { type: 'submitAction'; actionId?: string; ids?: string[]; roleIds?: string[] };
  resolve: { type: 'resolve'; actionId?: string };

  control: { type: 'control'; yes: boolean };
  setRoutineConfirmation: { type: 'setRoutineConfirmation'; yes: boolean };
  grimoireOpen: { type: 'grimoireOpen'; id?: string };
  grimoireClose: { type: 'grimoireClose'; id?: string };
  grimoireFinish: { type: 'grimoireFinish'; id?: string };
  grimoireWait: { type: 'grimoireWait'; id?: string };
  groupChoiceClock: { type: 'groupChoiceClock'; id: string; value?: number; yes?: boolean };

  publicClaim: { type: 'publicClaim'; text: string; intentId?: string };
  privateVisit: { type: 'privateVisit'; key: PrivateVisitKey; text?: string; id?: string; intentId: string };
  customClaim: { type: 'customClaim'; key: string; text?: string; intentId?: string };
  alsaahirClaim: { type: 'alsaahirClaim'; teamGuesses: TeamGuess[]; intentId?: string };
  damselGuess: { type: 'damselGuess'; id: string; intentId?: string };
  jugglerClaim: { type: 'jugglerClaim'; ids: string[]; roleIds: string[]; intentId?: string };
  klutzClaim: { type: 'klutzClaim'; id: string; intentId: string };
  slayerClaim: { type: 'slayerClaim'; id: string; intentId: string };
  moonchildClaim: { type: 'moonchildClaim'; id: string; intentId: string };

  judgeMadness: { type: 'judgeMadness'; id: string; text?: string; speech?: Extract<GameActionDto, { type: 'judgeMadness' }>['speech']; intentId: string };
  recordPhraseTrigger: { type: 'recordPhraseTrigger'; id: string; phraseKey: string; channel: 'public' | 'private'; value?: number; intentId?: string };
  useStorytellerAbility: { type: 'useStorytellerAbility'; id: string; abilityId: string; ids?: string[]; instanceId?: string; intentId?: string };
  reviewDeclaration: { type: 'reviewDeclaration'; id: string; actorId: string; value: number; yes: boolean; statementTruth?: boolean; registration?: DeclarationRegistration };
  storytellerKill: { type: 'storytellerKill'; id: string };

  nominate: { type: 'nominate'; id: string; actorId?: string };
  vote: { type: 'vote'; actionId?: string; voterId?: string; voteTargetId?: string; yes?: boolean; useDeadVote?: boolean; value?: number };
  advanceVote: { type: 'advanceVote'; actionId?: string };
  dawn: { type: 'dawn' };
  night: { type: 'night' };
  execute: { type: 'execute'; yes?: boolean };
  nominations: { type: 'nominations' };
  startVote: { type: 'startVote' };
  endNominations: { type: 'endNominations' };
  lastCall: { type: 'lastCall' };
  extend: { type: 'extend' };
  forceFinish: { type: 'forceFinish'; faction?: Faction; text?: string };
}

export type Command = CommandMap[keyof CommandMap];
export type CommandType = Command['type'];
export type DayClaimCommand = Extract<Command, {
  type: 'publicClaim' | 'privateVisit' | 'customClaim' | 'alsaahirClaim' | 'damselGuess' | 'jugglerClaim' | 'klutzClaim' | 'slayerClaim' | 'moonchildClaim';
}>;

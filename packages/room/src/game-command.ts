import type {
  Alignment, DayPrivateVisitRequest, DeclarationRegistrationAnswer, Command, CommandActor, CommandResult, PlayerActor, PublicClaim, StorytellerActor,
} from '@ticktale/core';
import { RoomError } from './errors.js';

/**
 * 房间层收到的对局写命令：**不含操作者**。
 *
 * 操作者由房间层按已认证账号与房间职务构造（说书人 / 入座玩家），
 * 与 core `Command` 的分工一致。载荷只保留客户端真正应提供的内容。
 */
export type RoomPublicClaim = PublicClaim | { readonly type:'roleGuess';readonly guesses:readonly {readonly target:number;readonly role:string}[] }
  | { readonly type:'teamGuess';readonly guesses:readonly {readonly target:number;readonly team:'minion'|'demon'}[] };
export type RoomGameCommand =
  | { readonly type: 'groupChoiceClock'; readonly groupId: string; readonly deadlineAt?: number; readonly freeze?: boolean }
  | Omit<Extract<Command, { type: 'recordPhraseTrigger' }>, 'actor'>
  | Omit<Extract<Command, { type: 'useStorytellerAbility' }>, 'actor'>
  | { readonly type: 'privateVisit'; readonly request: DayPrivateVisitRequest; readonly intentId: string }
  | { readonly type: 'judgeMadness'; readonly target: number; readonly evidence: string; readonly intentId: string }
  | { readonly type: 'execute' }
  | { readonly type: 'nominations' | 'startVote' | 'lastCall' | 'extend' }
  | { readonly type: 'enterDay' }
  | { readonly type: 'endDay' }
  | { readonly type: 'enterNight' }
  | { readonly type: 'nominate'; readonly nominee: number }
  | { readonly type: 'endNominations' }
  | { readonly type: 'publicClaim'; readonly claim: RoomPublicClaim; readonly intentId?: string }
  | { readonly type: 'reviewDeclaration'; readonly id: string; readonly actor: number; readonly day: number; readonly allow: boolean; readonly statementTruth?: boolean; readonly registration?: DeclarationRegistrationAnswer }
  | { readonly type: 'storytellerKill'; readonly target: number }
  | { readonly type: 'forceEnd'; readonly winner: Alignment; readonly reason: string };

const STORYTELLER_COMMANDS: ReadonlySet<string> = new Set([
  'groupChoiceClock',
  'recordPhraseTrigger', 'useStorytellerAbility',
  'judgeMadness',
  'execute', 'nominations', 'startVote', 'lastCall', 'extend', 'enterDay', 'endDay', 'enterNight', 'endNominations', 'storytellerKill', 'forceEnd', 'reviewDeclaration',
]);

export function isStorytellerCommand(type: string): boolean {
  return STORYTELLER_COMMANDS.has(type);
}

function storytellerActor(actor: CommandActor): StorytellerActor {
  if (actor.kind !== 'storyteller') {
    throw new RoomError('invalid-game-command', 'this command requires a storyteller actor');
  }
  return actor;
}

function playerActor(actor: CommandActor): PlayerActor {
  if (actor.kind !== 'player') {
    throw new RoomError('invalid-game-command', 'this command requires a seated player actor');
  }
  return actor;
}

/** 把已认证操作者绑定进 core 命令；未知类型按不可信输入直接拒绝。 */
export function toEngineCommand(action: RoomGameCommand, actor: CommandActor): Command {
  switch (action.type) {
    case 'recordPhraseTrigger':
      return { ...action, actor: storytellerActor(actor) };
    case 'useStorytellerAbility':
      return { ...action, actor: storytellerActor(actor) };
    case 'privateVisit':
      return { ...action, actor: playerActor(actor) };
    case 'judgeMadness':
      return { ...action, actor: storytellerActor(actor) };
    case 'execute':
      return { type: 'execute', actor: storytellerActor(actor) };
    case 'enterDay':
      return { type: 'enterDay', actor: storytellerActor(actor) };
    case 'endDay':
      return { type: 'endDay', actor: storytellerActor(actor) };
    case 'enterNight':
      return { type: 'enterNight', actor: storytellerActor(actor) };
    case 'endNominations':
      return { type: 'endNominations', actor: storytellerActor(actor) };
    case 'storytellerKill':
      return { type: 'storytellerKill', actor: storytellerActor(actor), target: action.target };
    case 'forceEnd':
      return {
        type: 'forceEnd',
        actor: storytellerActor(actor),
        winner: action.winner,
        reason: action.reason,
      };
    case 'nominate':
      return {
        type: 'nominate',
        actor: playerActor(actor),
        nominee: action.nominee,
      };
    case 'publicClaim':
      return {
        type: 'publicClaim',
        actor: playerActor(actor),
        ...(action.intentId ? {intentId: action.intentId} : {}),
        claim: action.claim.type==='roleGuess' ? {...action.claim,guesses:action.claim.guesses.map(guess=>({...guess,target:typeof guess.target==='number'?{seat:guess.target,alive:true}:guess.target}))}
          : action.claim.type==='teamGuess' ? {...action.claim,guesses:action.claim.guesses.map(guess=>({...guess,target:typeof guess.target==='number'?{seat:guess.target,alive:true}:guess.target}))} : action.claim,
      };
    default: {
      const type = (action as { type?: unknown }).type;
      throw new RoomError('invalid-game-command', `unknown game command: ${String(type)}`);
    }
  }
}

/** A staged control signal is distinct from completed engine work. */
export type RoomCommandResult = CommandResult | { readonly type: 'nominations' | 'lastCall' | 'extend' | 'endNominations' | 'nominate' | 'reviewDeclaration'; readonly accepted: true }
  | { readonly type: 'groupChoiceClock'; readonly accepted: true }
  | { readonly type: 'publicClaim'; readonly accepted: true; readonly allowed: false };

import { allowsTableNomination, isTraveler } from '../table/participants.js';
import type { Alignment } from '../domain/alignment.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { PublicClaim } from '../plugin/hooks.js';
import type { DayPrivateVisitRequest } from '../day/ability-types.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { STORYTELLER_SEAT } from '../plugin/granted-ability.js';
import { invitedGuess, isPubliclyAlive, resolveDayPrivateVisit } from '../day/abilities.js';

/**
 * 命令面（Architecture.md §9「引擎命令面与阶段推进」）。
 *
 * 写操作只有这九条：`enterDay` / `endDay` / `enterNight` / `execute` / `nominate` /
 * `endNominations` / `publicClaim` / `storytellerKill` / `forceEnd`。
 * 纯查询与聊天不进命令面；投票也不是独立命令 —— 它由 `nominate` 当场
 * 开立整圈投票决策点完成。开局入口 `start()` 是引擎门面方法，不是命令。
 *
 * 操作者只区分说书人与玩家：房间层必须先完成认证、把账号映射到座位，
 * 再构造这里的 `actor`；core 不信任客户端自报的身份。
 */

/** 说书人已认证身份。人类 / AI / 脚本适配器的差异不进 core。 */
export interface StorytellerActor {
  readonly kind: 'storyteller';
}

/** 玩家已认证身份。座位号即局内身份（ProjectStructure.md §15 约束 9）。 */
export interface PlayerActor {
  readonly kind: 'player';
  readonly seat: number;
}

export type CommandActor = StorytellerActor | PlayerActor;
export type PrivateVisitRequest = DayPrivateVisitRequest;

/**
 * 夜晚结束、进入白天。
 *
 * 说书人是唯一能决定昼夜时机的操作者；夜晚结算、`dawn` 检查点与
 * `onDawn` 分发由 game-loop 在阶段机迁移前后完成（Architecture.md §9-2）。
 */
export interface EnterDayCommand {
  readonly type: 'enterDay';
  readonly actor: StorytellerActor;
}

/**
 * 说书人结束白天。
 *
 * 结算当天挂着的待处决项、跑 `execution` 与 `dusk` 检查点、分发 `onDusk`，
 * 然后把白天标记为已收尾并停在白天 —— 说书人可在此准备入夜，玩家不能
 * 再提名或公开声明。随后由 `enterNight` 迁移到夜晚并跑夜
 * （Architecture.md §9-2）。
 */
export interface EndDayCommand {
  readonly type: 'endDay';
  readonly actor: StorytellerActor;
}

/** 白天收尾之后进入下一夜。夜晚结算由 game-loop 在迁移后跑。 */
export interface EnterNightCommand {
  readonly type: 'enterNight';
  readonly actor: StorytellerActor;
}

/** 说书人独立结算待处决项并立即检查胜负，不推进昼夜。 */
export interface ExecuteCommand {
  readonly type: 'execute';
  readonly actor: StorytellerActor;
}

/**
 * 玩家发起提名。操作者就是提名者，载荷只有被提名座位。
 *
 * 被提名者可以是任何人 —— 包括提名者自己与死者。每人每天只能发起一次、
 * 只能被提名一次等规则由 `day/nomination.ts` 在开票前校验。
 */
export interface NominateCommand {
  readonly type: 'nominate';
  readonly acceptOnly?: boolean;
  readonly actor: PlayerActor;
  readonly nominee: number;
}

/**
 * 说书人结束提名阶段。
 *
 * 这条命令是推进白天流程的信号，不落"提名已结束"状态：次数上限未到之前，
 * `nominate` 仍然合法。提名总次数上限、无人可提名等时机判断归说书人与 UI；
 * core 只认这条命令。当天挂着的待处决项是否随之结算由 game-loop 决定
 * （Architecture.md §9-2）。
 */
export interface EndNominationsCommand {
  readonly type: 'endNominations';
  readonly actor: StorytellerActor;
}

/**
 * 白天公开声明。操作者就是声明者，载荷是声明内容。
 *
 * core 不核对声明与真实角色是否一致 —— 真假声明在公开记录上不可区分，
 * 只有真实角色的插件在 `onPublicClaim` 里认得出来。结构（座位存在、
 * 声明者存活、`roleGuess` 目标存在）由 `day/public-claim.ts` 校验。
 */
export interface PublicClaimCommand {
  readonly type: 'publicClaim';
  readonly actor: PlayerActor;
  readonly claim: PublicClaim;
  readonly intentId?: string;
}

/**
 * 说书人直接下刀。
 *
 * 走死亡结算管道，`sourceSeat` 为 null、来源与标签由引擎标注（说书人的
 * 大手按 `pierce` 处理）；目标可以是死者 —— 对已经死亡的人重复下刀是
 * 正常路径，管道会自行忽略。命令完成后按 `death` 检查点判胜负。
 */
export interface StorytellerKillCommand {
  readonly type: 'storytellerKill';
  readonly actor: StorytellerActor;
  readonly target: number;
}

/**
 * 说书人强制结束游戏。
 *
 * 这不是胜负判定检查点：不跑插件链，载荷里的 `{ winner, reason }` 就是
 * 最终结论；引擎写入 `status = 'ended'` / `verdict` 后走同一条终局流程
 * （封卷、封网关、拒绝后续写命令，Architecture.md §9-4）。
 */
export interface ForceEndCommand {
  readonly type: 'forceEnd';
  readonly actor: StorytellerActor;
  readonly winner: Alignment;
  readonly reason: string;
}

/** Public statements must match the room log. A human can also attest to a live utterance. */
export type MadnessSpeech =
  | { readonly kind: 'public'; readonly seq: number }
  | { readonly kind: 'witness'; readonly phase: 'day' | 'night'; readonly round: number; readonly at: number };

/** 首批命令面的完整联合；`type` 是判别符。 */
export type Command =
  | { readonly type: 'recordPhraseTrigger'; readonly actor: StorytellerActor; readonly seat: number; readonly phraseKey: string; readonly channel: 'public' | 'private'; readonly count?: number; readonly intentId: string }
  | { readonly type: 'useStorytellerAbility'; readonly actor: StorytellerActor; readonly seat: number; readonly abilityId: string; readonly targets: readonly number[]; readonly instanceId?: string; readonly intentId: string }
  | { readonly type: 'privateVisit'; readonly actor: PlayerActor; readonly request: PrivateVisitRequest; readonly intentId: string }
  | { readonly type: 'judgeMadness'; readonly actor: StorytellerActor; readonly target: number; readonly evidence: string; readonly intentId: string; readonly speech?: MadnessSpeech }
  | { readonly type: 'startVote'; readonly actor: StorytellerActor; readonly token: string }
  | EnterDayCommand
  | EndDayCommand
  | EnterNightCommand
  | ExecuteCommand
  | NominateCommand
  | EndNominationsCommand
  | PublicClaimCommand
  | StorytellerKillCommand
  | ForceEndCommand;

export type CommandType = Command['type'];

/** 命令在引擎层就被拒绝：未知类型、终局后写命令、操作者无权、阶段不对、载荷指向的座位不存在。 */
export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandError';
  }
}

interface CommandRule {
  readonly actor: 'storyteller' | 'player';
  readonly dayOnly: boolean;
}

/**
 * 每条命令的操作者与阶段约束。
 *
 * `Record<CommandType, ...>` 让联合新增命令时这张表必须补齐，不至于漏登记
 * 后静默落到"玩家命令"分支；运行时的 `commandRule` 还用它拦下反序列化来的
 * 未知 `type` —— 命令按不可信输入对待，不只依赖类型。
 */
const COMMAND_RULES: Readonly<Record<CommandType, CommandRule>> = {
  recordPhraseTrigger: { actor: 'storyteller', dayOnly: false },
  useStorytellerAbility: { actor: 'storyteller', dayOnly: false },
  enterDay: { actor: 'storyteller', dayOnly: false },
  endDay: { actor: 'storyteller', dayOnly: true },
  enterNight: { actor: 'storyteller', dayOnly: false },
  execute: { actor: 'storyteller', dayOnly: true },
  nominate: { actor: 'player', dayOnly: true },
  startVote: { actor: 'storyteller', dayOnly: true },
  endNominations: { actor: 'storyteller', dayOnly: true },
  publicClaim: { actor: 'player', dayOnly: true },
  privateVisit: { actor: 'player', dayOnly: true },
  judgeMadness: { actor: 'storyteller', dayOnly: false },
  storytellerKill: { actor: 'storyteller', dayOnly: false },
  forceEnd: { actor: 'storyteller', dayOnly: false },
};

function commandRule(type: CommandType): CommandRule | undefined {
  return Object.hasOwn(COMMAND_RULES, type) ? COMMAND_RULES[type] : undefined;
}

/**
 * 命令进入引擎前的统一校验（`game-engine.dispatch()` 的第一道门）。
 *
 * 这里只查命令层自己知道的事：`type` 是否在联合内（反序列化来的未知命令
 * 直接拒绝）、对局是否还在进行、操作者有没有资格发这条命令、白天专属命令
 * 是否落在白天且白天尚未收尾，以及 `nominate` 的被提名座位与
 * `storytellerKill` 的目标座位是否存在。提名额度、投票门槛、处决是否致死、
 * 声明结构等规则由 `day/` 各模块继续校验 —— 命令层不替它们裁断。
 *
 * `enterDay` / `enterNight` 的方向与不变量交给 `engine/phase-machine.ts`，
 * 也不在这里重复。
 */
export function assertCommand(state: GameState, command: Command, registry?: CharacterRegistry): void {
  const rule = commandRule(command.type);
  if (!rule) {
    throw new CommandError(`unknown command type: ${String(command.type)}`);
  }

  assertRunning(state, command.type);

  if (rule.actor === 'storyteller') {
    assertStoryteller(command.actor, command.type);
  } else {
    assertPlayer(command.actor, state, command.type);
  }

  if (rule.dayOnly) {
    if (state.phase !== 'day') {
      throw new CommandError(
        `${command.type} can only be dispatched during daytime, got ${state.phase} ${state.dayNumber}`,
      );
    }
    if (state.dayState.dayEnded) {
      throw new CommandError(
        `${command.type} cannot be dispatched after the day has ended`,
      );
    }
  }

  switch (command.type) {
    case 'privateVisit':
      if (!command.request || typeof command.request.type !== 'string' || !command.request.type.trim()) throw new CommandError('invalid private visit request');
      if (command.request.question !== undefined && typeof command.request.question !== 'string') throw new CommandError('invalid private visit question');
      {
        const definition = registry ? resolveDayPrivateVisit(registry, command.request) : undefined;
        if (registry && !definition) throw new CommandError('unknown private visit request');
        if (!isPubliclyAlive(state, command.actor.seat) && !definition?.allowDead) throw new CommandError('only living players can visit privately');
        definition?.validate?.(command.request);
        if (registry && definition?.invitedBy) {
          assertSeat(state, Number(command.request.question), 'guess');
          if (!invitedGuess(registry, definition, { seat: command.actor.seat, entries: state.journal.entries })) throw new CommandError('private visit is unavailable');
        }
      }
      if (typeof command.intentId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(command.intentId)) throw new CommandError('a stable intentId is required');
      return;
    case 'recordPhraseTrigger':
      assertSeat(state, command.seat, 'speaker');
      if (!command.phraseKey || command.phraseKey.length > 1000 || !['public', 'private'].includes(command.channel)
        || !Number.isSafeInteger(command.count ?? 1) || (command.count ?? 1) < 1 || (command.count ?? 1) > 1000
        || !/^[A-Za-z0-9_-]{1,100}$/.test(command.intentId)) throw new CommandError('invalid phrase evidence');
      return;
    case 'useStorytellerAbility':
      assertSeat(state, command.seat, 'owner');
      if (!command.abilityId || command.abilityId.length > 1000 || !Array.isArray(command.targets) || command.targets.length > 20
        || new Set(command.targets).size !== command.targets.length || !/^[A-Za-z0-9_-]{1,100}$/.test(command.intentId)) throw new CommandError('invalid storyteller ability request');
      for (const seat of command.targets) assertSeat(state, seat, 'target');
      return;
    case 'judgeMadness':
      assertSeat(state, command.target, 'target');
      if (typeof command.evidence !== 'string' || command.evidence.length > 4096 || typeof command.intentId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(command.intentId)) throw new CommandError('invalid madness judgment');
      if (command.speech !== undefined) {
        const speech = command.speech;
        if (!speech || !command.evidence.trim() || (speech.kind === 'public'
          ? !Number.isSafeInteger(speech.seq) || speech.seq <= 0
          : speech.kind !== 'witness' || !['day', 'night'].includes(speech.phase) || !Number.isSafeInteger(speech.round)
            || speech.round < 1 || !Number.isSafeInteger(speech.at) || speech.at < 0)) throw new CommandError('invalid immediate speech evidence');
      }
      return;
    case 'nominate':
      // 说书人不是玩家。是否开放此目标由本局的公开剧本策略校验。
      if (command.nominee !== STORYTELLER_SEAT) assertSeat(state, command.nominee, 'nominee');
      if (isTraveler(findPlayer(state, command.nominee)?.role ?? '')) throw new CommandError('旅行者请使用流放表决');
      return;
    case 'storytellerKill':
      assertSeat(state, command.target, 'target');
      return;
    case 'forceEnd':
      assertForceEndPayload(command);
      return;
    case 'enterDay':
    case 'endDay':
    case 'enterNight':
    case 'execute':
    case 'endNominations':
      return;
    case 'publicClaim':
      if (command.intentId !== undefined && (typeof command.intentId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(command.intentId))) throw new CommandError('a stable declaration intentId is required');
      if ('target' in command.claim) {
        assertSeat(state, command.claim.target, 'target');
      }
      if ('intentId' in command.claim && (typeof command.claim.intentId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(command.claim.intentId))) throw new CommandError('a stable declaration intentId is required');
      return;
    case 'startVote':
      return;
    default: {
      const unhandled: never = command;
      throw new CommandError(`unhandled command type: ${String(unhandled)}`);
    }
  }
}

function assertRunning(state: GameState, type: CommandType): void {
  if (state.status !== 'running') {
    throw new CommandError(`cannot dispatch ${type} after the game has ended`);
  }
}

function assertStoryteller(actor: CommandActor, type: CommandType): void {
  if (actor.kind !== 'storyteller') {
    throw new CommandError(`${type} can only be dispatched by the storyteller`);
  }
}

function assertPlayer(actor: CommandActor, state: GameState, type: CommandType): void {
  if (actor.kind !== 'player') {
    throw new CommandError(`${type} can only be dispatched by a player`);
  }
  if (actor.seat === STORYTELLER_SEAT && type === 'nominate' && allowsTableNomination(state)) return;
  assertSeat(state, actor.seat, 'actor');
}

function assertSeat(state: GameState, seat: number, role: string): void {
  if (!findPlayer(state, seat)) {
    throw new CommandError(`no player occupies seat ${seat} (${role})`);
  }
}

/** forceEnd 允许的终局阵营；按 Alignment 穷举，新增阵营时编译期就会要求表态。 */
const FORCE_END_WINNERS: Readonly<Record<Alignment, boolean>> = {
  good: true,
  evil: true,
};

function assertForceEndPayload(command: ForceEndCommand): void {
  if (!FORCE_END_WINNERS[command.winner]) {
    throw new CommandError(`forceEnd winner must be good or evil`);
  }
  if (typeof command.reason !== 'string' || command.reason.trim() === '') {
    throw new CommandError('forceEnd requires a non-empty reason');
  }
}

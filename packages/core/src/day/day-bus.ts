import { abilityPresent, activeAbilityBindings, grantedAbilityPresent, hasRetainedAbility, hasRetainedAbilityLink, isAbilitySilenced } from '../plugin/ability-presence.js';
import { abilityIdentityFor } from '../status/effect-runtime.js';
import type { GrantedAbility } from '../plugin/granted-ability.js';
import type { DayDelivery, GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { recordGameEvent } from '../journal/index.js';
import type { JournalInput } from '../journal/index.js';
import type {
  DawnEvent,
  CharacterHooks,
  DuskEvent,
  ExecutionEvent,
  NominationEvent,
  PublicClaimEvent,
  VoteDraft,
  VoteResultEvent,
  PostVoteEvent,
} from '../plugin/hooks.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { syncTableAbilities } from '../plugin/table-abilities.js';

/**
 * 白天事件总线上跑的事件（Architecture.md §5）。
 *
 * 提名、处决、公开声明与计票结果都是白天里发生的事实，由投票 /
 * 处决 / 公开声明模块在事实落定后 emit；`dawn` / `dusk` 是昼夜切换 ——
 * 宿主在夜晚结算完、进入白天时 emit `dawn`，在处决结算完、入夜前 emit
 * `dusk`，与白天事件走同一条分发机制。载荷沿用插件钩子（hooks.ts）里的
 * 事件形状 —— 钩子是"插件能响应什么"的唯一清单，这里不另造一套；
 * `DawnEvent` / `DuskEvent` 现在是空壳，真有角色要用再加字段。
 */
export type DayEvent =
  | ({ readonly type: 'nomination'; readonly publicAttemptOnly?: true } & NominationEvent)
  | ({ readonly type: 'execution' } & ExecutionEvent)
  | ({ readonly type: 'executionCommitted' } & ExecutionEvent)
  | ({ readonly type: 'beforeExecutionDeath' } & ExecutionEvent)
  | ({ readonly type: 'publicClaim' } & PublicClaimEvent)
  | ({ readonly type: 'voteResult' } & VoteResultEvent)
  | ({ readonly type: 'postVote' } & PostVoteEvent)
  | ({ readonly type: 'dawn' } & DawnEvent)
  | ({ readonly type: 'dusk' } & DuskEvent);

export interface DayBusDeps {
  readonly registry: CharacterRegistry;
  /**
   * 为一名玩家建出完整的 `PluginContext` —— 引擎接缝，与夜晚的
   * `NightContextBuilder`、死亡结算的 `DeathResolverDeps.buildContext` 同型。
   * 上下文按拥有者当下的角色分（插件状态按座位一份、换角沿用，Architecture.md
   * §11-2）。总线交付真实上下文；醉毒、模拟能力与清理由可信插件处理。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
  readonly buildGrantedContext?: (grant: GrantedAbility) => PluginContext | Promise<PluginContext>;
}

/**
 * 提名与计票后的能力窗口都可请求立即处决；宿主处理标准处决与胜负检查。
 * 提名前的打断跳过投票，计票后的请求保留已提交的提名结果。
 */
export interface DayEmitResult {
  readonly verdict?: import('../plugin/hooks.js').GameVerdict;
  readonly immediateExecution: PlayerRef | null;
  readonly storytellerVoteBy?: number;
  readonly preventDeath?: true;
}

const CONTINUE: DayEmitResult = { immediateExecution: null };
const listeners = {
  nomination: 'onNomination', voteResult: 'onVoteResult', postVote: 'onPostVote',
  execution: 'onExecution', executionCommitted: 'onExecutionCommitted', publicClaim: 'onPublicClaim',
  beforeExecutionDeath: 'onBeforeExecutionDeath',
  dawn: 'onDawn', dusk: 'onDusk',
} as const;

export interface DayBus {
  replaceExecution?(player: PlayerRef): Promise<PlayerRef>;
  /**
   * 分发一个白天事件。
   *
   * 受众是分发开始那一刻还活着的玩家，按座位序逐个询问：角色查得到、且
   * 声明了与事件匹配的钩子，才为它建上下文并调用。受众取快照、记录活读
   * —— 被前面的钩子带走的成员照常收到事件（他响应的事发生时他还在场，
   * 与死亡管道阶段 4 同一条受众规则），上下文照实读出 `alive: false`。
   * `dawn` / `dusk` / `publicClaim` 还额外覆盖声明了 `actsWhileDead` 的
   * 死者（月之子）—— 死者的公开声明要送回它自己；其余事件只对分发
   * 开始那一刻活着的角色分发。
   *
   * 公开事件（`dawn` / `dusk` 除外）在分发前先落一条公开日志条目（见
   * `journalInputFor`）；
   * `dawn` / `dusk` 不落。钩子按座位序串行 `await`，抛错原样上抛、后面的
   * 成员不再被询问 —— 与夜晚管线同一约定，房间层当命令错误报出去。
   *
   * `onNomination` 返回 `immediateExecution` 时，提名现场被
   * 能力打断，总线立即停止分发（后续成员不再收到这次提名），把目标座位
   * 交给宿主。`onPostVote` 也可请求处决，此时计票已提交。可信角色自行判断醉毒时是否提出请求。
   *
   * 总线只分发、不裁断：提名是否合法、处决要不要走死亡结算，都归宿主
   * 命令层 —— 它把事实落定、把事件 emit 过来，总线忠实转发。
   */
  emit(event: DayEvent, facts?: {executionDied: boolean; executionPrivate?: boolean}, progress?: DayDelivery): Promise<DayEmitResult>;

  /**
   * 先按原顺序执行所有 voteSettlement 改票，再用最终票权执行 voteInvalidation。
   * 任一钩子返回 true 即整轮无效。由调用方计算门槛并提交计票记录。
   */
  settleVotes(draft: VoteDraft, stagedAudit?: JournalInput[]): Promise<boolean>;
}

/**
 * 造一个白天事件总线，一局一个。
 *
 * 订阅表就是角色注册表：没有独立的订阅 API —— 分发时按成员当前角色现场
 * 查表，插件在 `hooks.onNomination` 等钩子里声明即视为订阅。这也是
 * Architecture.md §5"注册时会被自动挂到总线上"的落地形状。总线内部不存
 * 任何一晚独有的状态，受众每次分发现读，跨整个白天复用同一个实例。
 */
export function createDayBus(state: GameState, deps: DayBusDeps): DayBus {
  const emit: DayBus['emit'] = async (event, facts, progress) => {
    syncTableAbilities(state, deps.registry);
    if (progress?.finished) return progress.preventDeath ? {immediateExecution: null, preventDeath: true} : CONTINUE;
    let preventDeath = progress?.preventDeath === true;
    const conceal = event.type === 'execution' && state.ruleState?.['execution.conceal'] === event.player.seat;
    const entry = journalInputFor(event, facts);
    if (entry && !progress?.journaled) {
      if (conceal && entry.event.type === 'execution.resolved') {
        recordGameEvent(state,{audience:{kind:'truth'},event:{...entry.event,concealed:true}});
        recordGameEvent(state,{audience:{kind:'public'},event:{type:'ability.announced',text:'无人被处决。'}});
        delete state.ruleState!['execution.conceal'];
      } else recordGameEvent(state, entry);
      if (event.type === 'voteResult' && event.tallyConcealed) {
        recordGameEvent(state, {audience: {kind: 'public'}, event: {
          type: 'vote.completed', nominator: event.nominator.seat, nominee: event.nominee.seat,
          visibility: event.visibility ?? 'public',
        }});
      }
      if (progress) progress.journaled = true;
    }
    if (event.type === 'nomination' && event.publicAttemptOnly) return CONTINUE;

    const deliver = async (id: string, hooks: CharacterHooks, context: () => PluginContext | Promise<PluginContext>) => {
      if (progress?.delivered.includes(id)) return CONTINUE;
      // The callback may mutate private state before failing. Retrying the command
      // resumes with the next listener, never re-entering an attempted callback.
      progress?.delivered.push(id);
      return dispatchDayHook(event, hooks, context);
    };
    const includeDeadActors = event.type === 'dawn' || event.type === 'dusk' || event.type === 'publicClaim';
    const bindings = activeAbilityBindings(state, deps.registry, deps, {
      includePlayer: player => event.type === 'postVote'
        ? abilityPresent(state, deps.registry, player)
        : !isAbilitySilenced(state, deps.registry, player.seat, player.role)
          && (player.alive || (event.type === 'publicClaim' && event.player.seat === player.seat && !!player.registeredAlive)
            || (includeDeadActors && deps.registry.get(player.role)?.actsWhileDead === true)
            || hasRetainedAbilityLink(state, deps.registry, player)),
      includeGrant: grant => event.type !== 'postVote' || grant.mode === 'actual',
    });
    if (event.type === 'nomination') {
      for (const entry of bindings) {
        const observe = entry.plugin.hooks.onNominationAccepted;
        if (!observe) continue;
        const id = 'accepted:' + (entry.grant?.id ?? abilityIdentityFor(entry.player!).instanceId);
        if (progress?.delivered.includes(id)) continue;
        await observe(await entry.buildContext(), event);
        progress?.delivered.push(id);
      }
    }
    for (const entry of bindings) {
      const hooks = entry.plugin.hooks;
      if (event.type === 'publicClaim' && entry.grant?.maskedBy) {
        const route = deps.registry.get(entry.grant.maskedBy)?.maskGrants?.declare;
        if (route) await route(await entry.buildContext(), event);
        continue;
      }
      if (!hooks[listeners[event.type]]) continue;
      if (event.type === 'postVote') {
        if (entry.player && !abilityPresent(state, deps.registry, entry.player)) continue;
        if (entry.grant && !grantedAbilityPresent(state, deps.registry, entry.grant)) continue;
      }
      const id = entry.grant ? entry.grant.id : (progress ? abilityIdentityFor(entry.player!).instanceId : '');
      const result = await deliver(id, hooks, entry.buildContext);
      if (result.immediateExecution || result.storytellerVoteBy !== undefined || result.verdict) return result;
      if (result.preventDeath) { preventDeath = true; if (progress) progress.preventDeath = true; }
    }
    if (progress) progress.finished = true;
    return preventDeath ? {immediateExecution: null, preventDeath: true} : CONTINUE;
  };

  const settleVotes: DayBus['settleVotes'] = async (draft, stagedAudit) => {
    const audit: JournalInput[] = [];
    let invalidated = false;
    const bindings = activeAbilityBindings(state, deps.registry, deps, {
      includePlayer: player => !isAbilitySilenced(state, deps.registry, player.seat, player.role)
        && (player.alive || hasRetainedAbility(state, deps.registry, player)),
    });
    const invalidate = (entry: typeof bindings[number]) => {
      invalidated = true;
      audit.push({
        audience: { kind: 'truth' }, ...(entry.seat > 0 ? { actorSeat: entry.seat } : {}),
        event: {
          type: 'rule.applied', abilityKey: 'voteSettlement', role: entry.role,
          rule: 'nominationInvalidated', targetSeat: draft.nominee.seat,
        },
      });
    };
    for (const entry of bindings) {
      const rule = entry.plugin.hooks.passive?.voteSettlement;
      if (!rule) continue;
      const ctx = await entry.buildContext();
      const before = draft.ballots.map(ballot => ballot.votes);
      if (await rule(ctx, draft)) invalidate(entry);
      draft.ballots.forEach((ballot, index) => {
        if (ballot.votes === before[index] || !Number.isSafeInteger(ballot.votes)) return;
        audit.push({
          audience: { kind: 'truth' }, ...(entry.seat > 0 ? { actorSeat: entry.seat } : {}),
          event: {
            type: 'rule.applied', abilityKey: 'voteSettlement', role: entry.role,
            rule: 'ballotAdjusted', targetSeat: ballot.voter.seat,
            votesBefore: before[index]!, votesAfter: ballot.votes,
          },
        });
      });
    }
    // 包括授予能力在内的所有改票都已完成。整轮判定不再允许改写票权或原始举手。
    if (!invalidated && bindings.some(entry => entry.plugin.hooks.passive?.voteInvalidation)) {
      const ballots = Object.freeze(draft.ballots.map(({ voter, votes }) =>
        Object.freeze({ voter: Object.freeze({ ...voter }), votes })));
      for (const entry of bindings) {
        const rule = entry.plugin.hooks.passive?.voteInvalidation;
        if (rule && await rule(await entry.buildContext(), ballots)) {
          invalidate(entry);
          break;
        }
      }
    }
    if (stagedAudit) stagedAudit.push(...audit);
    else for (const entry of audit) recordGameEvent(state, entry);
    return invalidated;
  };

  const replaceExecution = async (player: PlayerRef) => {
    for (const entry of activeAbilityBindings(state, deps.registry, deps)) {
      const replace = entry.plugin.hooks.onReplaceExecution;
      if (!replace) continue;
      const replacement = await replace(await entry.buildContext(), { player });
      if (replacement) return replacement;
    }
    return player;
  };
  return { emit, settleVotes, replaceExecution };
}

/**
 * 公开事件各自落一条 public 条目（Logging.md §2.3 的记录点随白天总线
 * 落地）：载荷只装座位号与声明原文 —— 公开条目的写侧纪律，角色 / 阵营与
 * 登记裁定不进条目。条目在分发**前**追加：事件本身先发生，各钩子在响应里
 * 写的条目按时间序排在它后面。
 *
 * `voteResult` 由投票模块在计票完成时 emit；汇总投票条目由 `voting.ts` 在
 * 结算时直接落账（没有逐票插件钩子），公开口径沿用 Architecture.md §5。
 * `dawn` / `dusk` 不落条目：昼夜切换的公开条目是阶段状态机（game-loop）的
 * 记录点 —— 它才知道确切的切换时刻，入夜 / 天亮的 day / phase 戳才盖得对。
 */
async function dispatchDayHook(event: DayEvent, hooks: CharacterHooks, context: () => PluginContext | Promise<PluginContext>): Promise<DayEmitResult> {
  switch (event.type) {
    case 'beforeExecutionDeath': {
      const response = await hooks.onBeforeExecutionDeath?.(await context(), event);
      if (response?.preventDeath) return {immediateExecution: null, preventDeath: true};
      break;
    }
    case 'nomination':
    case 'postVote': {
      const response = event.type === 'nomination'
        ? hooks.onNomination && await hooks.onNomination(await context(), event)
        : hooks.onPostVote && await hooks.onPostVote(await context(), event);
      if (response?.immediateExecution) return { immediateExecution: response.immediateExecution };
      if (event.type === 'nomination' && response?.storytellerVoteBy !== undefined) {
        return { immediateExecution: null, storytellerVoteBy: response.storytellerVoteBy };
      }
      break;
    }
    case 'voteResult':
      if (hooks.onVoteResult) await hooks.onVoteResult(await context(), event);
      break;
    case 'execution':
      if (hooks.onExecution) await hooks.onExecution(await context(), event);
      break;
    case 'executionCommitted':
      if (hooks.onExecutionCommitted) await hooks.onExecutionCommitted(await context(), event);
      break;
    case 'publicClaim':
      if (hooks.onPublicClaim) await hooks.onPublicClaim(await context(), event);
      break;
    case 'dawn':
      if (hooks.onDawn) await hooks.onDawn(await context(), event);
      break;
    case 'dusk': {
      const response = await hooks.onDusk?.(await context(), event);
      if (response) return { immediateExecution: null, ...response };
      break;
    }
  }
  return CONTINUE;
}

function journalInputFor(event: DayEvent, facts?: {executionDied: boolean; executionPrivate?: boolean}): JournalInput | undefined {
  const audience = {kind: 'public'} as const;
  switch (event.type) {
    case 'nomination':
      return {audience, event: {
        type: 'nomination.made', nominator: event.nominator.seat, nominee: event.nominee.seat,
      }};
    case 'execution':
      if (!facts) throw new Error('execution requires an actual death outcome');
      return {audience: facts.executionPrivate ? {kind:'truth'} : audience, event: {
        type: 'execution.resolved', seat: event.player.seat, died: facts.executionDied,
      }};
    case 'voteResult':
      return {audience: event.tallyConcealed ? {kind: 'truth'} : audience, event: {
        ...(event.tallyConcealed ? {tallyConcealed: true, visibility: event.visibility} : {}),
        type: 'vote.settled', nominator: event.nominator.seat, nominee: event.nominee.seat,
        votes: event.votes, threshold: event.threshold, result: event.result,
        tied: event.tied, invalidated: event.invalidated,
      }};
    case 'publicClaim':
      return {audience, event: {
        type: 'public.claim', seat: event.player.seat,
        claim: event.claim.type === 'teamGuess'
          ? {type:'teamGuess',guesses:event.claim.guesses.map(guess=>({target:{seat:guess.target.seat},team:guess.team}))}
          : event.claim.type === 'roleGuess'
          ? {type: 'roleGuess', ...(event.claim.ability ? { ability: event.claim.ability } : {}), guesses: event.claim.guesses.map(guess => ({
            target: {seat: guess.target.seat}, role: guess.role,
          }))}
          : event.claim,
      }};
    case 'dawn':
    case 'dusk':
    case 'executionCommitted':
    case 'postVote':
    case 'beforeExecutionDeath':
      return undefined;
  }
}

import type { AbilityRef, DeathTag } from '../death/death-intent.js';
import type { DeathOutcome } from '../death/death-outcome.js';
import type { DeathResolver } from '../death/death-resolver.js';
import type { Alignment, Team } from '../domain/alignment.js';
import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { DecisionId } from '../domain/ids.js';
import type { Player } from '../domain/player.js';
import type { Role, RoleId } from '../domain/role.js';
import { appendLogEntry } from '../log/game-log.js';
import type { LogVisibility } from '../log/log-entry.js';
import type { NightContext } from '../night/night-context.js';
import type { NightControl } from '../night/night-control.js';
import type { NightContextRequest } from '../night/night-pipeline.js';
import {
  createPerceiveResolver,
  createTruePerceiveResolver,
} from '../perception/perceive-resolver.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type {
  CandidateFilter,
  PerceiveReading,
  QueryContext,
  RegistrationOption,
} from '../perception/query-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type {
  ChooseContext,
  ChoosePlayerOptions,
  ChoosePlayersOptions,
  ChooseRoleOptions,
  KillOptions,
  LearnOptions,
  LearnQuery,
  PluginContext,
  PluginLogPayload,
  PluginLogScope,
  SelfPlayerRef,
} from '../plugin/plugin-context.js';
import type { PluginState } from '../plugin/plugin-state.js';
import type { DecisionGateway } from '../ports/decision-gateway.js';
import type { RandomSource } from '../ports/random-source.js';
import type { PlausibleLieRequest, Storyteller } from '../ports/storyteller.js';
import { createRevivalActions } from '../revival/revival-actions.js';
import { changePlayerRole, RoleChangeError } from '../rules/role-change.js';
import { createMaladyActions } from '../status/malady-actions.js';
import {
  createStatusResolver,
  createTrueStatusResolver,
} from '../status/status-resolver.js';
import { validateFakeInfo } from '../storyteller/fake-info.js';
import { pairInformationSchema } from '../storyteller/pair-information.js';
import type {
  ChoosePlayerQuestion,
  ChooseRoleQuestion,
  FreeformQuestion,
  PlayerCountRange,
  PairInformationForm,
  QuestionSource,
  StorytellerAnswer,
  StorytellerQuestion,
} from '../storyteller/decision-point.js';

/** 引擎接线的上下文工厂自身的错误：座位/角色/插件状态对不上，或选择答案形状不对。 */
export class EngineContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineContextError';
  }
}

export interface ContextOptions {
  /**
   * 宿主给这次能力结算追加的死亡标签，与插件自己的 `KillOptions.tags`
   * 取并集（Architecture.md §9「引擎接线」）。比如恶魔的夜晚动作由引擎
   * 标 `demon-ability`，插件不必自己重复声明。
   */
  readonly tags?: readonly DeathTag[];
  /**
   * 这次能力结算的稳定标识，写进 `DeathIntent.source`。缺省按
   * `plugin:<座位>:<角色>` 生成——管道对它不透明，只要求同一能力稳定。
   */
  readonly ability?: AbilityRef;
}

export interface ContextFactoryDeps {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  /** 一局一个的决策等待管道：`choose` / `decide` / 假信息都从这里开点。 */
  readonly gateway: DecisionGateway;
  readonly random: RandomSource;
  /** 一局一个的死亡结算入口，`ctx.kill` 直接映射到 `submit`。 */
  readonly deathResolver: DeathResolver;
  /**
   * 按座位一份的插件私有状态（Architecture.md §11-2）。容器由引擎在开局时
   * 建好，换角色沿用同一个对象；工厂只负责取，不负责开新容器。
   */
  readonly pluginStates: ReadonlyMap<number, PluginState>;
  /** 假信息候选限制在当前剧本；独立上下文测试可省略。 */
  readonly scriptRoles?: readonly RoleId[];
  /**
   * `ctx.changeRole` 真正改写角色之后回调宿主；夜晚里宿主把它接到
   * `NightScheduler.rescheduleAfterRoleChange`，按新角色补排今晚还没到的
   * 行动（Architecture.md §4）。白天 / 没有当晚调度表时不必提供。
   */
  readonly onRoleChanged?: (seat: number) => void;
}

export interface ContextFactory {
  /**
   * 白天总线 / 死亡结算 / 换角色以及状态与登记 resolver 共用的构建器。
   * 只拼装，不套状态修饰层——包装由各执行器在外层统一做一次。
   */
  buildContext(player: Player, options?: ContextOptions): PluginContext;
  /**
   * 夜晚专用构建器：在基础上下文上补 `nightNumber` 与当晚的
   * `NightControl`。`self` 按条目自己的角色建——插入的动作保留插入者
   * 当时的角色，哪怕那个人之后换了角色。
   */
  buildNightContext(request: NightContextRequest, options?: ContextOptions): NightContext;
}

const NO_NIGHT: NightControl = {
  insert: () => {},
  suppress: () => {},
  awaken: () => {},
};

const TEAMS: readonly Team[] = [
  'townsfolk',
  'outsider',
  'minion',
  'demon',
  'traveler',
  'fabled',
];

/**
 * 一局一份的生产版 `PluginContext` 工厂（Architecture.md §9「引擎接线」）。
 *
 * 夜晚、白天、死亡触发、换角色以及状态/登记 resolver 全部共用同一个
 * `buildContext(player)`；工厂只拼装、不套病层（§7「接线位置」）。决策 id
 * 由工厂按局内开立顺序生成，不依赖网关的自增计数——进程重启后重放再次
 * 走到同一决策点，持久化的待决策才能靠稳定 id 重新对上（§15 约束 8）。
 */
export function createContextFactory(deps: ContextFactoryDeps): ContextFactory {
  const { state, registry, gateway, random, deathResolver, pluginStates, onRoleChanged } = deps;

  let decisionSeq = 0;
  const nextDecisionId = (): DecisionId => `${state.gameId}:d${++decisionSeq}` as DecisionId;

  const truePerceive = createTruePerceiveResolver(state, registry);
  const trueStatus = createTrueStatusResolver(state);
  const statusResolver = createStatusResolver(state, {
    registry,
    buildContext: (player) => buildContext(player),
  });

  function decide<TResult>(question: FreeformQuestion<TResult>): Promise<TResult>;
  function decide<TQuestion extends StorytellerQuestion>(
    question: TQuestion,
  ): Promise<StorytellerAnswer<TQuestion>>;
  async function decide(question: StorytellerQuestion): Promise<unknown> {
    return gateway.open<StorytellerQuestion, unknown>({
      kind: 'storyteller',
      question,
      id: nextDecisionId(),
      parse: (answer) => parseStorytellerAnswer(question, answer, registry),
    });
  }

  async function generatePlausibleLie(request: PlausibleLieRequest, source: QuestionSource): Promise<LearnQuery> {
    let form: PairInformationForm | undefined;
    let schema = { parse: validateFakeInfo };
    if (request.deception?.type === 'pairInformation') {
      const policy = request.deception;
      const candidates = state.players.filter(player => player.alive && !policy.exclude.includes(player.seat));
      const roles = registry.byTeam(policy.team)
        .filter(role => !deps.scriptRoles || deps.scriptRoles.includes(role.id))
        .map(role => role.id);
      const pairs: PairInformationForm['pairs'][number][] = [];
      for (let first = 0; first < candidates.length; first++) {
        for (let second = first + 1; second < candidates.length; second++) {
          if (roles.length) pairs.push({ first: candidates[first]!.seat, second: candidates[second]!.seat, roles });
        }
      }
      form = { type: 'pairInformation', pairs, allowNone: true, noneType: policy.noneType };
      schema = pairInformationSchema(form, candidates);
    }
    const question: FreeformQuestion<LearnQuery> = {
      ...source,
      type: 'freeform',
      prompt:
        `座位 ${request.seat} 的玩家醉了或中了毒，能力本应告诉他：` +
        `${JSON.stringify(request.truth)}。` +
        `请编一条同形状、听起来合理且满足登记约束的假信息。`,
      schema,
      ...(form ? { form } : {}),
      reference: { reason: 'malady', truth: JSON.parse(JSON.stringify(request.truth)) },
    };
    return gateway.open<FreeformQuestion<LearnQuery>, LearnQuery>({
      kind: 'storyteller',
      question,
      id: nextDecisionId(),
      parse: (answer) => schema.parse(answer),
    });
  }

  function buildContext(player: Player, options: ContextOptions = {}): PluginContext {
    return buildContextFor(player, player.role, NO_NIGHT, options);
  }

  /**
   * `ctx.changeRole` 的生产实现：未注册的角色在进入宿主入口之前就报错，
   * 免得换出一个后续建不了上下文的角色；其余机械失败（空座位）由
   * `changePlayerRole` 自己抛。
   */
  async function changeRole(target: PlayerRef, nextRole: RoleId): Promise<void> {
    if (!registry.has(nextRole)) {
      throw new RoleChangeError(`role ${nextRole} is not registered`);
    }
    await changePlayerRole(
      state,
      { registry, buildContext: (player) => buildContext(player) },
      target.seat,
      nextRole,
      { onRoleChanged },
    );
  }

  function buildNightContext(
    request: NightContextRequest,
    options: ContextOptions = {},
  ): NightContext {
    return {
      ...buildContextFor(request.owner, request.role, request.night, options),
      nightNumber: request.nightNumber,
      night: request.night,
    };
  }

  function buildContextFor(
    player: Player,
    role: RoleId,
    night: NightControl,
    options: ContextOptions,
  ): PluginContext {
    const current = findPlayer(state, player.seat);
    if (!current) {
      throw new EngineContextError(`no player occupies seat ${player.seat}`);
    }
    const plugin = registry.get(role);
    if (!plugin) {
      throw new EngineContextError(
        `role ${role} of seat ${player.seat} is not registered`,
      );
    }
    const pluginState = pluginStates.get(player.seat);
    if (!pluginState) {
      throw new EngineContextError(`no plugin state for seat ${player.seat}`);
    }

    const self: SelfPlayerRef = {
      seat: current.seat,
      alive: current.alive,
      role,
      team: plugin.team,
      alignment: current.alignment,
    };

    function decideFor<TResult>(question: FreeformQuestion<TResult>): Promise<TResult>;
    function decideFor<TQuestion extends StorytellerQuestion>(question: TQuestion): Promise<StorytellerAnswer<TQuestion>>;
    function decideFor(question: StorytellerQuestion): Promise<unknown> {
      return decide({ ...question, actorSeat: self.seat, roleId: self.role });
    }
    const storyteller: Storyteller = {
      decide: decideFor,
      generatePlausibleLie: request => generatePlausibleLie(request, { actorSeat: self.seat, roleId: self.role }),
    };

    // 座位序即数组序；死人也留在里面，alive 是权威生死、不套登记谎。
    const players: readonly PlayerRef[] = state.players.map((present) => ({
      seat: present.seat,
      alive: present.alive,
    }));

    // 一次能力结算一个 resolver：perceive 的应答缓存跟着上下文走，
    // 同一次结算里 candidates 之后再 perceive 不重复问说书人。
    const perceiveResolver = createPerceiveResolver(state, {
      registry,
      buildContext: (target) => buildContext(target),
    });

    const query: QueryContext = {
      roles: async (team) =>
        registry
          .byTeam(team)
          .filter((role) => !deps.scriptRoles || deps.scriptRoles.includes(role.id))
          .map((role) => role.id),
      perceive: (target, reading) => perceiveResolver(target, reading, self.seat),
      truePerceive: (target) => truePerceive(target),
      status: (target) => statusResolver(target, self.seat),
      trueStatus: (target) => trueStatus(target),
      candidates: (filter: CandidateFilter = {}) =>
        findCandidates(state, filter, self.seat, perceiveResolver),
    };

    const choose = createChooseContext(self, gateway, nextDecisionId);
    const maladies = createMaladyActions(state, self);
    const revival = createRevivalActions(state, {
      onRevived: (seat) => night.awaken({ seat, alive: true }),
    });

    const source =
      options.ability ?? (`plugin:${self.seat}:${self.role}` as AbilityRef);
    const hostTags = options.tags ?? [];

    return {
      self,
      players,
      query,
      storyteller,
      random,
      state: pluginState,
      setup: { choices: state.setup.setupChoices?.get(self.seat) ?? {} },
      choose,
      night,
      learn: async (info: LearnQuery, selection?: LearnOptions) => {
        const delivered = selection?.question ? await storyteller.decide(selection.question) : info;
        // 这里记的是“实际送达”的那条：状态修饰层替换 learn 后，假话会作为
        // info 重新走进来，落账与送达天然一致（Logging.md §2.3）。
        appendLogEntry(state, {
          source: { actor: 'plugin', seat: self.seat },
          visibility: { scope: 'player', seat: self.seat },
          type: 'learn',
          data: delivered,
        });
      },
      tell: async (target: PlayerRef, info: LearnQuery) => {
        if (!findPlayer(state, target.seat)) throw new EngineContextError(`no player occupies seat ${target.seat}`);
        appendLogEntry(state, {
          source: { actor: 'plugin', seat: self.seat },
          visibility: { scope: 'player', seat: target.seat },
          type: 'learn', data: info,
        });
      },
      log: async (payload: PluginLogPayload, scope: PluginLogScope = 'self') => {
        appendLogEntry(state, {
          source: { actor: 'plugin', seat: self.seat },
          visibility: visibilityFor(scope, self.seat),
          type: payload.type,
          data: payload,
        });
      },
      kill: async (target: PlayerRef, killOptions?: KillOptions): Promise<DeathOutcome> => {
        const tags = [
          ...new Set<DeathTag>([...hostTags, ...(killOptions?.tags ?? [])]),
        ];
        return deathResolver.submit({
          target,
          source,
          sourceSeat: killOptions?.sourceSeat ?? self.seat,
          tags,
        });
      },
      revive: (target) => revival.revive(target),
      changeRole,
      applyMalady: (target) => maladies.applyMalady(target),
      releaseMalady: (target, handle) => maladies.releaseMalady(target, handle),
      purify: (target, malady) => maladies.purify(target, malady),
    };
  }

  return { buildContext, buildNightContext };
}

function visibilityFor(scope: PluginLogScope, seat: number): LogVisibility {
  switch (scope) {
    case 'self':
      return { scope: 'player', seat };
    case 'public':
      return { scope: 'public' };
    case 'storyteller':
      return { scope: 'storyteller' };
  }
}

async function findCandidates(
  state: GameState,
  filter: CandidateFilter,
  askerSeat: number,
  perceive: (
    target: PlayerRef,
    reading: PerceiveReading,
    askerSeat?: number | null,
  ) => Promise<{
    role: RoleId;
    team: Team;
    alignment: Alignment;
  }>,
): Promise<readonly PlayerRef[]> {
  const needsRole = filter.role !== undefined || filter.team !== undefined;
  const needsAlignment = filter.alignment !== undefined;

  const result: PlayerRef[] = [];
  for (const player of state.players) {
    if (!filter.includeDead && !player.alive) {
      continue;
    }
    if (filter.exclude?.includes(player.seat)) {
      continue;
    }
    const ref = { seat: player.seat, alive: player.alive };
    // 没有任何维度要过滤时，不必触发登记裁定（例如"只要座位列表"）。
    if (!needsRole && !needsAlignment) {
      result.push(ref);
      continue;
    }
    const identity = needsRole
      ? await perceive(ref, 'role', askerSeat)
      : undefined;
    const alignment = needsAlignment
      ? (await perceive(ref, 'alignment', askerSeat)).alignment
      : undefined;
    if (filter.role !== undefined && identity?.role !== filter.role) {
      continue;
    }
    if (filter.team !== undefined && identity?.team !== filter.team) {
      continue;
    }
    if (filter.alignment !== undefined && alignment !== filter.alignment) {
      continue;
    }
    result.push(ref);
  }
  return result;
}

function createChooseContext(
  self: SelfPlayerRef,
  gateway: DecisionGateway,
  nextDecisionId: () => DecisionId,
): ChooseContext {
  async function openPlayerChoice(
    prompt: string,
    candidates: readonly PlayerRef[],
    count: PlayerCountRange,
  ): Promise<readonly PlayerRef[]> {
    const question: ChoosePlayerQuestion = {
      actorSeat: self.seat, roleId: self.role,
      type: 'choosePlayer',
      prompt,
      candidates,
      count,
    };
    return gateway.open<ChoosePlayerQuestion, readonly PlayerRef[]>({
      kind: 'choose',
      ownerSeat: self.seat,
      id: nextDecisionId(),
      question,
      parse: (answer) => parsePlayerChoices(answer, candidates, count),
    });
  }

  function choosePlayer(
    options: ChoosePlayerOptions & { readonly optional: true },
  ): Promise<PlayerRef | undefined>;
  function choosePlayer(options: ChoosePlayerOptions): Promise<PlayerRef>;
  async function choosePlayer(
    options: ChoosePlayerOptions & { readonly optional?: boolean },
  ): Promise<PlayerRef | undefined> {
    const count: PlayerCountRange = options.optional
      ? { min: 0, max: 1 }
      : { min: 1, max: 1 };
    const picked = await openPlayerChoice(options.prompt, options.candidates, count);
    return picked[0];
  }

  function choosePlayers(
    options: ChoosePlayersOptions & { readonly optional: true },
  ): Promise<readonly PlayerRef[] | undefined>;
  function choosePlayers(options: ChoosePlayersOptions): Promise<readonly PlayerRef[]>;
  async function choosePlayers(
    options: ChoosePlayersOptions & { readonly optional?: boolean },
  ): Promise<readonly PlayerRef[] | undefined> {
    const count: PlayerCountRange = {
      min: options.optional ? 0 : options.count,
      max: options.count,
    };
    const picked = await openPlayerChoice(options.prompt, options.candidates, count);
    return picked.length === 0 && options.optional ? undefined : picked;
  }

  function chooseRole(
    options: ChooseRoleOptions & { readonly optional: true },
  ): Promise<Role | undefined>;
  function chooseRole(options: ChooseRoleOptions): Promise<Role>;
  async function chooseRole(
    options: ChooseRoleOptions & { readonly optional?: boolean },
  ): Promise<Role | undefined> {
    const question: ChooseRoleQuestion = {
      actorSeat: self.seat, roleId: self.role,
      type: 'chooseRole',
      prompt: options.prompt,
      candidates: options.candidates,
    };
    return gateway.open<ChooseRoleQuestion, Role | undefined>({
      kind: 'choose',
      ownerSeat: self.seat,
      id: nextDecisionId(),
      question,
      parse: (answer) => {
        if (answer === null || answer === undefined) {
          if (options.optional) {
            return undefined;
          }
          throw new EngineContextError('role choice requires an answer');
        }
        return canonicalRole(answer, options.candidates);
      },
    });
  }

  return { player: choosePlayer, players: choosePlayers, role: chooseRole };
}

function parsePlayerChoices(
  answer: unknown,
  candidates: readonly PlayerRef[],
  count: PlayerCountRange,
): readonly PlayerRef[] {
  if (!Array.isArray(answer)) {
    throw new EngineContextError('player choice must be an array of seats');
  }
  if (answer.length < count.min || answer.length > count.max) {
    throw new EngineContextError(
      `player choice takes ${count.min}..${count.max} players, got ${answer.length}`,
    );
  }
  const picked = answer.map((entry) => canonicalPlayer(entry, candidates));
  if (new Set(picked.map((player) => player.seat)).size !== picked.length) {
    throw new EngineContextError('player choice contains duplicate seats');
  }
  return picked;
}

function canonicalPlayer(answer: unknown, candidates: readonly PlayerRef[]): PlayerRef {
  const seat =
    typeof answer === 'number'
      ? answer
      : typeof answer === 'object' && answer !== null && 'seat' in answer
        ? (answer as { seat: unknown }).seat
        : undefined;
  if (typeof seat !== 'number') {
    throw new EngineContextError('player choice entries must be seat numbers or PlayerRefs');
  }
  const found = candidates.find((candidate) => candidate.seat === seat);
  if (!found) {
    throw new EngineContextError(`seat ${seat} is not among the candidates`);
  }
  return found;
}

function canonicalRole(answer: unknown, candidates: readonly Role[]): Role {
  const id =
    typeof answer === 'string'
      ? answer
      : typeof answer === 'object' && answer !== null && 'id' in answer
        ? (answer as { id: unknown }).id
        : undefined;
  if (typeof id !== 'string') {
    throw new EngineContextError('role choice must be a role id or Role');
  }
  const found = candidates.find((candidate) => candidate.id === id);
  if (!found) {
    throw new EngineContextError(`role ${id} is not among the candidates`);
  }
  return found;
}

function parseStorytellerAnswer(
  question: StorytellerQuestion,
  answer: unknown,
  registry: CharacterRegistry,
): unknown {
  switch (question.type) {
    case 'choosePlayer':
      return parsePlayerChoices(answer, question.candidates, question.count);
    case 'chooseAlignment':
      if (answer === 'good' || answer === 'evil') {
        return answer;
      }
      throw new EngineContextError(`alignment answer must be good or evil`);
    case 'chooseRole':
      return canonicalRole(answer, question.candidates);
    case 'registerPlayer':
      return parseRegistration(answer, question.allowed, registry);
    case 'freeform':
      return question.schema.parse(answer);
  }
}

function parseRegistration(
  answer: unknown,
  allowed: readonly RegistrationOption[],
  registry: CharacterRegistry,
): RegistrationOption {
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    throw new EngineContextError('registration answer must be an object');
  }
  const raw = answer as Record<string, unknown>;
  const option: {
    role?: RoleId;
    team?: Team;
    alignment?: Alignment;
  } = {};

  for (const key of Object.keys(raw)) {
    if (key !== 'role' && key !== 'team' && key !== 'alignment') {
      throw new EngineContextError(`registration answer has an unexpected field "${key}"`);
    }
  }
  if ('role' in raw) {
    if (typeof raw.role !== 'string' || !registry.has(raw.role)) {
      throw new EngineContextError('registration answer has an unknown role');
    }
    option.role = raw.role;
  }
  if ('team' in raw) {
    if (typeof raw.team !== 'string' || !TEAMS.includes(raw.team as Team)) {
      throw new EngineContextError('registration answer has an unknown team');
    }
    option.team = raw.team as Team;
  }
  if ('alignment' in raw) {
    if (raw.alignment !== 'good' && raw.alignment !== 'evil') {
      throw new EngineContextError('registration answer has an unknown alignment');
    }
    option.alignment = raw.alignment;
  }

  if (allowed.length > 0) {
    if (Object.keys(option).length === 0) {
      throw new EngineContextError(
        'registration answer must pick at least one of role/team/alignment',
      );
    }
    if (!allowed.some((candidate) => matchesOption(option, candidate))) {
      throw new EngineContextError('registration answer is not among the allowed options');
    }
  }
  return option;
}

/**
 * 答案必须是某条允许选项的逐维子集：答案里出现的每个维度都要在那条选项里
 * 出现且相等，选项没写的维度答案不得自行补上 —— 说书人只能在插件给出的
 * 登记菜单里挑，不能替插件发明它没允许的登记结果。
 */
function matchesOption(answer: RegistrationOption, allowed: RegistrationOption): boolean {
  if (answer.role !== undefined && answer.role !== allowed.role) {
    return false;
  }
  if (answer.team !== undefined && answer.team !== allowed.team) {
    return false;
  }
  if (answer.alignment !== undefined && answer.alignment !== allowed.alignment) {
    return false;
  }
  return true;
}

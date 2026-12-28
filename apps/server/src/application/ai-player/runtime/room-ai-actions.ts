import type { AccountId, DecisionId, RoomId } from '@ticktale/core';
import { planAmnesiacGuess } from './amnesiac.js';
import { planMaskedAction, type PublicInput } from './masked-actions.js';
import type { BoundSeatActions, SeatActionCommand, SeatActionReceipt } from '@ticktale/communication';
import { buildActionCandidateHints, parseDecisionAnswer, type PlayerActionTask, type PlayerActionAnswer, type PlayerContext } from '@ticktale/llm/player';
import type { SnapshotDto } from '@ticktale/protocol';
import type { GameSessionSnapshot, RoomManager } from '@ticktale/room';
import { mapGameSnapshot } from '../../rooms/view-mapper.js';
import { optionalWindow, running } from './room-ai-player-reference.js';
import { playerTiming, type PlayerTiming } from './player-timing.js';
import { randomIndex } from './speech-timing.js';

export function createSeatActionBindings(manager: RoomManager) {
  const games = new Map<string, Map<string, BoundSeatActions>>();
  return {
    bind(playerId: AccountId, roomId: RoomId, gameId: string, seat: number) {
      let bindings = games.get(gameId);
      if (!bindings) { bindings = new Map(); games.set(gameId, bindings); }
      const key = JSON.stringify([roomId, playerId, seat]);
      let bound = bindings.get(key);
      if (!bound) { bound = bindSeatActions(manager, playerId, roomId, gameId, seat); bindings.set(key, bound); }
      return bound;
    },
    retire(gameId: string) { games.delete(gameId); },
  };
}

/** The binding lives for exactly one seat of one game. Reconciliation never sends. */
function bindSeatActions(manager: RoomManager, playerId: AccountId, roomId: RoomId, gameId: string, seat: number): BoundSeatActions {
  const executions = new Map<string, ReturnType<BoundSeatActions['execute']>>();
  const outcomes = new Map<string, SeatActionReceipt | 'rejected'>();
  return {
    execute(operationId, command, valid) {
      const previous = executions.get(operationId);
      if (previous) return previous;
      const guard = {
        operationId, gameId, seat,
        valid(snapshot: GameSessionSnapshot) {
          const game = mapGameSnapshot(snapshot);
          return game !== null && valid(game);
        },
      };
      let admission: Promise<unknown>, settlement: Promise<unknown>;
      switch (command.type) {
        case 'publicClaim':
        case 'privateVisit':
        case 'nominate': {
          const job = manager.dispatch(roomId, playerId, command, guard);
          admission = job.accepted;
          settlement = job.completed;
          break;
        }
        case 'decision.answer':
          admission = settlement = manager.answerDecision(roomId, playerId, command.decisionId as DecisionId, command.answer, guard);
          break;
        case 'vote.set':
          admission = settlement = manager.setVote(roomId, playerId, command.voteId, command.raised, command.useDeadVote, command.votes, guard);
          break;
        case 'grimoire.open':
        case 'grimoire.finish':
          admission = settlement = manager.grimoireOperation(roomId, playerId, command.type === 'grimoire.open' ? 'open' : 'finish', command.grantId, guard);
          break;
      }
      const receipt = { accepted: true as const, gameId, playerId, operationId };
      const accepted = admission.then(() => { outcomes.set(operationId, receipt); return receipt; },
        error => { outcomes.set(operationId, 'rejected'); throw error; });
      const completed = settlement.then(() => {});
      void accepted.catch(() => {});
      void completed.catch(() => {});
      const execution = { accepted, completed };
      executions.set(operationId, execution);
      return execution;
    },
    lookup: async id => outcomes.get(id) ?? 'unknown',
  };
}

export interface ActionPlan {
  key: string;
  task: PlayerActionTask;
  decisionId?: string;
  voteId?: string;
  ability?: string;
  optionCommands?: Readonly<Record<string, PlannedAbilityCommand>>;
  deadlineAt?: number;
}

type PlannedAbilityCommand =
  | { type: 'privateVisit'; request: Extract<SeatActionCommand, {type: 'privateVisit'}>['request'] }
  | { type: 'publicClaim'; claim: { type: 'roleGuess'; ability?: string; guesses: readonly { target: number; role: string }[] } }
  | { type: 'publicClaim'; claim: { type: 'custom'; tag: 'klutz' | 'goblin' | 'yishi' | 'geling' | 'alchemist-gudiao' | PublicInput; text: string } };

/** Every choice comes from public information and the owner's delivered ability metadata. */
function planDayAbilities(snapshot: SnapshotDto & { game: NonNullable<SnapshotDto['game']> & { self: NonNullable<NonNullable<SnapshotDto['game']>['self']> } }, alive: boolean): ActionPlan[] {
  const { game } = snapshot;
  const ordinaryStage = ['chat', 'nominations'].includes(game.dayStage ?? '');
  const plans: ActionPlan[] = [];
  for (const ability of game.self.dayAbilities ?? []) {
    if (ability.remaining <= 0 || ability.usedToday) continue;
    const key = JSON.stringify(['day-ability', ability.role, ability.epoch, game.dayNumber, ability.remaining]);
    const masked = planMaskedAction(snapshot, key, ability.role, alive);
    if (masked) { plans.push(masked); continue; }
    const guess = planAmnesiacGuess(ability.role, key, game, alive);
    if (guess) { plans.push(...guess); continue; }
    const options: { id: string; description: string; targetSeats?: readonly number[] }[] = [];
    const commands: Record<string, PlannedAbilityCommand> = Object.create(null);
    let prompt: string | undefined;
    if (ability.role === 'artist' && alive && ordinaryStage) {
      prompt = '艺术家：本席拥有此能力，可以私下提出一个是非问题。本次可选择公开座位的阵营问题，或保留能力。';
      for (const player of game.players) for (const alignment of ['good', 'evil'] as const) {
        const id = `seat-${player.seat}-${alignment}`;
        const question = `${player.seat}号玩家是${alignment === 'good' ? '善良' : '邪恶'}阵营吗？`;
        options.push({ id, description: question, targetSeats: [player.seat] });
        commands[id] = { type: 'privateVisit', request: { type: 'artist', question } };
      }
    } else if (ability.role === 'alchemist' && ability.guessRole === 'gudiao' && alive
      && game.phase === 'day' && game.dayStage === 'complete' && game.executedToday) {
      prompt = '你的炼金术士配方为蛊雕。处决后可公开猜测一名存活玩家是蛊雕，猜对可限制恶魔今晚的选择，也可放弃。';
      for (const player of game.players.filter(p => p.alive)) {
        const id = String(player.seat);
        options.push({id,description:'公开猜测'+id+'号是蛊雕',targetSeats:[player.seat]});
        commands[id] = {type:'publicClaim',claim:{type:'custom',tag:'alchemist-gudiao',text:id}};
      }
    } else if (ability.role === 'xiziDeath' && game.phase === 'day') {
      prompt = '剧本包含戏子，无法由此判断戏子是否在场。可私下请求今晚死亡，或跳过。多名同角色玩家需共同同意。';
      options.push({id:'request',description:'私下请求今晚死亡'});
      commands.request = {type:'privateVisit',request:{type:'xiziDeath'}};
    } else if (ability.role === 'shusheng' && ability.guessRole === 'shusheng' && alive
      && ['chat', 'nominations', 'execution', 'complete'].includes(game.dayStage ?? '')) {
      prompt = '你得知书生在场。所有恶魔共用一次私下猜测机会，可猜已死亡玩家，也可以保留。猜对后当晚可额外选择一名玩家使其死亡。';
      for (const player of game.players) {
        const id = String(player.seat);
        options.push({ id, description: `私下猜测${id}号是书生`, targetSeats: [player.seat] });
        commands[id] = { type: 'privateVisit', request: { type: 'shusheng', question: id } };
      }
    } else if (ability.role === 'puzzlemaster' && alive && ordinaryStage) {
      prompt = '解谜大师：每局一次私下猜测被你醉酒的玩家，得知一名恶魔；猜错则得知一名非恶魔。可以猜已死亡玩家，也可以保留机会。';
      for (const player of game.players) {
        const id = String(player.seat);
        options.push({ id, description: `私下猜测${player.seat}号是被你醉酒的玩家`, targetSeats: [player.seat] });
        commands[id] = { type: 'privateVisit', request: { type: 'puzzlemaster', question: id } };
      }
    } else if (ability.role === 'fisherman' && alive && ordinaryStage) {
      prompt = '渔夫：本席拥有此能力，每局一次在白天私下拜访说书人取得建议，可保留机会。';
      options.push({id:'visit',description:'私下拜访说书人，取得帮助己方的建议'});
      commands.visit = {type:'privateVisit',request:{type:'fisherman'}};
    } else if (ability.role === 'savant' && alive && ordinaryStage) {
      prompt = '博学者：本席拥有此能力，每个白天可私下拜访说书人一次，获得两条信息。';
      options.push({ id: 'visit', description: '私下拜访说书人，获得今天的两条信息' });
      commands.visit = { type: 'privateVisit', request: { type: 'savant' } };
    } else if (ability.role === 'yishi' && alive && ordinaryStage && !game.self.usedDeclarationsToday?.includes('yishi')) {
      prompt = `驿使今天还可声明${ability.remaining}次。结合你实际收到的往夜答复，公开声明一个剧本角色在场，也可以跳过。今晚会得知声明是否正确，收到过“是”和“否”后失去能力。`;
      const names = new Map(snapshot.roles?.map(role => [role.id, role.name]) ?? []);
      for (const role of new Set(snapshot.setup.script?.roles ?? [])) {
        options.push({ id: role, description: `公开声明${names.get(role) ?? role}在场` });
        commands[role] = { type: 'publicClaim', claim: { type: 'custom', tag: 'yishi', text: role } };
      }
    } else if (ability.role === 'geling' && alive && ordinaryStage && !game.self.usedDeclarationsToday?.includes('geling')) {
      prompt = '歌伶每局一次。可公开邀请所有玩家报名观看演出，再从报名者中选择观众。若选中恶魔，你会在当晚死亡。可以保留机会。';
      options.push({ id: 'perform', description: '发起演出并邀请全场报名' });
      commands.perform = { type: 'publicClaim', claim: { type: 'custom', tag: 'geling', text: '我是歌伶，请大家来看我的演出。' } };
    } else if (ability.role === 'juggler' && alive && ordinaryStage && ability.firstDay === game.dayNumber) {
      const roles = [...new Set(snapshot.setup.script?.roles ?? [])].sort();
      const names = new Map(snapshot.roles?.map(role => [role.id, role.name]) ?? []);
      // A compact role legend avoids repeating long role names up to twenty times;
      // all script roles remain available, including the final role in a large script.
      prompt = `杂耍艺人：公开提交一次角色猜测，本次最多还可猜${ability.remaining}次。选项“座位·R编号”表示该座位是对应角色。角色索引：${roles.map((role, index) => `R${index}=${names.get(role) ?? role}`).join('；')}。`;
      for (const player of game.players) for (const [index, role] of roles.entries()) {
        const id = `g${player.seat}r${index}`;
        options.push({ id, description: `${player.seat}号·R${index}`, targetSeats: [player.seat] });
        commands[id] = { type: 'publicClaim', claim: { type: 'roleGuess', guesses: [{ target: player.seat, role }] } };
      }
    } else if (ability.role === 'klutz' && !alive && ability.publiclyDead === true && ['chat', 'nominations', 'execution', 'complete'].includes(game.dayStage ?? '')) {
      prompt = '呆瓜：你已公开获知自己的死亡，必须公开选择一名存活玩家；优先选择你认为善良的玩家。';
      for (const player of game.players.filter(player => player.alive)) {
        const id = String(player.seat);
        options.push({ id, description: `呆瓜：公开选择${player.seat}号存活玩家`, targetSeats: [player.seat] });
        commands[id] = { type: 'publicClaim', claim: { type: 'custom', tag: 'klutz', text: id } };
      }
    }
    if (options.length) plans.push({ key, ability: ability.role, optionCommands: commands, deadlineAt: game.phaseDeadline,
      task: { kind: 'ability', options, allowSkip: ability.role !== 'klutz', ...(prompt ? { prompt } : {}) } });
  }
  return plans;
}

export function voteTask(game: NonNullable<SnapshotDto['game']>, nomination: { nominator: number; nominee: number }) {
  const self = game.self!;
  const own = game.players.find(player => player.seat === self.seat)!;
  const deadVoteAvailable = own.deadVoteAvailable === true;
  return {
    kind: 'vote' as const, nominator: nomination.nominator, nominee: nomination.nominee, isDead: !own.alive, deadVoteAvailable,
    ...(self.dayPolicy ? { maxVotes: self.dayPolicy.maxVotesPerNomination, consumeDeadVote: self.dayPolicy.consumeDeadVote } : {}),
    canRaise: (own.alive || deadVoteAvailable || self.dayPolicy?.consumeDeadVote === false) && game.butlerVote?.unlocked !== false,
  };
}

export function planPlayerActions(snapshot: SnapshotDto | undefined, ownDeathToday: boolean, now: number): ActionPlan[] {
  if (!running(snapshot)) return [];
  const { game } = snapshot;
  const { self } = game;
  const plans: ActionPlan[] = [];
  for (const decision of game.decisions) {
    if (decision.kind !== 'choose' || decision.ownerSeat !== self.seat || !decision.canAnswer || decision.delegated) continue;
    const { prompt, candidates, min, max } = decision;
    const origin = { ...(decision.grantedByOther ? { grantedByOther: true as const } : {}), ...(decision.group ? { group: decision.group } : {}) };
    let task: PlayerActionTask;
    switch (decision.type) {
      case 'chooseOption': task = { kind: 'ability', ...origin, prompt, options: (decision.options ?? []).map(option => ({ id: option.id, description: option.label })), allowSkip: false }; break;
      case 'chooseRole': task = { kind: 'chooseRole', ...origin, prompt, candidates: decision.roles, allowSkip: decision.allowNone }; break;
      case 'choosePlayer': task = { kind: 'choosePlayers', ...origin, prompt, candidates, min, max,
        ...(decision.requiredSeats ? { requiredSeats: [...decision.requiredSeats] } : {}),
        ...(decision.allowedCounts ? { allowedCounts: [...decision.allowedCounts] } : {}) }; break;
      case 'chooseAlignment': task = { kind: 'chooseAlignment', prompt, candidates: ['good', 'evil'] }; break;
      default: continue;
    }
    plans.push({ key: 'choice-' + decision.id, decisionId: decision.id, task, deadlineAt: decision.deadline });
  }
  const own = game.players.find(player => player.seat === self.seat);
  if (!own) return plans;
  if (game.phase === 'day' && ['chat', 'nominations', 'debate'].includes(game.dayStage ?? '')
    && own.alive && snapshot.setup.script?.roles.includes('alsaahir') && !self.usedDeclarationsToday?.includes('teamGuess')
    && !game.busy && !game.voting && !game.pendingDeclaration && !game.pendingDeclarationReview) {
    plans.push({ key: JSON.stringify(['teamGuess', game.dayNumber, self.seat]), ability: 'alsaahir', deadlineAt: game.phaseDeadline,
      task: { kind: 'teamGuess', candidates: game.players.map(player => player.seat), allowSkip: true,
        prompt: '戏法师：任何存活玩家均可公开伪装猜测当前全部爪牙与恶魔，含死者，按角色类型而非善恶阵营。一天一次完整提交，也可跳过；入口不代表拥有真实能力。' } });
  }
  const vote = game.voting;
  if (vote && game.dayStage === 'vote' && game.phase === 'day' && !vote.writePaused && !game.pendingDeclaration && !game.pendingDeclarationReview) {
    const index = vote.order.indexOf(self.seat);
    const deadlineAt = vote.deadline + (index - vote.cursor) * (snapshot.setup.times?.vote ?? 5) * 1000;
    if (index >= vote.cursor && deadlineAt > now) {
      plans.push({ key: 'vote-' + vote.id, voteId: vote.id, deadlineAt, task: voteTask(game, vote) });
    }
  }
  const nomination = game.pendingNomination;
  if (game.phase === 'day' && game.dayStage === 'debate' && nomination?.nominee === self.seat
    && snapshot.setup.script?.roles.includes('goblin')
    && !game.busy && !game.voting && !game.pendingDeclaration && !game.pendingDeclarationReview) {
    plans.push({ key: JSON.stringify(['goblin', game.dayNumber, nomination.nominator, nomination.nominee]),
      ability: 'goblin', deadlineAt: game.phaseDeadline,
      optionCommands: { claim: { type: 'publicClaim', claim: { type: 'custom', tag: 'goblin', text: '我是哥布林。' } } },
      task: { kind: 'ability', options: [{ id: 'claim', description: '公开声明：我是哥布林。' }], allowSkip: true,
        prompt: '哥布林：你当前被提名，可在投票开始前公开声明“我是哥布林”。任何角色均可假称，这不代表本席拥有真实能力；也可以跳过。' } });
  }
  if (!optionalWindow(game)) return plans;
  if (snapshot.setup.script?.roles.includes('damsel') && ['chat', 'nominations'].includes(game.dayStage ?? '')
    && !self.usedDeclarationsToday?.includes('damselGuess')) {
    const options = game.players.map(player => ({ id: String(player.seat), description: `以爪牙身份公开猜测${player.seat}号是落难少女`, targetSeats: [player.seat] }));
    const commands: Record<string, PlannedAbilityCommand> = Object.create(null);
    for (const player of game.players) commands[String(player.seat)] = { type: 'publicClaim', claim: {
      type: 'roleGuess', ability: 'damsel', guesses: [{ target: player.seat, role: 'damsel' }],
    } };
    plans.push({ key: JSON.stringify(['damsel-guess', game.dayNumber, self.seat]), ability: 'damsel', optionCommands: commands,
      deadlineAt: game.phaseDeadline, task: { kind: 'ability', options, allowSkip: true,
        prompt: '落难少女：剧本包含此角色，任何玩家可以公开表演爪牙猜测。只有真实爪牙的有效猜测触发能力，所有爪牙共享一次机会；入口不代表你是爪牙或落难少女实际在场。' } });
  }
  plans.push(...planDayAbilities(snapshot, own.alive));
  const role = self.role;
  const slayer = role === 'slayer' && own.alive && self.remaining === 1 && ['chat', 'nominations'].includes(game.dayStage ?? '');
  const moonchild = role === 'moonchild' && !own.alive && (ownDeathToday || (game.dawn?.day === game.dayNumber && game.dawn.deaths.includes(self.seat)))
    && ['chat', 'nominations', 'execution', 'complete'].includes(game.dayStage ?? '');
  if ((slayer || moonchild) && !self.usedDeclarationsToday?.includes(role)) {
    const options = game.players.filter(p => p.alive && p.seat !== self.seat).map(p => ({ id: String(p.seat), description: (slayer ? '猎手' : '月之子') + ' · ' + p.seat + '号', targetSeats: [p.seat] }));
    if (options.length) plans.push({ key: role + '-' + game.dayNumber, ability: role, deadlineAt: game.phaseDeadline,
      task: { kind: 'ability', options, allowSkip: slayer } });
  }
  if (role === 'gossip' && own.alive && ['chat', 'nominations'].includes(game.dayStage ?? '')
    && !self.usedDeclarationsToday?.includes('gossip')) {
    // 两种阵营命题都只由公开座位生成；选择哪条交给模型根据公开线索判断。
    const options = game.players.filter(player => player.seat !== self.seat).flatMap(player => [
      { id: `seat-${player.seat}-evil`, description: `${player.seat}号是邪恶阵营。`, targetSeats: [player.seat] },
      { id: `seat-${player.seat}-good`, description: `${player.seat}号是善良阵营。`, targetSeats: [player.seat] },
    ]);
    if (options.length) plans.push({ key: 'gossip-' + game.dayNumber, ability: 'gossip', deadlineAt: game.phaseDeadline,
      task: { kind: 'ability', options, allowSkip: true } });
  }
  if (game.dayStage === 'nominations' && !game.executionResolved && !game.executedToday) {
    const previous = game.nominations.filter(n => n.nominator === self.seat).length;
    const candidates = self.nominationCandidates ?? (own.alive && previous === 0
      ? game.players.filter(p => !game.nominations.some(n => n.nominee === p.seat)).map(p => p.seat) : []);
    if (candidates.length) plans.push({ key: 'nominate-' + game.dayNumber + (previous ? '-' + previous : ''), deadlineAt: game.phaseDeadline,
      task: { kind: 'nominate', candidates } });
  }
  return plans;
}

// An explicit exception for a perceived role with an execution-win condition.
const modelSelfVoteRoles = new Set(['goblin']);

/** Deterministic defaults use the acting seat's own voting permission and nomination. */
export function shortcutVoteAnswer(
  snapshot: SnapshotDto | undefined, plan: ActionPlan,
  timing: Pick<PlayerTiming, 'voteShortCircuitEarlyDeadVote' | 'voteEarlyDeadVoteMinAlive'> = playerTiming,
): PlayerActionAnswer | undefined {
  const { task } = plan;
  const game = snapshot?.game;
  const self = game?.self;
  if (task.kind !== 'vote' || !game || !self) return;
  const noVote = { kind: 'vote', raised: false, useDeadVote: false } as const;
  if (!task.canRaise) return noVote;
  if (modelSelfVoteRoles.has(self.role ?? '') && task.nominee === self.seat) return;
  if ((task.maxVotes ?? 1) > 1) return;
  if (task.nominator === self.seat) return { kind: 'vote', raised: true, useDeadVote: task.isDead && task.consumeDeadVote !== false };
  if (task.nominee === self.seat) return noVote;
  if (task.isDead && task.consumeDeadVote !== false && timing.voteShortCircuitEarlyDeadVote
    && game.players.filter(player => player.alive).length >= timing.voteEarlyDeadVoteMinAlive) return noVote;
  // Other seats’ raw hands neither bound their remaining votes nor disclose settlement weights.
  return undefined;
}

export function actionCommand(plan: ActionPlan, answer: PlayerActionAnswer, operationId: string): SeatActionCommand {
  switch (answer.kind) {
    case 'teamGuess': {
      if (plan.task.kind !== 'teamGuess') throw new Error('Invalid team guess task');
      const validated = parseDecisionAnswer(answer, plan.task);
      if (validated.kind !== 'teamGuess') throw new Error('Invalid team guess answer');
      return { type: 'publicClaim', intentId: operationId, claim: { type: 'teamGuess', guesses: validated.guesses } };
    }
    case 'choosePlayers': return { type: 'decision.answer', decisionId: plan.decisionId!, answer: [...answer.seats] };
    case 'chooseRole': return { type: 'decision.answer', decisionId: plan.decisionId!, answer: answer.roleId };
    case 'chooseAlignment': return { type: 'decision.answer', decisionId: plan.decisionId!, answer: answer.alignment };
    case 'nominate': return { type: 'nominate', nominee: answer.targetSeat };
    case 'vote': return { type: 'vote.set', voteId: plan.voteId!, raised: answer.raised, useDeadVote: answer.useDeadVote, ...(answer.votes === undefined ? {} : {votes: answer.votes}) };
    case 'ability': {
      if (plan.decisionId) {
        if (plan.task.kind !== 'ability') throw new Error('Invalid option task');
        const checked = parseDecisionAnswer(answer, plan.task);
        if (checked.kind !== 'ability') throw new Error('Invalid option answer');
        return { type: 'decision.answer', decisionId: plan.decisionId, answer: checked.optionId };
      }
      const option = plan.task.kind === 'ability' ? plan.task.options.find(option => option.id === answer.optionId) : undefined;
      if (!option || !plan.ability) throw new Error('Invalid ability option');
      if (plan.optionCommands) {
        const command = plan.optionCommands[option.id];
        if (!command) throw new Error('Invalid ability command');
        return { ...structuredClone(command), intentId: operationId };
      }
      if (plan.ability === 'gossip') return { type: 'publicClaim', claim: { type: 'custom', tag: 'gossip', text: option.description }, intentId: operationId };
      if (plan.ability === 'slayer' || plan.ability === 'moonchild') return { type: 'publicClaim', claim: { type: plan.ability, target: Number(option.id), intentId: operationId } };
      throw new Error('Missing formal ability command');
    }
    default: throw new Error('No player operation for this answer');
  }
}

const hostileFallbackRoles = new Set(['qiongqi', 'hundun', 'jianning', 'humeiniang', 'baojun', 'baojunlegacy', 'dianyuzhang', 'taotie', 'huapi', 'imp', 'poisoner', 'pukka', 'fanggu', 'no-dashii', 'vortox', 'vigormortis',
  'zombuul', 'shabaloth', 'po', 'assassin', 'godfather', 'witch', 'cerenovus', 'harpy']);
const carefulFallbackRoles = new Set(['jinyiwei', 'nichen', 'langzhong', 'yinluren', 'qianke', 'daoshi', 'fortuneteller', 'dreamer', 'chambermaid', 'seamstress', 'ravenkeeper', 'sage', 'snakecharmer', 'gambler',
  'monk', 'innkeeper', 'exorcist', 'butler', 'sailor', 'devilsadvocate', 'philosopher']);

/** Failure recovery only: rank authorized candidates without restricting a valid model decision. */
export function defaultAnswer(task: PlayerActionTask, context?: PlayerContext, random: () => number = Math.random): PlayerActionAnswer | undefined {
  const pick = <T>(values: readonly T[]): T | undefined => values.length ? values[randomIndex(values.length, random)] : undefined;
  switch (task.kind) {
    case 'teamGuess': return;
    case 'ability': {
      const option = task.allowSkip === false ? pick(task.options) : undefined;
      return option ? { kind: 'ability', optionId: option.id } : undefined;
    }
    case 'vote': return { kind: 'vote', raised: false, useDeadVote: false };
    case 'choosePlayers': {
      const candidates = [...new Set(task.candidates)];
      if (candidates.length < task.min || task.min > task.max) return;
      const hints = context ? new Map(buildActionCandidateHints(context, task).map(hint => [hint.seat, hint])) : undefined;
      const rank = (seat: number) => {
        if (!context) return 0;
        const hint = hints?.get(seat);
        const self = seat === context.self.seat;
        const dead = hint?.alive === false;
        if (hostileFallbackRoles.has(context.self.role ?? '')) return self ? 4 + Number(dead)
          : hint?.knownTeammate ? (dead ? 2 : 3) : Number(dead);
        if (carefulFallbackRoles.has(context.self.role ?? '')) {
          const previousNight = hint?.priorTargetDays?.includes(context.day) === true;
          return self ? 4 : Number(dead) * 2 + Number(previousNight);
        }
        return 0;
      };
      const seats = [...new Set(task.requiredSeats)];
      if (seats.length > task.min || seats.some(seat => !candidates.includes(seat))) return;
      for (const seat of seats) candidates.splice(candidates.indexOf(seat), 1);
      while (seats.length < task.min) {
        const best = Math.min(...candidates.map(rank));
        const seat = pick(candidates.filter(seat => rank(seat) === best))!;
        seats.push(seat);
        candidates.splice(candidates.indexOf(seat), 1);
      }
      return { kind: 'choosePlayers', seats };
    }
    case 'chooseRole': {
      const roleId = task.allowSkip ? null : pick(task.candidates);
      return roleId === undefined ? undefined : { kind: 'chooseRole', roleId };
    }
    case 'chooseAlignment': {
      const alignment = pick(task.candidates);
      return alignment ? { kind: 'chooseAlignment', alignment } : undefined;
    }
  }
}

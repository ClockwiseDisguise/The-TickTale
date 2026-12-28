import type { PersonaCard } from '@ticktale/content/personas';
import type { CardSnapshot } from '@ticktale/content/role-strategies';
import { roleCategoryNames } from '@ticktale/content/roles';
import { baseSetupComposition, STORYTELLER_SEAT } from '@ticktale/core';
import { buildActionCandidateHints } from './candidate-hints.js';
import { buildDynamicTurnContract, turnContractOutline } from './contract.js';
import { DecisionCandidateError } from './decision.js';
import { directSpeechStyle } from './style-director.js';
import {
  abilitySummary, excerpt, leanBoard, leanCourt, leanMemory, promptLimit, publicWindow,
  normalizeAbility, PlayerPromptOverflow, recentGroups, relevantAbilities, roleGuessMatrix, stableLedger,
} from './prompt-budget.js';
import { isCourtSpeech } from './task-policy.js';
import {
  extractOwnStatements, groupPlayerHistory, promptSpeaker, selectPrivateChatForPrompt, selectPublicChatForPrompt,
} from './history.js';
import type { PlayerActionTask, PlayerAlignment, PlayerContext, PlayerTask, PublicRoleCard } from './types.js';

export interface PlayerPromptText {
  readonly protocolVersion: string;
  readonly contentVersion: string;
  readonly digest: string;
  readonly shared: Readonly<{
    common: string;
    output: string;
    repair: string;
    alignments: Readonly<Record<PlayerAlignment | 'unknown', string>>;
  }>;
  readonly speech: Readonly<{ guide: string }>;
  readonly action: Readonly<{
    commonRules: string;
    tasks: Readonly<Record<PlayerActionTask['kind'], string>>;
  }>;
}

export interface PlayerContent {
  readonly prompts: PlayerPromptText;
  readonly strategies: CardSnapshot<string>;
  readonly roleActions: CardSnapshot<string>;
  readonly personas: CardSnapshot<PersonaCard>;
  readonly rulesSource: Readonly<{ version: string; digest: string }>;
}

export interface FixedPrompt {
  readonly version: string;
  readonly key: string;
  readonly system: string;
  readonly alignmentGuide: string;
  readonly scriptRoleIds: readonly string[];
  readonly scriptRoles: readonly PublicRoleCard[];
  readonly roleStrategies: Readonly<{
    own: Readonly<{ roleId: string | null; text: string }>;
    bluff: Readonly<{ roleId: string; text: string }> | null;
  }>;
}

export function buildFixedPrompt(content: PlayerContent, input: {
  readonly perceivedRole: string | null;
  readonly perceivedAlignment: PlayerAlignment | null;
  readonly bluffRoleId: string | null;
  readonly scriptRoleIds: readonly string[];
  readonly scriptRoles: readonly PublicRoleCard[];
  readonly playerCount: number;
}): FixedPrompt {
  const { prompts, strategies, personas, roleActions, rulesSource } = content;
  const { perceivedRole, perceivedAlignment } = input;
  const strategyId = perceivedRole ?? 'unknown';
  if (perceivedRole === 'unknown' || !Object.hasOwn(strategies.cards, strategyId)) {
    throw Error('Invalid perceived role strategy: role-strategies/' + strategyId + '.md');
  }
  const scriptRoles = input.scriptRoles.map(({ id, name, ability, category }) => ({
    id, name, category,
    ability: normalizeAbility(ability),
  }));
  const scriptRoleIds = [...input.scriptRoleIds];
  const scriptIds = new Set(scriptRoleIds);
  const cardIds = new Set(scriptRoles.map(role => role.id));
  if (scriptIds.size !== scriptRoleIds.length || cardIds.size !== scriptRoles.length) throw Error('Duplicate public script role ID');
  for (const id of cardIds) if (!scriptIds.has(id)) throw Error('Public role card is outside the script: ' + id);
  const bluffRoleId = input.bluffRoleId === perceivedRole ? null : input.bluffRoleId;
  let bluff: { roleId: string; text: string } | null = null;
  if (bluffRoleId !== null) {
    if (!scriptIds.has(bluffRoleId)) throw Error('Invalid bluff role outside public script: ' + bluffRoleId);
    if (!Object.hasOwn(strategies.cards, bluffRoleId)) {
      throw Error('Missing bluff role strategy: role-strategies/' + bluffRoleId + '.md');
    }
    bluff = { roleId: bluffRoleId, text: strategies.cards[bluffRoleId]! };
  }
  const roleStrategies = Object.freeze({
    own: Object.freeze({ roleId: perceivedRole, text: strategies.cards[strategyId]! }),
    bluff: bluff && Object.freeze(bluff),
  });
  const standardSetup = baseSetupComposition(input.playerCount);
  const version = prompts.protocolVersion;
  const key = JSON.stringify([
    version, prompts.contentVersion, prompts.digest, strategies.version, strategies.digest, personas.version, personas.digest,
    roleActions.version, roleActions.digest,
    rulesSource.version, rulesSource.digest, perceivedRole, perceivedAlignment, bluffRoleId, scriptRoleIds, scriptRoles, standardSetup,
  ]);
  const byId = new Map(scriptRoles.map(role => [role.id, role]));
  const scriptRolesIndex = scriptRoleIds.map(id => {
    const role = byId.get(id);
    if (!role) return id + ':未知';
    const kind = role.category ? '(' + (roleCategoryNames[role.category]) + ')' : '';
    return id + ':' + role.name + kind + ' ' + abilitySummary(role);
  });
  const system = [
    '## 规则与认知边界', prompts.shared.common,
    '## 行动通则', prompts.action.commonRules,
    '## 本局公开剧本', JSON.stringify({ scriptRolesIndex, standardSetup }),
    '## 输出规范与工作流', turnContractOutline, prompts.shared.output,
  ].join('\n\n');
  const alignmentGuide = prompts.shared.alignments[perceivedAlignment ?? 'unknown'];
  return Object.freeze({ version, key, system, alignmentGuide, scriptRoleIds: Object.freeze(scriptRoleIds),
    scriptRoles: Object.freeze(scriptRoles.map(row => Object.freeze(row))), roleStrategies });
}

export function buildPlayerMessages(
  content: PlayerContent, fixed: FixedPrompt, context: PlayerContext, task: PlayerTask,
  options?: { readonly onStyle?: (angle: string) => void; readonly repair?: boolean; readonly repairReason?: string | DecisionCandidateError },
): readonly [{ role: 'system'; content: string }, { role: 'user'; content: string }] {
  const {
    day, phase, dayStage, dayPolicy, butlerVote, self, board, dayCourt, publicLedger,
    publicChat, currentCourtSpeeches, privateChat, information, actions, memory, strategy, persona,
  } = context;
  const minChatDay = day >= 3 ? day - 1 : 0;
  const card = content.personas.cards[persona.cardId];
  if (!card) throw Error('Missing persona card: personas/' + persona.cardId + '.json');
  const { shared, action } = content.prompts;
  const isSpeech = task.kind === 'speech';
  const includePublicChat = isSpeech || task.kind === 'nominate';
  const includeOwnStatements = isSpeech || task.kind === 'vote' || task.kind === 'nominate';
  const style = isSpeech ? directSpeechStyle(context, task, card, fixed.scriptRoleIds) : undefined;
  if (style) options?.onStyle?.(style.angle);
  const matrix = roleGuessMatrix(task);
  const promptTask = isSpeech
    ? { ...task, recentAngles: undefined, ...(task.channel === 'direct' && { to: promptSpeaker(task.to) }) }
    : matrix ? { ...task, options: matrix } : task;
  const seats = board.map(seat => seat.seat);
  const ineligibleSeats = task.kind === 'nominate' ? seats.filter(seat => !task.candidates.includes(seat)) : [];
  const repairReason = options?.repair ? options.repairReason : undefined;
  let diagnostic: string | undefined;
  if (repairReason instanceof DecisionCandidateError) diagnostic = repairReason.message;
  else if (typeof repairReason === 'string') {
    diagnostic = [...repairReason.replace(/[\s\u0085]+/gu, ' ').trim()].slice(0, 160).join('');
  }
  const repair = diagnostic ? `${shared.repair}\n校验错误：${diagnostic}` : shared.repair;
  const shortRepair = repairReason instanceof DecisionCandidateError && task.kind === 'ability'
    ? shared.repair + '\n校验错误：optionId 不合法，严格从 task.options 按 contract 返回。' : repair;
  const { id: _id, name: _name, nickname: _nickname, ...traits } = card;
  const maxBubbles = isCourtSpeech(task) ? 1 : card.maxBubbles;
  const granted = (task.kind === 'choosePlayers' || task.kind === 'chooseRole') && task.grantedByOther;
  const roleAction = !isSpeech && task.kind !== 'teamGuess' && !granted && self.role !== null && Object.hasOwn(content.roleActions.cards, self.role)
    ? { roleId: self.role, text: content.roleActions.cards[self.role]! } : undefined;
  const candidateHints = task.kind === 'choosePlayers' || task.kind === 'ability' ? buildActionCandidateHints(context, task) : [];
  const hintsWithoutBoard = candidateHints.flatMap(({ seat, alive: _alive, ...extra }) =>
    Object.keys(extra).length ? [{ seat, ...extra }] : []);
  const personaPayload = isSpeech
    ? { ...traits, maxBubbles }
    : undefined;
  const pushStale = strategy.push !== null && (
    (strategy.push.day !== undefined && strategy.push.day < day)
    || board.find(row => row.seat === strategy.push!.target)?.alive === false
    || dayCourt?.onBlock === strategy.push.target
  );
  const strategyPayload = pushStale && strategy.push !== null
    ? { ...strategy, push: { ...strategy.push, stale: true as const } }
    : strategy;
  const thinkingBudgetHint = isSpeech && day >= 3 ? '第 3 天及以后只更新有变化的判断，优先完成 JSON。' : undefined;
  const endgame = self.alignment === 'good' && (dayCourt?.aliveCount ?? board.filter(s => s.alive).length) <= 5;
  const storytellerVote = task.kind === 'nominate' && task.candidates.includes(STORYTELLER_SEAT)
    || task.kind === 'vote' && task.nominee === STORYTELLER_SEAT
    || dayCourt?.active?.nominee === STORYTELLER_SEAT || dayCourt?.onBlock === STORYTELLER_SEAT
    || dayCourt?.rounds.some(row => row.nominee === STORYTELLER_SEAT)
    || publicLedger.yesterdayNominations?.some(row => row.nominee === STORYTELLER_SEAT);
  const taskGuide = (isSpeech ? content.prompts.speech.guide : action.tasks[task.kind])
    + (storytellerVote ? '\n提名和投票中的 0 表示说书人。发言时称“说书人”。处决说书人决定胜负，能提名不代表相关角色在场。' : '')
    + (endgame ? '\n残局用排除法锁定最可能的1~2条恶魔世界线，集中票型，别分散处决机会。' : '');
  const compactOptions = task.kind === 'ability' && !matrix && task.options.length >= 8;
  // Some long menus use the literal option text as the answer.
  const literalOptions = compactOptions && task.options.every(o => o.id === o.description && !o.targetSeats?.length);
  const contract = matrix || compactOptions
    ? { allowMemory: false, priorBluffRole: strategy.bluff?.roleId ?? null,
      answer: { oneOf: [{ kind: 'ability', optionId: matrix ? '按 task.options 组合' : literalOptions ? '原样返回 task.options 中的一个字符串' : 'task.options 每行按 [id,说明,目标座位] 排列，返回首列 id' },
        ...('allowSkip' in task && task.allowSkip ? [{ kind: 'skip' }] : [])] } }
    : buildDynamicTurnContract(task, context, maxBubbles);

  // Today's new public events cannot change the common history in front of chat.
  const today = publicLedger.days.find(row => row.day === day);
  const todayEvents = today && (today.revivals || today.executed || today.publicEvents)
    ? { revivals: today.revivals, executed: today.executed, publicEvents: today.publicEvents } : undefined;
  const ledger = stableLedger(context);
  const publicBoard = leanBoard(context, false);
  const chat = publicWindow(includePublicChat ? selectPublicChatForPrompt(publicChat, day) : [],
    Math.max(400, 4_500 - fixed.system.length - JSON.stringify(ledger).length));
  const privateGroups = selectPrivateChatForPrompt(privateChat, day);
  const own = includeOwnStatements ? extractOwnStatements(publicChat, privateChat, self.seat, minChatDay) : undefined;
  const abilities = relevantAbilities(fixed.scriptRoles, context, task);
  const operationGroups = groupPlayerHistory(actions.map(entry => ({ ...entry, actor: 'me' })));
  const infoGroups = groupPlayerHistory(information);
  const limit = promptLimit(task);
  let withinLimit: string | undefined;
  let smallest = Infinity;

  // Never truncate serialized JSON or answer choices. Keep the same public prefix
  // while paying for current facts and instructions before older, subjective detail.
  // A late ghost vote can run out of space even after folding history. Prefer dropping the
  // static role action tip to dropping a receipt, an alert or the ballot's legal constraints.
  for (let level = 0; level <= (task.kind === 'vote' ? 5 : 4); level++) {
    const compact = level >= 1, tight = level >= 2, minimal = level >= 3, last = level >= 4;
    const ballotOnly = level === 5;
    const keyAbilities = abilities.slice(0, last ? 0 : minimal ? 1 : tight ? 2 : 5);
    const hints = tight ? hintsWithoutBoard : candidateHints;
    const user = JSON.stringify({
      publicLedger: ledger,
      publicChat: includePublicChat ? chat.shared : undefined,
      // Extend the same-state prefix without moving mutable facts into the append-only ledger/chat.
      day, phase, dayStage, board: minimal ? leanBoard(context, true) : publicBoard,
      todayEvents,
      ...(chat.overflow.length && { recentPublicChat: recentGroups(chat.overflow,
        last ? 1 : minimal ? 2 : tight ? 5 : compact ? 12 : 28, tight ? 64 : 120) }),
      ...(task.kind === 'vote' && currentCourtSpeeches?.length && {
        currentCourtSpeeches: currentCourtSpeeches.slice(-4).map(row =>
          ({ from: promptSpeaker(row.from), text: excerpt(row.text, minimal ? 72 : 300) })),
      }),
      // active.myOrderIndex, remainingVotersAfterMe and restricted ballots are seat-specific.
      self, alignmentGuide: fixed.alignmentGuide,
      ...(keyAbilities.length && { keyAbilities }),
      dayCourt: tight ? leanCourt(dayCourt) : dayCourt,
      dayPolicy, butlerVote,
      information: tight ? recentGroups(infoGroups, last ? 1 : minimal ? 3 : 6, minimal ? 120 : 300) : infoGroups,
      ...(isSpeech ? { roleStrategies: !tight ? fixed.roleStrategies : {
        own: { roleId: self.role, text: excerpt(fixed.roleStrategies.own.text, minimal ? 100 : 220) },
        bluff: fixed.roleStrategies.bluff && { roleId: fixed.roleStrategies.bluff.roleId,
          text: excerpt(fixed.roleStrategies.bluff.text, minimal ? 80 : 180) },
      } } : { roleAction: ballotOnly ? undefined : roleAction && tight
        ? { ...roleAction, text: excerpt(roleAction.text, minimal ? 100 : 200) } : roleAction }),
      actions: compact ? recentGroups(operationGroups, last ? 0 : minimal ? 1 : tight ? 2 : 5, 100) : operationGroups,
      privateChat: compact ? recentGroups(privateGroups, last && !isSpeech ? 0 : minimal ? 1 : tight ? 3 : 8, 120) : privateGroups,
      myPastStatements: compact ? undefined : own,
      memory: tight ? leanMemory(context, task, minimal) : memory,
      strategy: strategyPayload, persona: personaPayload,
      taskGuide, styleCue: style?.styleCue, avoidOpeningPrefixes: style?.avoidOpeningPrefixes,
      task: {
        ...promptTask,
        ...(compactOptions && { options: literalOptions ? task.options.map(o => o.id) : task.options.map(o => [o.id, o.description, o.targetSeats ?? []]) }),
        ...(hints.length > 0 && { candidateHints: hints }),
        ...(ineligibleSeats.length > 0 && { ineligibleSeats }),
        thinkingBudgetHint,
      },
      contract,
      ...(!isSpeech && options?.repair && { repair: ballotOnly ? shared.repair : tight ? shortRepair : repair }),
    });
    const size = fixed.system.length + user.length;
    smallest = Math.min(size, smallest);
    if (size <= limit) {
      withinLimit ??= user;
      if (!isSpeech || size <= 9_500) { withinLimit = user; break; }
    }
  }
  if (!withinLimit) throw new PlayerPromptOverflow(smallest, limit);
  return [{ role: 'system', content: fixed.system }, { role: 'user', content: withinLimit }];
}

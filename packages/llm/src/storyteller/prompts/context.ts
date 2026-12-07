import { gameInformationSchema, journalEventSchema, type GrimoireSeat, type PendingStorytellerInformation,
  type StorytellerContextSnapshot, type StorytellerQuestion } from '@ticktale/core';
import { buildPromptHistory, type PromptHistory, type PromptHistoryEntry } from './history.js';
import { buildPastOutcomes, buildPublicFacts, buildPublicStatements, projectPublicStatement, type EvidenceCoverage, type PromptStatements } from './evidence.js';
export type { StorytellerContextSnapshot } from '@ticktale/core';

export type PromptScriptRole = StorytellerContextSnapshot['scriptRoles'][number];

export interface StorytellerBalanceSummary {
  readonly aliveTotal: number;
  readonly aliveGood: number;
  readonly aliveEvil: number;
  readonly demonAlive: boolean;
  readonly deadVotesRemaining: number;
  readonly day: number;
  readonly executedCount: number;
  readonly finalThreeApproaching: boolean;
}

export interface FullRuleKnowledge {
  readonly version: string;
  readonly sections: readonly {
    readonly roleId: string;
    readonly section: 'ability' | 'operation' | 'rules';
    readonly title: string;
    readonly text: string;
    readonly sourceRevision?: number;
    readonly paragraphIds: readonly string[];
  }[];
}

/**
 * 可选的对局上下文。当前由调用方决定是否提供；server 接线不在提示词层内完成。
 * 所有字段都会经过白名单投影，不能直接传入引擎对象。
 */
export interface StorytellerPromptContext {
  /** Stable engine decision identity for candidate ordering; never serialized into model input. */
  readonly decisionId?: string;
  readonly balanceSummary?: StorytellerBalanceSummary;
  /** Host-selected director cards and their pinned content revision; only the guide text is rendered. */
  readonly directorGuides?: { readonly contentDigest: string; readonly cards: Readonly<Record<string, string>> };
  readonly ruleKnowledge?: FullRuleKnowledge;
  readonly gameId?: string;
  readonly phase?: 'setup' | 'night' | 'day';
  readonly night?: number;
  readonly day?: number;
  readonly players?: readonly (GrimoireSeat & { readonly publicAlive?: boolean })[];
  readonly scriptRoles?: readonly PromptScriptRole[];
  readonly script?: StorytellerContextSnapshot['script'];
  readonly knownIdentities?: StorytellerContextSnapshot['knownIdentities'];
  readonly publicStatements?: PromptStatements;
  readonly pastOutcomes?: readonly PromptHistoryEntry[];
  readonly evidenceCoverage?: { readonly publicFacts: EvidenceCoverage; readonly pastOutcomes: EvidenceCoverage };
  readonly publicFacts?: readonly string[];
  readonly pendingNomination?: { readonly nominator: number; readonly nominee: number };
  readonly pendingExecution?: number | null;
  readonly history?: PromptHistory;
  readonly ongoingChoices?: readonly PromptHistoryEntry[];
  readonly pendingInformation?: readonly PendingStorytellerInformation[];
}

export function buildStorytellerContext(snapshot: StorytellerContextSnapshot, question: StorytellerQuestion,
  options: { readonly historyMaxChars?: number } = {}): StorytellerPromptContext {
  const history = buildPromptHistory(snapshot, question, options.historyMaxChars);
  const publicFacts = buildPublicFacts(snapshot);
  const pastOutcomes = buildPastOutcomes(snapshot, question);
  // Keep setup choices and currently active protection/master selections outside history clipping.
  const persistent = new Map<string, PromptHistoryEntry>();
  for (const entry of snapshot.journal) {
    const event = entry.event;
    if (event.type === 'setup.applied') persistent.set(`setup:${entry.actorSeat ?? 'unknown'}:${event.role}:${event.abilityKey}:${event.rule}`, {
      seq: entry.seq, day: entry.day, phase: entry.phase, delivery: 'truth', event: journalEventSchema.parse(event),
      ...(entry.actorSeat === undefined ? {} : {actorSeat: entry.actorSeat}),
      ...(entry.actionId ? { actionId: entry.actionId } : {}),
    });
    if (event.type === 'privateState.changed') {
      const key = `private:${event.ownerSeat}:${event.role}:${event.key}`;
      if (event.state === 'ended') persistent.delete(key);
      else persistent.set(key, { seq: entry.seq, day: entry.day, phase: entry.phase, delivery: 'truth', event: journalEventSchema.parse(event),
        ...(entry.actionId ? { actionId: entry.actionId } : {}) });
    }
  }
  return {
    gameId: snapshot.gameId, phase: snapshot.phase, day: snapshot.day, night: snapshot.day + 1,
    balanceSummary: summarizeBalance(snapshot),
    players: snapshot.players, scriptRoles: snapshot.scriptRoles, history, ongoingChoices: [...persistent.values()],
    ...(snapshot.script ? {script: snapshot.script} : {}),
    ...(snapshot.knownIdentities ? {knownIdentities: snapshot.knownIdentities} : {}),
    publicFacts: publicFacts.entries, publicStatements: buildPublicStatements(snapshot, question),
    pastOutcomes: pastOutcomes.entries,
    evidenceCoverage: {publicFacts: publicFacts.coverage, pastOutcomes: pastOutcomes.coverage},
    ...(snapshot.pendingInformation ? { pendingInformation: snapshot.pendingInformation.map(projectPendingInformation) } : {}),
    ...(snapshot.pendingNomination ? { pendingNomination: snapshot.pendingNomination } : {}),
    ...(snapshot.pendingExecution === undefined ? {} : { pendingExecution: snapshot.pendingExecution }),
  };
}

function summarizeBalance(snapshot: StorytellerContextSnapshot): StorytellerBalanceSummary {
  const alive = snapshot.players.filter(player => player.alive);
  const demons = new Set(snapshot.scriptRoles.filter(role => role.team === 'demon').map(role => role.id));
  return {
    aliveTotal: alive.length, aliveGood: alive.filter(player => player.alignment === 'good').length,
    aliveEvil: alive.filter(player => player.alignment === 'evil').length, demonAlive: alive.some(player => player.role !== null && demons.has(player.role)),
    deadVotesRemaining: snapshot.deadVotesRemaining ?? snapshot.players.filter(player => !player.alive && player.deadVoteAvailable).length,
    day: snapshot.day, executedCount: snapshot.journal.filter(entry => entry.event.type === 'execution.resolved').length,
    finalThreeApproaching: alive.length <= 4,
  };
}

function projectPendingInformation(info: PendingStorytellerInformation): PendingStorytellerInformation {
  return { recipientSeat: info.recipientSeat, day: info.day, phase: info.phase, delivery: 'pending',
    ...(info.actionId === undefined ? {} : { actionId: info.actionId }), actualMessage: gameInformationSchema.parse(info.actualMessage) };
}

function projectHistoryEntry(entry: PromptHistoryEntry): Record<string, unknown> {
  return { seq: entry.seq, day: entry.day, phase: entry.phase, delivery: entry.delivery,
    ...(entry.actorSeat === undefined ? {} : { actorSeat: entry.actorSeat }),
    ...(entry.actionId === undefined ? {} : { actionId: entry.actionId }),
    ...(entry.interpretation === undefined ? {} : { interpretation: entry.interpretation }),
    event: journalEventSchema.parse(entry.event) };
}

function projectRuleKnowledge(knowledge: FullRuleKnowledge): FullRuleKnowledge {
  if (knowledge === null || typeof knowledge !== 'object' || 'packets' in knowledge
    || typeof knowledge.version !== 'string' || !knowledge.version.trim()
    || !Array.isArray(knowledge.sections) || !knowledge.sections.length) {
    throw new Error('缺少完整主持规则资料');
  }
  const sections = knowledge.sections.map((entry: FullRuleKnowledge['sections'][number]) => {
    if (entry === null || typeof entry !== 'object') throw new Error('主持规则章节无效');
    const { roleId, section, title, text, sourceRevision, paragraphIds } = entry;
    if (typeof roleId !== 'string' || !roleId.trim()
      || (section !== 'ability' && section !== 'operation' && section !== 'rules')
      || typeof title !== 'string' || !title.trim() || typeof text !== 'string' || !text.trim()
      || (sourceRevision !== undefined && !Number.isFinite(sourceRevision))
      || !Array.isArray(paragraphIds) || paragraphIds.length === 0 || !paragraphIds.every(id => typeof id === 'string' && id.trim())) {
      throw new Error('主持规则章节无效');
    }
    return { roleId, section, title, text, paragraphIds: [...paragraphIds],
      ...(sourceRevision === undefined ? {} : { sourceRevision }) };
  });
  return { version: knowledge.version, sections };
}

/** Whitelist at the final prompt boundary, including nested history metadata. */
export function projectPromptContext(context?: StorytellerPromptContext): Record<string, unknown> | undefined {
  if (!context) return undefined;
  const data: Record<string, unknown> = {};
  if (context.balanceSummary) {
    const { aliveTotal, aliveGood, aliveEvil, demonAlive, deadVotesRemaining, day, executedCount, finalThreeApproaching } = context.balanceSummary;
    data.balanceSummary = { aliveTotal, aliveGood, aliveEvil, demonAlive, deadVotesRemaining, day, executedCount, finalThreeApproaching };
  }
  if (context.ruleKnowledge !== undefined) data.ruleKnowledge = projectRuleKnowledge(context.ruleKnowledge);
  for (const key of ['gameId', 'phase', 'night', 'day', 'pendingExecution'] as const) {
    if (context[key] !== undefined) data[key] = context[key];
  }
  if (context.players) data.players = context.players.map(player => ({ seat: player.seat, role: player.role,
    alignment: player.alignment, alive: player.alive, drunk: player.drunk, poisoned: player.poisoned,
    perceivedRole: player.perceivedRole, deadVoteAvailable: player.deadVoteAvailable,
    ...(player.publicAlive === undefined ? {} : { publicAlive: player.publicAlive }) }));
  if (context.scriptRoles) data.scriptRoles = context.scriptRoles.map(role => ({ id: role.id,
    ...(role.name === undefined ? {} : { name: role.name }), ...(role.team === undefined ? {} : { team: role.team }) }));
  if (context.publicFacts) data.publicFacts = [...context.publicFacts];
  if (context.script) data.script = { id: context.script.id, name: context.script.name,
    minPlayers: context.script.minPlayers, maxPlayers: context.script.maxPlayers };
  if (context.knownIdentities) data.knownIdentities = context.knownIdentities.map(identity => ({seat: identity.seat,
    role: identity.role, alignment: identity.alignment}));
  if (context.pastOutcomes) data.pastOutcomes = context.pastOutcomes.map(projectHistoryEntry);
  if (context.evidenceCoverage) data.evidenceCoverage = Object.fromEntries(
    (['publicFacts', 'pastOutcomes'] as const).map(key => [key, {total: context.evidenceCoverage![key].total,
      included: context.evidenceCoverage![key].included, omitted: context.evidenceCoverage![key].omitted}]));
  if (context.publicStatements) data.publicStatements = { coverage: {...context.publicStatements.coverage},
    entries: context.publicStatements.entries.map(projectPublicStatement) };
  if (context.pendingNomination) data.pendingNomination = { nominator: context.pendingNomination.nominator, nominee: context.pendingNomination.nominee };
  if (context.ongoingChoices) data.ongoingChoices = context.ongoingChoices.map(projectHistoryEntry);
  if (context.pendingInformation) data.pendingInformation = context.pendingInformation.map(projectPendingInformation);
  if (context.history) {
    const { coverage } = context.history;
    data.history = { coverage: { firstSeq: coverage.firstSeq, lastSeq: coverage.lastSeq,
      firstDay: coverage.firstDay, lastDay: coverage.lastDay, totalEvents: coverage.totalEvents,
      includedEvents: coverage.includedEvents, omittedEvents: coverage.omittedEvents, truncated: coverage.truncated },
    days: context.history.days.map(day => ({ fromDay: day.fromDay, throughDay: day.throughDay,
      firstSeq: day.firstSeq, lastSeq: day.lastSeq, eventCount: day.eventCount,
      counts: Object.fromEntries(Object.entries(day.counts).filter(([key, count]) =>
        journalEventSchema.options.some(option => option.shape.type.value === key) && typeof count === 'number')) })),
    entries: context.history.entries.map(projectHistoryEntry) };
  }
  return Object.keys(data).length ? data : undefined;
}

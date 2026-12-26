import type { AccountId, Storyteller, StorytellerQuestion } from '@ticktale/core';
import { createOfficialRegistry } from '@ticktale/characters';
import { KNOWLEDGE_VERSION, readFull } from '@ticktale/content/knowledge/full';
import { loadStorytellerRoles, type CardSnapshot } from '@ticktale/content/storyteller-roles';
import { publicRoleAssetId, publicRoleDescription } from '@ticktale/content/roles';
import { buildStorytellerContext, createLlmStoryteller,
  type FullRuleKnowledge, type LlmStorytellerOptions, type StorytellerPromptContext } from '@ticktale/llm';
import type { StorytellerContextSnapshot } from '@ticktale/room';
import type { AccountServices } from '../accounts/services.js';
import type { Logger } from '../../infrastructure/logger.js';
import { createOwnerAiCredentials } from '../ai-player/runtime/owner-ai-credentials.js';

export interface RoomLlmStorytellerOptions extends Pick<LlmStorytellerOptions,
  'fetch' | 'onCall' | 'onRequest' | 'signal' | 'now' | 'onTrace' | 'traceRequestId' | 'timeoutMs' | 'thinkingTimeoutMs' | 'totalBudgetMs'> {
  readonly services: AccountServices;
  readonly ownerId: AccountId;
  readonly aiSeatCount?: number;
  readonly trackSettlement?: (work: Promise<void>) => void;
  readonly logger?: Pick<Logger, 'error'>;
  readonly knowledgeVersion?: string;
  readonly registeredRoleIds?: readonly string[];
  readonly getSnapshot: (question: StorytellerQuestion) => StorytellerContextSnapshot | undefined;
}

export function createRoomLlmStoryteller(options: RoomLlmStorytellerOptions): Storyteller {
  // Retain the first authorized snapshot even when loading its context fails.
  const snapshots = new WeakMap<StorytellerQuestion, { snapshot: StorytellerContextSnapshot; decisionId?: string }>();
  const contexts = new WeakMap<StorytellerQuestion, Promise<StorytellerPromptContext>>();
  const version = options.knowledgeVersion ?? KNOWLEDGE_VERSION;
  let directors: Promise<CardSnapshot<string>> | undefined;
  function directorCards() {
    directors ??= loadStorytellerRoles((options.registeredRoleIds ?? officialRoleIds()).map(publicRoleAssetId)).catch(error => {
      directors = undefined;
      throw error;
    });
    return directors;
  }
  const ownerCreds = createOwnerAiCredentials({
    services: options.services,
    ownerId: options.ownerId,
    aiSeatCount: options.aiSeatCount, trackSettlement: options.trackSettlement,
    fetch: options.fetch, logger: options.logger,
  });
  const storyteller = createLlmStoryteller({
    fetch: ownerCreds.fetch,
    onCall: options.onCall, onTrace: options.onTrace, traceRequestId: options.traceRequestId,
    onRequest: ownerCreds.wrapOnRequest(options.onRequest),
    signal: options.signal,
    now: options.now,
    timeoutMs: options.timeoutMs,
    thinkingTimeoutMs: options.thinkingTimeoutMs,
    totalBudgetMs: options.totalBudgetMs,
    loadCredentials: ownerCreds.loadCredentials,
    context: (question, decisionId) => {
      const existing = contexts.get(question);
      if (existing) return existing;
      let pinned = snapshots.get(question);
      if (!pinned) {
        const authorized = options.getSnapshot(question);
        if (!authorized) throw new Error('主持工作快照不可用');
        pinned = { snapshot: structuredClone(authorized), decisionId };
        snapshots.set(question, pinned);
      }
      const context = loadRoomStorytellerContext(pinned.snapshot, question, version, directorCards(), pinned.decisionId).catch(error => {
        contexts.delete(question);
        throw error;
      });
      contexts.set(question, context);
      return context;
    },
  });
  const decide = (question: StorytellerQuestion) => ownerCreds.run(() => storyteller.decide(question));
  return { decide: decide as Storyteller['decide'] };
}

const officialRoleIds = () => createOfficialRegistry().all().map(role => role.id);

export async function loadRoomStorytellerContext(snapshot: StorytellerContextSnapshot, question: StorytellerQuestion,
  version = KNOWLEDGE_VERSION, directors = loadStorytellerRoles(officialRoleIds().map(publicRoleAssetId)), decisionId?: string): Promise<StorytellerPromptContext> {
  const system = question.systemId === undefined ? undefined
    : createOfficialRegistry().systemAbilities?.find(ability => ability.id === question.systemId);
  if (question.systemId !== undefined && (!system || question.roleId !== system.id)) throw new Error('未知系统信息来源');
  const roleIds = [...new Set([system ? undefined : question.roleId, question.registrationQuery?.abilityRole])]
    .filter((roleId): roleId is string => roleId !== undefined);
  const [cards, sectionsByRole] = await Promise.all([directors, Promise.all(roleIds.map(roleId => loadRoleSections(version, roleId)))]);
  if (cards.rulesSource.version !== version) throw new Error(`主持规则版本与导演卡来源不一致：${version} / ${cards.rulesSource.version}`);
  const sections = sectionsByRole.flat();
  const selected = Object.fromEntries(roleIds.filter(roleId => Object.hasOwn(cards.cards, publicRoleAssetId(roleId))).map(roleId => [roleId, cards.cards[publicRoleAssetId(roleId)]!]));
  return { ...buildStorytellerContext(snapshot, question),
    ...(decisionId ? { decisionId } : {}),
    directorGuides: { contentDigest: cards.digest, cards: selected },
    ...(sections.length ? { ruleKnowledge: { version, sections } } : {}) };
}

type RuleSection = FullRuleKnowledge['sections'][number];

async function loadRoleSections(version: string, roleId: string): Promise<RuleSection[]> {
  const sourceRole = publicRoleDescription(roleId);
  const missing = () => new Error(`缺少完整主持规则资料：${roleId}（${version}）`);
  if (!sourceRole) throw missing();
  const [ability, rules] = await Promise.all([
    readFull(version, sourceRole.id, 'ability'),
    readFull(version, sourceRole.id, 'rules'),
  ]);
  if (!ability || ability.status !== 'available') throw missing();
  const abilitySection = ruleSection(roleId, 'ability', ability.title, ability.paragraphs, ability.source.revisionId);
  if (!abilitySection.text.trim()) throw missing();

  const sections = [abilitySection];
  if (rules?.status === 'available' && rules.paragraphs.some(paragraph => paragraph.text.trim())) {
    // The unified role source keeps a single rule section: 运作方式 where the wiki has it,
    // otherwise 规则细节.
    const section = rules.title === '运作方式' ? 'operation' : 'rules';
    sections.push(ruleSection(roleId, section, rules.title, rules.paragraphs, rules.source.revisionId));
  }
  return sections;
}

function ruleSection(roleId: string, section: RuleSection['section'], title: string,
  paragraphs: readonly { id: string; text: string }[], sourceRevision?: number): RuleSection {
  return { roleId, section, title, text: paragraphs.map(paragraph => paragraph.text).join('\n\n'),
    ...(sourceRevision === undefined ? {} : { sourceRevision }), paragraphIds: paragraphs.map(paragraph => paragraph.id) };
}

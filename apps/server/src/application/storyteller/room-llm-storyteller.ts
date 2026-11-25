import type { AccountId, Storyteller, StorytellerQuestion } from '@ticktale/core';
import { KNOWLEDGE_VERSION, readFull, readRoleArticle } from '@ticktale/content/knowledge/full';
import { publicRoleDescription } from '@ticktale/content/roles';
import { buildStorytellerContext, createLlmStoryteller,
  type FullRuleKnowledge, type LlmStorytellerOptions, type StorytellerPromptContext } from '@ticktale/llm';
import type { StorytellerContextSnapshot } from '@ticktale/room';
import type { AccountServices } from '../accounts/services.js';

export interface RoomLlmStorytellerOptions extends Pick<LlmStorytellerOptions, 'fetch' | 'onCall' | 'onRequest' | 'signal' | 'now' | 'onTrace' | 'traceRequestId'> {
  readonly services: AccountServices;
  readonly ownerId: AccountId;
  readonly knowledgeVersion?: string;
  readonly getSnapshot: (question: StorytellerQuestion) => StorytellerContextSnapshot | undefined;
}

export function createRoomLlmStoryteller(options: RoomLlmStorytellerOptions): Storyteller {
  // Retain the first authorized snapshot even when loading its context fails.
  const snapshots = new WeakMap<StorytellerQuestion, StorytellerContextSnapshot>();
  const contexts = new WeakMap<StorytellerQuestion, Promise<StorytellerPromptContext>>();
  const version = options.knowledgeVersion ?? KNOWLEDGE_VERSION;
  return createLlmStoryteller({
    fetch: options.fetch,
    onCall: options.onCall, onTrace: options.onTrace, traceRequestId: options.traceRequestId,
    onRequest: options.onRequest,
    signal: options.signal,
    now: options.now,
    loadCredentials: () => options.services.aiSettings.credentials(options.ownerId),
    context: question => {
      const existing = contexts.get(question);
      if (existing) return existing;
      let snapshot = snapshots.get(question);
      if (!snapshot) {
        const authorized = options.getSnapshot(question);
        if (!authorized) throw new Error('主持工作快照不可用');
        snapshot = structuredClone(authorized);
        snapshots.set(question, snapshot);
      }
      const context = loadRoomStorytellerContext(snapshot, question, version).catch(error => {
        contexts.delete(question);
        throw error;
      });
      contexts.set(question, context);
      return context;
    },
  });
}

export async function loadRoomStorytellerContext(snapshot: StorytellerContextSnapshot, question: StorytellerQuestion,
  version = KNOWLEDGE_VERSION): Promise<StorytellerPromptContext> {
  const roleIds = [...new Set([question.roleId, question.registrationQuery?.abilityRole])]
    .filter((roleId): roleId is string => roleId !== undefined);
  const sections = (await Promise.all(roleIds.map(roleId => loadRoleSections(version, roleId)))).flat();
  return { ...buildStorytellerContext(snapshot, question),
    ...(sections.length ? { ruleKnowledge: { version, sections } } : {}) };
}

type RuleSection = FullRuleKnowledge['sections'][number];

async function loadRoleSections(version: string, roleId: string): Promise<RuleSection[]> {
  const sourceRole = publicRoleDescription(roleId);
  const missing = () => new Error(`缺少完整主持规则资料：${roleId}（${version}）`);
  if (!sourceRole) throw missing();
  const [ability, article, rules] = await Promise.all([
    readFull(version, sourceRole.id, 'ability'),
    readRoleArticle(version, sourceRole.id),
    readFull(version, sourceRole.id, 'rules'),
  ]);
  if (!ability || ability.status !== 'available') throw missing();
  const abilitySection = ruleSection(roleId, 'ability', ability.title, ability.paragraphs, ability.source.revisionId);
  if (!abilitySection.text.trim()) throw missing();

  const sections = [abilitySection];
  const operation = article?.find(row => row.heading === '运作方式');
  if (operation?.paragraphs.some(paragraph => paragraph.text.trim())) {
    sections.push(ruleSection(roleId, 'operation', operation.heading, operation.paragraphs, ability.source.revisionId));
  }
  if (rules?.status === 'available' && rules.paragraphs.some(paragraph => paragraph.text.trim())) {
    sections.push(ruleSection(roleId, 'rules', rules.title, rules.paragraphs, rules.source.revisionId));
  }
  return sections;
}

function ruleSection(roleId: string, section: RuleSection['section'], title: string,
  paragraphs: readonly { id: string; text: string }[], sourceRevision?: number): RuleSection {
  return { roleId, section, title, text: paragraphs.map(paragraph => paragraph.text).join('\n\n'),
    ...(sourceRevision === undefined ? {} : { sourceRevision }), paragraphIds: paragraphs.map(paragraph => paragraph.id) };
}

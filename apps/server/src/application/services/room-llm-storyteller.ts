import type { AccountId, Storyteller, StorytellerQuestion } from '@ticktale/core';
import { KNOWLEDGE_VERSION, selectBrief } from '@ticktale/characters/knowledge/brief';
import { buildStorytellerContext, createLlmStoryteller,
  type LlmStorytellerOptions, type StorytellerPromptContext } from '@ticktale/llm';
import type { StorytellerContextSnapshot } from '@ticktale/room';
import type { AccountServices } from '../../composition/services.js';

export interface RoomLlmStorytellerOptions extends Pick<LlmStorytellerOptions, 'fetch' | 'onCall' | 'onRequest' | 'signal' | 'now'> {
  readonly services: AccountServices;
  readonly ownerId: AccountId;
  readonly knowledgeVersion?: string;
  readonly getSnapshot: (question: StorytellerQuestion) => StorytellerContextSnapshot | undefined;
}

export function createRoomLlmStoryteller(options: RoomLlmStorytellerOptions): Storyteller {
  // A failed retry of the same open question must keep its original evidence.
  const contexts = new WeakMap<StorytellerQuestion, StorytellerPromptContext>();
  return createLlmStoryteller({
    fetch: options.fetch,
    onCall: options.onCall,
    onRequest: options.onRequest,
    signal: options.signal,
    now: options.now,
    loadCredentials: () => options.services.aiSettings.credentials(options.ownerId),
    context: question => {
      const existing = contexts.get(question);
      if (existing) return existing;
      const snapshot = options.getSnapshot(question);
      if (!snapshot) throw new Error('主持工作快照不可用');
      const version = options.knowledgeVersion ?? KNOWLEDGE_VERSION;
      const roleIds = new Set([question.roleId, question.registrationQuery?.abilityRole]);
      const packets = [];
      let remaining = 600;
      for (const role of roleIds) {
        if (!role) continue;
        const selected = selectBrief(version, role, 'rules', snapshot.script?.id ? [snapshot.script.id] : [], remaining);
        for (const {id, text, sourceRevision} of selected.packets) {
          packets.push({id, text, sourceRevision});
          remaining -= text.length;
        }
      }
      const context = structuredClone({ ...buildStorytellerContext(snapshot, question),
        ...(packets.length ? { ruleKnowledge: { version, packets } } : {}) });
      contexts.set(question, context);
      return context;
    },
  });
}

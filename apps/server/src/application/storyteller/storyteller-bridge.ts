import type { PendingDecision, Storyteller, StorytellerQuestion } from '@ticktale/core';

/** Receives an already-open question; never opens another gateway or lie request. */
export function createStorytellerBridge(provider: Storyteller): (decision: PendingDecision) => Promise<unknown> {
  const wrapped = new WeakMap<StorytellerQuestion, Extract<StorytellerQuestion, { type: 'freeform' }>>();
  return async decision => {
    if (decision.group && decision.ownerSeat === 0) {
      const question = decision.question as { type?: string; prompt?: string; options?: readonly { id: string; label: string }[]; candidates?: readonly { seat: number; alive: boolean }[] };
      if (question.type === 'chooseOption' && question.options?.length) {
        const options = question.options;
        return provider.decide({ type: 'freeform', prompt: question.prompt ?? '', reference: { options, answerType: 'option-id' },
          schema: { parse: raw => { if (typeof raw === 'string' && options.some(option => option.id === raw)) return raw; throw new Error('Invalid group option'); } } });
      }
      if (question.type === 'choosePlayer' && question.candidates) {
        const picked = await provider.decide({ type: 'choosePlayer', prompt: question.prompt ?? '选择一位玩家', candidates: question.candidates, count: { min: 1, max: 1 } });
        return picked[0]?.seat;
      }
      throw new Error('Unsupported host group choice');
    }
    if (decision.kind !== 'storyteller' || decision.ownerSeat !== undefined) throw new Error('Not a storyteller decision');
    const question = decision.question;
    if (!question || typeof question !== 'object' || !('type' in question)
      || !['choosePlayer', 'chooseRole', 'chooseAlignment', 'registerPlayer', 'freeform'].includes(String(question.type))) {
      throw new Error('Unsupported storyteller question');
    }
    const typed = question as StorytellerQuestion;
    if (typed.type === 'freeform') {
      // Providers may validate using this schema, but must return the raw answer
      // to the gateway: its original parser owns normalization (which need not
      // be idempotent). Do not feed a transformed answer through it a second time.
      let wrapper = wrapped.get(typed);
      if (!wrapper) {
        wrapper = { ...typed, schema: { parse(value: unknown) {
          typed.schema.parse(value);
          return value;
        } } };
        wrapped.set(typed, wrapper);
      }
      return provider.decide(wrapper);
    }
    return provider.decide(typed);
  };
}

import { validateFakeInfo, type Storyteller, type StorytellerDecider, type StorytellerQuestion } from '@ticktale/core';

export interface StorytellerStep {
  readonly type: StorytellerQuestion['type'];
  readonly roleId?: string;
  readonly answer: unknown | ((question: StorytellerQuestion) => unknown);
}
export interface ScriptedStorytellerOptions {
  readonly steps: readonly StorytellerStep[];
  readonly lies?: readonly unknown[];
}

/** Each instance owns one script; the composition root creates one per game. */
export function createScriptedStoryteller(options: ScriptedStorytellerOptions): Storyteller {
  const steps = [...options.steps];
  const lies = [...(options.lies ?? [])];
  return {
    decide: (async (question: StorytellerQuestion): Promise<unknown> => {
      const step = steps[0];
      if (!step) throw new Error('Storyteller script exhausted');
      if (step.type !== question.type || (step.roleId !== undefined && step.roleId !== question.roleId)) {
        throw new Error('Storyteller script question mismatch');
      }
      steps.shift();
      const answer = typeof step.answer === 'function' ? step.answer(question) : step.answer;
      // Typed answers are normalized and validated by the engine's original gateway parser.
      return question.type === 'freeform' ? question.schema.parse(answer) : answer;
    }) as StorytellerDecider['decide'],
    async generatePlausibleLie() {
      if (!lies.length) throw new Error('Storyteller lie script exhausted');
      return validateFakeInfo(lies.shift());
    },
  };
}

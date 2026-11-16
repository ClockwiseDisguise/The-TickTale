import type { StorytellerQuestion } from '@ticktale/core';

/** Only explicit fixed forms qualify. The caller still applies the normal gateway and delivery policy. */
export function resolveFixedStorytellerAnswer(question: StorytellerQuestion): { readonly answer: unknown } | undefined {
  if (question.type !== 'freeform') return undefined;
  const form = question.form;
  switch (form?.type) {
    case 'confirmation':
      return { answer: { confirmed: true } };
    case 'recognition':
      return { answer: true };
    case 'information':
      if (form.editable === false || form.shape === 'none') return { answer: structuredClone(form.value) };
      break;
    case 'grimoire':
      if (form.editable === false) return { answer: { confirmed: true } };
      break;
  }
  return undefined;
}

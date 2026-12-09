import { expect, it } from 'vitest';
import type { FreeformQuestion } from '../src/storyteller/decision-point.js';
import { createStubDecisionGateway, createStubStoryteller } from '../src/testing/index.js';

const confirmation = { type: 'freeform' as const, prompt: 'confirm', form: { type: 'confirmation' as const },
  schema: { parse(value: unknown) {
    if (!value || typeof value !== 'object' || !('confirmed' in value) || value.confirmed !== true) throw new Error('not confirmed');
    return value;
  } } };

it('requires explicit auto-confirmation and still rejects answers through the caller parser', async () => {
  const request = { kind: 'storyteller' as const, question: confirmation, parse: confirmation.schema.parse };
  expect(() => createStubDecisionGateway().open(request)).toThrow('exhausted');
  const automatic = createStubDecisionGateway([], { autoConfirm: true });
  await expect(automatic.open(request)).resolves.toEqual({ confirmed: true });
  expect(() => automatic.open({ ...request, parse: () => { throw new Error('parser sentinel'); } }))
    .toThrow('validation');
  expect(() => createStubDecisionGateway(['invalid']).open(request)).toThrow('validation');
});

it.each(['gateway', 'storyteller'] as const)('%s keeps scripted choices in order when automatically confirming fixed information', async kind => {
  const gateway = createStubDecisionGateway([7, 8], { autoConfirm: true });
  const storyteller = createStubStoryteller({ answers: [7, 8], autoConfirm: true });
  const decide = (question: FreeformQuestion<unknown>) => kind === 'gateway'
    ? gateway.open({ kind: 'storyteller', question, parse: question.schema.parse }) : storyteller.decide(question);
  const value = { type: 'evilNeighborCount' as const, count: 0 };
  await expect(decide({ type: 'freeform', prompt: 'info', form: {
    type: 'information', shape: 'number', field: 'count', min: 0, max: 2, editable: false, targets: [], value,
  }, schema: { parse: answer => answer } })).resolves.toEqual(value);
  const number = { type: 'freeform' as const, prompt: 'choice', schema: { parse(answer: unknown) {
    if (typeof answer !== 'number') throw new Error('number required');
    return answer * 2;
  } } };
  await expect(decide(number)).resolves.toBe(14);
  await expect(decide(number)).resolves.toBe(16);
});

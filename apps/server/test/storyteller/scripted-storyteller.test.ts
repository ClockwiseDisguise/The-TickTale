import { expect, it } from 'vitest';
import { createScriptedStoryteller } from '../support/scripted-storyteller.js';

it('rejects a different question or form without consuming the scripted decision', async () => {
  const provider = createScriptedStoryteller({ steps: [{ type: 'freeform', form: 'confirmation', roleId: 'monk', answer: { confirmed: true } }] });
  await expect(provider.decide({ type: 'chooseAlignment', prompt: 'wrong type' })).rejects.toThrow('mismatch');
  const question = { type: 'freeform' as const, prompt: 'confirm', roleId: 'monk', form: { type: 'confirmation' as const }, schema: { parse: (value: unknown) => value } };
  await expect(provider.decide({ ...question, roleId: 'poisoner' })).rejects.toThrow('mismatch');
  await expect(provider.decide({ ...question, form: { type: 'information', shape: 'none', targets: [], editable: false, value: { type: 'noExecutionToday' } } })).rejects.toThrow('mismatch');
  await expect(provider.decide(question)).resolves.toEqual({ confirmed: true });
  await expect(provider.decide(question)).rejects.toThrow('exhausted');
});

it('uses the current caller schema to reject or normalize scripted answers', async () => {
  const provider = createScriptedStoryteller({ steps: [{ type: 'freeform', answer: 'bad' }, { type: 'freeform', answer: 1 }] });
  const question = { type: 'freeform' as const, prompt: 'count', schema: { parse(value: unknown) {
    if (typeof value !== 'number') throw new Error('expected count');
    return { type: 'evilNeighborCount' as const, count: value };
  } } };
  await expect(provider.decide(question)).rejects.toThrow('expected count');
  await expect(provider.decide(question)).resolves.toEqual({ type: 'evilNeighborCount', count: 1 });
});

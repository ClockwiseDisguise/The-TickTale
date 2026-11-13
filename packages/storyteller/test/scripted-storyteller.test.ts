import { describe, expect, it } from 'vitest';
import { createScriptedStoryteller } from '../src/index.js';

describe('scripted storyteller', () => {
  it('matches questions before consuming a step and fails clearly when exhausted', async () => {
    const provider = createScriptedStoryteller({ steps: [{ type: 'chooseAlignment', answer: 'evil' }] });
    await expect(provider.decide({ type: 'chooseRole', prompt: '角色', candidates: [] })).rejects.toThrow();
    expect(await provider.decide({ type: 'chooseAlignment', prompt: '阵营' })).toBe('evil');
    await expect(provider.decide({ type: 'chooseAlignment', prompt: '阵营' })).rejects.toThrow();
  });
  it('uses the caller’s schema for every information decision', async () => {
    const provider = createScriptedStoryteller({ steps: [
      { type: 'freeform', answer: 'bad' },
      { type: 'freeform', answer: 1 },
    ] });
    await expect(provider.decide({ type: 'freeform', prompt: '信息', schema: { parse() { throw new Error('invalid'); } } })).rejects.toThrow('invalid');
    const question = { type: 'freeform' as const, prompt: '信息', schema: { parse(value: unknown) {
      if (typeof value !== 'number') throw new Error('expected count');
      return { type: 'empathCount', count: value };
    } } };
    expect(await provider.decide(question)).toEqual({ type: 'empathCount', count: 1 });
    await expect(provider.decide(question)).rejects.toThrow('exhausted');
  });
});

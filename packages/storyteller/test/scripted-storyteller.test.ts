import { describe, expect, it } from 'vitest';
import { createScriptedStoryteller } from '../src/index.js';

describe('scripted storyteller', () => {
  it('matches questions before consuming a step and fails clearly when exhausted', async () => {
    const provider = createScriptedStoryteller({ steps: [{ type: 'chooseAlignment', answer: 'evil' }] });
    await expect(provider.decide({ type: 'chooseRole', prompt: '角色', candidates: [] })).rejects.toThrow();
    expect(await provider.decide({ type: 'chooseAlignment', prompt: '阵营' })).toBe('evil');
    await expect(provider.decide({ type: 'chooseAlignment', prompt: '阵营' })).rejects.toThrow();
  });
  it('validates freeform answers and direct lie requests', async () => {
    const provider = createScriptedStoryteller({ steps: [{ type: 'freeform', answer: 'bad' }], lies: [null, { type: 'empathCount', count: 1 }] });
    await expect(provider.decide({ type: 'freeform', prompt: '信息', schema: { parse() { throw new Error('invalid'); } } })).rejects.toThrow('invalid');
    const request = { seat: 1, truth: { type: 'empathCount', count: 0 } };
    await expect(provider.generatePlausibleLie(request)).rejects.toThrow();
    expect(await provider.generatePlausibleLie(request)).toEqual({ type: 'empathCount', count: 1 });
    await expect(provider.generatePlausibleLie(request)).rejects.toThrow();
  });
});

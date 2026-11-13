import { describe, expect, it } from 'vitest';
import { createStubStoryteller } from '@ticktale/core/testing';
import type { DecisionId } from '@ticktale/core';
import { createStorytellerBridge } from '../src/application/services/storyteller-bridge.js';
import { createDecisionGateway } from '@ticktale/core';
import { createScriptedStoryteller } from '@ticktale/storyteller';

describe('server storyteller bridge', () => {
  it('lets the original gateway normalize a transforming freeform answer exactly once', async () => {
    const schema = { parse(value: unknown) {
      if (typeof value !== 'string') throw new Error('expected raw string');
      return Number(value);
    } };
    const gateway = createDecisionGateway();
    const result = gateway.open({ kind: 'storyteller', question: { type: 'freeform', prompt: '数字', schema }, parse: schema.parse });
    const decide = createStorytellerBridge(createScriptedStoryteller({ steps: [{ type: 'freeform', answer: '42' }] }));
    const decision = gateway.pending()[0]!;
    const answer = await decide(decision);
    expect(() => gateway.answer(decision.id, answer)).not.toThrow();
    expect(await result).toBe(42);
  });
  it('routes a prepared fake-information question through decide only once', async () => {
    const provider = createStubStoryteller({ answers: [{ type: 'info', count: 1 }] });
    const decide = createStorytellerBridge(provider);
    expect(await decide({ id: 'd1' as DecisionId, kind: 'storyteller', question: {
      type: 'freeform', prompt: '假信息', schema: { parse: (value: unknown) => value }, reference: { reason: 'malady' },
    } })).toEqual({ type: 'info', count: 1 });
    expect(provider.decided).toHaveLength(1);
    expect(provider.decided[0]).toMatchObject({ type: 'freeform', reference: { reason: 'malady' } });
  });
  it('rejects player or unknown questions at the bridge boundary', async () => {
    const decide = createStorytellerBridge(createStubStoryteller({ answers: ['good'] }));
    await expect(decide({ id: 'd1' as DecisionId, kind: 'choose', ownerSeat: 1, question: { type: 'chooseAlignment' } })).rejects.toThrow();
    await expect(decide({ id: 'd2' as DecisionId, kind: 'storyteller', question: { type: 'unknown' } })).rejects.toThrow();
  });
});

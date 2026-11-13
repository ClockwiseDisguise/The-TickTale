import { describe, expect, it } from 'vitest';
import type { DecisionId } from '../src/domain/ids.js';
import { DecisionGatewayError } from '../src/ports/decision-gateway.js';
const numberSchema = { parse(value: unknown): number { if (typeof value !== 'number') throw new Error('number required'); return value; } };
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';
import { createStubStoryteller } from '../src/testing/stub-storyteller.js';

describe('stub storyteller', () => {
  it('answers freeform questions through the question schema, like the engine wiring', async () => {
    const storyteller = createStubStoryteller({
      answers: [42],
    });

    const answer = await storyteller.decide({
      type: 'freeform',
      prompt: '编一条假状态',
      schema: numberSchema,
    });

    expect(answer).toEqual(42);
  });

  it('returns scripted answers for typed questions verbatim, in FIFO order', async () => {
    const first = { seat: 2, alive: true };
    const second = { seat: 4, alive: false };
    const storyteller = createStubStoryteller({ answers: [[first], [second]] });

    const question = { type: 'choosePlayer' as const, prompt: '挑一个', candidates: [first], count: { min: 1, max: 1 } };
    await expect(storyteller.decide(question)).resolves.toEqual([first]);
    await expect(storyteller.decide(question)).resolves.toEqual([second]);
    expect(storyteller.decided).toEqual([question, question]);
  });

  it('throws once a script runs dry', async () => {
    const dry = createStubStoryteller();
    await expect(dry.decide({ type: 'chooseAlignment', prompt: '定个阵营' })).rejects.toThrow(
      'answer script is exhausted',
    );
  });
});

describe('stub decision gateway', () => {
  it('resolves open() with the parsed scripted answer instead of suspending', async () => {
    const gateway = createStubDecisionGateway([42]);

    const answer = await gateway.open({
      kind: 'storyteller',
      question: { type: 'freeform', prompt: '编一条假状态' },
      parse: numberSchema.parse,
    });

    expect(answer).toEqual(42);
    expect(gateway.pending()).toEqual([]);
  });

  it('rejects scripted answers that fail the parse gate', () => {
    const gateway = createStubDecisionGateway([{ alive: 'yes' }]);

    expect(() =>
      gateway.open({
        kind: 'storyteller',
        question: { type: 'freeform', prompt: '编一条假状态' },
        parse: numberSchema.parse,
      }),
    ).toThrow(DecisionGatewayError);
  });

  it('throws when the script runs dry or the gateway is closed', () => {
    const gateway = createStubDecisionGateway();

    expect(() =>
      gateway.open({ kind: 'storyteller', question: null, parse: (v) => v }),
    ).toThrow('answer script is exhausted');

    gateway.close();
    expect(gateway.closed).toBe(true);
    expect(() =>
      gateway.open({ kind: 'storyteller', question: null, parse: (v) => v }),
    ).toThrow(DecisionGatewayError);
    gateway.close(); // 重复封网关是空操作
  });

  it('has nothing pending ever: answer throws, abandon is idempotent', () => {
    const gateway = createStubDecisionGateway();

    expect(gateway.pending()).toEqual([]);
    expect(() => gateway.answer('dec1' as DecisionId, 42)).toThrow(DecisionGatewayError);
    expect(() => gateway.abandon('dec1' as DecisionId)).not.toThrow();
  });
});

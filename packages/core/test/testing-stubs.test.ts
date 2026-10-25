import { describe, expect, it } from 'vitest';
import type { DecisionId } from '../src/domain/ids.js';
import { DecisionGatewayError } from '../src/ports/decision-gateway.js';
import { fakeStatusSchema } from '../src/storyteller/fake-info.js';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';
import { createStubStoryteller } from '../src/testing/stub-storyteller.js';

describe('stub storyteller', () => {
  it('answers freeform questions through the question schema, like the engine wiring', async () => {
    const storyteller = createStubStoryteller({
      answers: [{ alive: true, drunk: false, poisoned: false }],
    });

    const answer = await storyteller.decide({
      type: 'freeform',
      prompt: '编一条假状态',
      schema: fakeStatusSchema,
    });

    expect(answer).toEqual({ alive: true, drunk: false, poisoned: false });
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

  it('keeps decide answers and plausible lies on separate scripts', async () => {
    const storyteller = createStubStoryteller({
      answers: [{ alive: true, drunk: false, poisoned: false }],
      lies: [{ type: 'empathCount', count: 2 }],
    });

    await storyteller.generatePlausibleLie({ seat: 3, truth: { type: 'empathCount', count: 0 } });
    const answer = await storyteller.decide({
      type: 'freeform',
      prompt: '编一条假状态',
      schema: fakeStatusSchema,
    });

    expect(storyteller.lieRequests).toEqual([{ seat: 3, truth: { type: 'empathCount', count: 0 } }]);
    expect(answer).toEqual({ alive: true, drunk: false, poisoned: false });
  });

  it('throws once a script runs dry', async () => {
    const storyteller = createStubStoryteller({ lies: [{ type: 'ping' }] });

    await storyteller.generatePlausibleLie({ seat: 3, truth: { type: 'ping' } });
    await expect(
      storyteller.generatePlausibleLie({ seat: 3, truth: { type: 'ping' } }),
    ).rejects.toThrow('lie script is exhausted');

    const dry = createStubStoryteller();
    await expect(dry.decide({ type: 'chooseAlignment', prompt: '定个阵营' })).rejects.toThrow(
      'answer script is exhausted',
    );
  });
});

describe('stub decision gateway', () => {
  it('resolves open() with the parsed scripted answer instead of suspending', async () => {
    const gateway = createStubDecisionGateway([{ alive: true, drunk: false, poisoned: false }]);

    const answer = await gateway.open({
      kind: 'storyteller',
      question: { type: 'freeform', prompt: '编一条假状态' },
      parse: fakeStatusSchema.parse,
    });

    expect(answer).toEqual({ alive: true, drunk: false, poisoned: false });
    expect(gateway.pending()).toEqual([]);
  });

  it('rejects scripted answers that fail the parse gate', () => {
    const gateway = createStubDecisionGateway([{ alive: 'yes' }]);

    expect(() =>
      gateway.open({
        kind: 'storyteller',
        question: { type: 'freeform', prompt: '编一条假状态' },
        parse: fakeStatusSchema.parse,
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

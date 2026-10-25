import { describe, expect, it } from 'vitest';
import type { DecisionId } from '../src/domain/ids.js';
import { createDecisionGateway, DecisionGatewayError } from '../src/ports/decision-gateway.js';

/** 自由格式问题的答案校验器（与 QuestionSchema 同形状，core 还没绑 Zod）。 */
type Advantage = 'good' | 'evil' | 'balanced';
const advantageSchema = {
  parse(value: unknown): Advantage {
    if (value === 'good' || value === 'evil' || value === 'balanced') {
      return value;
    }
    throw new Error(`not an alignment: ${String(value)}`);
  },
};

const freeformQuestion = {
  type: 'freeform',
  prompt: '你认为当前哪个阵营更有优势？',
  schema: advantageSchema,
} as const;

const id = (raw: string): DecisionId => raw as DecisionId;

describe('decision gateway', () => {
  it('suspends on open and resolves only when a validated answer is injected', async () => {
    const events: string[] = [];
    const gateway = createDecisionGateway({
      onOpened: (decision) => events.push(`opened:${decision.id}`),
      onSettled: (decisionId) => events.push(`settled:${decisionId}`),
    });

    const question = freeformQuestion;
    const pending = gateway.open({
      kind: 'storyteller',
      question,
      parse: (answer) => advantageSchema.parse(answer),
    });

    // onOpened 就是挂起时刻，open() 返回前同步触发 —— 房间层在这里持久化待决策。
    expect(events).toEqual(['opened:dec1']);
    expect(gateway.pending()).toEqual([
      { id: 'dec1', kind: 'storyteller', ownerSeat: undefined, question },
    ]);

    gateway.answer(id('dec1'), 'evil');

    await expect(pending).resolves.toBe('evil');
    expect(gateway.pending()).toEqual([]);
    expect(events).toEqual(['opened:dec1', 'settled:dec1']);
  });

  it('bounces answers that fail the gate and keeps the decision open', async () => {
    const gateway = createDecisionGateway();
    const pending = gateway.open({
      kind: 'storyteller',
      question: freeformQuestion,
      parse: (answer) => advantageSchema.parse(answer),
    });

    let thrown: unknown;
    try {
      gateway.answer(id('dec1'), 'chaos');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(DecisionGatewayError);
    // 原始校验错误挂在 cause 上，通信层好给客户端回话。
    expect((thrown as DecisionGatewayError).cause).toBeInstanceOf(Error);
    expect(gateway.pending()).toHaveLength(1);

    gateway.answer(id('dec1'), 'balanced');
    await expect(pending).resolves.toBe('balanced');
  });

  it('resolves with the parsed value, not the raw payload', async () => {
    const gateway = createDecisionGateway();
    // 玩家决策点形状：kind + ownerSeat + 自定 question/parse。
    const pending = gateway.open({
      kind: 'vote',
      ownerSeat: 3,
      question: { type: 'vote', nominee: 7 },
      parse: (raw) => {
        const seat = Number(raw);
        if (!Number.isInteger(seat)) throw new Error(`not a seat: ${String(raw)}`);
        return seat;
      },
    });

    gateway.answer(id('dec1'), '4');

    await expect(pending).resolves.toBe(4);
  });

  it('throws for an answer keyed to an unknown or already-settled decision', async () => {
    const gateway = createDecisionGateway();

    expect(() => gateway.answer(id('ghost'), 'x')).toThrow(DecisionGatewayError);

    const pending = gateway.open({
      kind: 'storyteller',
      question: freeformQuestion,
      parse: (answer) => advantageSchema.parse(answer),
    });
    gateway.answer(id('dec1'), 'good');
    await expect(pending).resolves.toBe('good');
    // 二次注入是客户端的过期竞态：照样报错，让它去刷新。
    expect(() => gateway.answer(id('dec1'), 'evil')).toThrow(DecisionGatewayError);
  });

  it('abandon rejects the suspended open and stays idempotent', async () => {
    const settled: string[] = [];
    const gateway = createDecisionGateway({ onSettled: (decisionId) => settled.push(decisionId) });
    const pending = gateway.open({
      kind: 'storyteller',
      question: freeformQuestion,
      parse: (answer) => advantageSchema.parse(answer),
    });

    gateway.abandon(id('dec1'));

    await expect(pending).rejects.toBeInstanceOf(DecisionGatewayError);
    // 重复放弃、放弃不存在的决策都当没动；onSettled 只在真实了结时来一次。
    gateway.abandon(id('dec1'));
    gateway.abandon(id('ghost'));
    expect(settled).toEqual(['dec1']);
    expect(gateway.pending()).toEqual([]);
  });

  it('keeps concurrent decisions independent, answered strictly by id', async () => {
    const gateway = createDecisionGateway();
    const voteQuestion = (seat: number) => ({ type: 'vote', nominee: seat }) as const;
    const storyteller = gateway.open({
      kind: 'storyteller',
      question: freeformQuestion,
      parse: (answer) => advantageSchema.parse(answer),
    });
    const seat3 = gateway.open({
      kind: 'vote',
      ownerSeat: 3,
      question: voteQuestion(7),
      parse: (answer) => answer as 'yes' | 'no',
    });
    const seat5 = gateway.open({
      kind: 'vote',
      ownerSeat: 5,
      question: voteQuestion(7),
      parse: (answer) => answer as 'yes' | 'no',
    });

    const pending = gateway.pending();
    expect(pending.map((decision) => decision.id)).toEqual(['dec1', 'dec2', 'dec3']);
    expect(pending.map((decision) => decision.ownerSeat)).toEqual([undefined, 3, 5]);

    // 只唤醒被点名的那个，其余照旧挂着。
    gateway.answer(id('dec2'), 'yes');
    await expect(seat3).resolves.toBe('yes');
    expect(gateway.pending().map((decision) => decision.id)).toEqual(['dec1', 'dec3']);

    gateway.answer(id('dec3'), 'no');
    gateway.answer(id('dec1'), 'evil');
    await expect(seat5).resolves.toBe('no');
    await expect(storyteller).resolves.toBe('evil');
  });

  it('rejects every pending decision on close and refuses new ones', async () => {
    const settled: string[] = [];
    const gateway = createDecisionGateway({ onSettled: (decisionId) => settled.push(decisionId) });
    const first = gateway.open({
      kind: 'storyteller',
      question: freeformQuestion,
      parse: (answer) => advantageSchema.parse(answer),
    });
    const second = gateway.open({
      kind: 'vote',
      ownerSeat: 2,
      question: { type: 'vote', nominee: 7 },
      parse: (answer) => answer as 'yes' | 'no',
    });

    gateway.close();

    expect(gateway.closed).toBe(true);
    await expect(first).rejects.toBeInstanceOf(DecisionGatewayError);
    await expect(second).rejects.toBeInstanceOf(DecisionGatewayError);
    expect(gateway.pending()).toEqual([]);
    expect(settled).toEqual(['dec1', 'dec2']);
    expect(() =>
      gateway.open({
        kind: 'storyteller',
        question: freeformQuestion,
        parse: (answer) => advantageSchema.parse(answer),
      }),
    ).toThrow(DecisionGatewayError);
    // 重复封网关是空操作；封掉之后注入也查无此决策。
    gateway.close();
    expect(settled).toEqual(['dec1', 'dec2']);
    expect(() => gateway.answer(id('dec1'), 'good')).toThrow(DecisionGatewayError);
  });

  it('honors caller-supplied ids for deterministic replay rebinding', async () => {
    const gateway = createDecisionGateway();
    const decisionId = id('cmd-7#0');
    const openStoryteller = () =>
      gateway.open({
        id: decisionId,
        kind: 'storyteller',
        question: freeformQuestion,
        parse: (answer) => advantageSchema.parse(answer),
      });

    const pending = openStoryteller();
    // 撞上仍在挂起的决策是编程错误，挂起前就暴露。
    expect(() => openStoryteller()).toThrow(DecisionGatewayError);

    gateway.answer(decisionId, 'good');
    await expect(pending).resolves.toBe('good');

    // 已了结的 id 就死了：重放再次开立同一 id 是合法的 —— 重启后持久化的
    // 待决策靠稳定 id 重新对上（§15 约束 8）。
    const replay = openStoryteller();
    gateway.answer(decisionId, 'evil');
    await expect(replay).resolves.toBe('evil');
  });

  it('mints deterministic ids in open order, restarting from one per gateway', () => {
    const gateway = createDecisionGateway();
    for (let seat = 0; seat < 3; seat += 1) {
      gateway.open({
        kind: 'vote',
        ownerSeat: seat,
        question: { type: 'vote', nominee: 7 },
        parse: (answer) => answer as 'yes' | 'no',
      });
    }
    expect(gateway.pending().map((decision) => decision.id)).toEqual(['dec1', 'dec2', 'dec3']);

    // 每个实例从 1 数起：一局一个网关，id 在一局内确定。
    const fresh = createDecisionGateway();
    fresh.open({
      kind: 'storyteller',
      question: freeformQuestion,
      parse: (answer) => advantageSchema.parse(answer),
    });
    expect(fresh.pending().map((decision) => decision.id)).toEqual(['dec1']);
  });
});
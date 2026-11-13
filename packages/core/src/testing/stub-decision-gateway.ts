import { confirmationFixtureAnswer } from './confirmation-answer.js';
import type { DecisionGateway, DecisionRequest } from '../ports/decision-gateway.js';
import { DecisionGatewayError } from '../ports/decision-gateway.js';

/**
 * 脚本化的决策网关测试替身：`open()` 不挂起，直接按脚本顺序消费一条答案、
 * 过 `parse` 门槛后 resolve —— 给"决策点应当当场了结"的测试用（脚本说书人、
 * AI 即问即答的形态）。需要挂起/注入/放弃语义的测试直接用真的
 * `createDecisionGateway`（内存态、无 I/O，本身就是可测的）。
 */
export function createStubDecisionGateway(answers: readonly unknown[] = [], options: { readonly autoConfirm?: boolean } = {}): DecisionGateway {
  const script = [...answers];
  let closed = false;

  return {
    get closed() {
      return closed;
    },

    open<TQuestion, TAnswer>(request: DecisionRequest<TQuestion, TAnswer>): Promise<TAnswer> {
      if (closed) {
        throw new DecisionGatewayError('decision gateway is closed');
      }
      const fixture = options.autoConfirm ? confirmationFixtureAnswer(request.question) : undefined;
      if (!fixture && script.length === 0) {
        throw new DecisionGatewayError('stub decision gateway: answer script is exhausted');
      }
      const answer = fixture ? fixture.answer : script.shift()!;
      let parsed: unknown;
      try {
        parsed = request.parse(answer);
      } catch (cause) {
        throw new DecisionGatewayError('scripted answer did not pass validation', { cause });
      }
      return Promise.resolve(parsed as TAnswer);
    },

    answer(id) {
      // 没有决策点会真的挂起，注入永远落空 —— 与真实网关的"查无此决策"一致。
      throw new DecisionGatewayError(`no pending decision ${String(id)}`);
    },

    abandon() {
      // 没有挂起中的决策点；对不存在决策的放弃本就幂等。
    },

    pending() {
      return [];
    },

    close() {
      closed = true;
    },
  };
}

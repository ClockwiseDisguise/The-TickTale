import type { LearnQuery } from '../plugin/plugin-context.js';
import type { PlausibleLieRequest, Storyteller } from '../ports/storyteller.js';
import type { StorytellerDecider, StorytellerQuestion } from '../storyteller/decision-point.js';

/**
 * 脚本化说书人测试替身（Architecture.md §9"说书人的三种实现"里的脚本
 * 档，测试用）：`decide` 与 `generatePlausibleLie` 的答案按脚本顺序依次
 * 消费，问题与请求记录在案供断言。
 */
export interface StubStoryteller extends Storyteller {
  /** `decide` 收到过的问题，按顺序。 */
  readonly decided: readonly StorytellerQuestion[];
  /** `generatePlausibleLie` 收到过的请求，按顺序。 */
  readonly lieRequests: readonly PlausibleLieRequest[];
}

export interface StubStorytellerOptions {
  /**
   * `decide` 依次消费的脚本答案。自由格式问题会先过 `question.schema.parse`
   * —— 与引擎接线一致，返回的是门槛收窄后的值；typed 问题原样返回脚本答案。
   */
  readonly answers?: readonly unknown[];
  /**
   * `generatePlausibleLie` 依次消费的脚本假信息。刻意收 `unknown`：替身对
   * 门槛保持中立（那是修饰层的兜底），测试好故意喂垃圾假信息去验证它。
   */
  readonly lies?: readonly unknown[];
}

export function createStubStoryteller(options: StubStorytellerOptions = {}): StubStoryteller {
  const answers = [...(options.answers ?? [])];
  const lies = [...(options.lies ?? [])];
  const decided: StorytellerQuestion[] = [];
  const lieRequests: PlausibleLieRequest[] = [];

  return {
    decided,
    lieRequests,
    decide: (async (question: StorytellerQuestion): Promise<unknown> => {
      decided.push(question);
      if (answers.length === 0) {
        throw new Error('stub storyteller: answer script is exhausted');
      }
      const answer = answers.shift()!;
      if (question.type === 'freeform') {
        return question.schema.parse(answer);
      }
      return answer;
    }) as StorytellerDecider['decide'],
    generatePlausibleLie: async (request: PlausibleLieRequest): Promise<LearnQuery> => {
      lieRequests.push(request);
      const lie = lies.shift();
      if (lie === undefined) {
        throw new Error('stub storyteller: lie script is exhausted');
      }
      return lie as LearnQuery;
    },
  };
}

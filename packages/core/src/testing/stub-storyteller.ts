import { confirmationFixtureAnswer } from './confirmation-answer.js';
import type { Storyteller } from '../ports/storyteller.js';
import type { StorytellerDecider, StorytellerQuestion } from '../storyteller/decision-point.js';


export interface StubStoryteller extends Storyteller {
  /** `decide` 收到过的问题，按顺序。 */
  readonly decided: readonly StorytellerQuestion[];
}

export interface StubStorytellerOptions {
  /**
   * `decide` 依次消费的脚本答案。自由格式问题会先过 `question.schema.parse`
   * —— 与引擎接线一致，返回的是门槛收窄后的值；typed 问题原样返回脚本答案。
   */
  readonly answers?: readonly unknown[];
  /** Test-only: confirm effects and exact healthy information, through their schemas. */
  readonly autoConfirm?: boolean;

}

export function createStubStoryteller(options: StubStorytellerOptions = {}): StubStoryteller {
  const answers = [...(options.answers ?? [])];
  const decided: StorytellerQuestion[] = [];

  return {
    decided,
    decide: (async (question: StorytellerQuestion): Promise<unknown> => {
      decided.push(question);
      const fixture = options.autoConfirm ? confirmationFixtureAnswer(question) : undefined;
      if (!fixture && answers.length === 0) {
        throw new Error('stub storyteller: answer script is exhausted');
      }
      const answer = fixture ? fixture.answer : answers.shift()!;
      if (question.type === 'freeform') {
        return question.schema.parse(answer);
      }
      return answer;
    }) as StorytellerDecider['decide'],
  };
}

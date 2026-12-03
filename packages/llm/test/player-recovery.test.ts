import { describe, expect, it } from 'vitest';
import { decodePlayerResponse, recoverTurnOutput } from '../src/player/recovery.js';
import { parseTurnOutput } from '../src/player/contract.js';
import { applyStatePatch, createInitialPlayerState } from '../src/player/state.js';
import type { PlayerActionTask, PlayerSpeechTask } from '../src/player/types.js';

const scope = { seats: [1, 2, 4], roleIds: ['empath', 'imp'] };
const initial = () => createInitialPlayerState([2, 4], { cardId: 'pink-elf' });
const speech: PlayerSpeechTask = { kind: 'speech', channel: 'direct', to: 4, trigger: 'reply' };
const publicSpeech: PlayerSpeechTask = { kind: 'speech', channel: 'public', trigger: 'opening' };
const vote: PlayerActionTask = {
  kind: 'vote', nominator: 2, nominee: 4, canRaise: true, isDead: true, deadVoteAvailable: true,
};
const recover = (value: unknown, task: PlayerSpeechTask | PlayerActionTask = speech) =>
  recoverTurnOutput(value, task, initial(), scope);

it('rejects a half-pair even when recovering the output envelope', () => {
  const task = { kind: 'choosePlayers', min: 0, max: 2, candidates: [1, 2], allowedCounts: [0, 2] } as const;
  expect(() => recover({ answer: { kind: 'choosePlayers', seats: [1] } }, task)).toThrow();
});

describe('decodePlayerResponse', () => {
  it('keeps ordinary valid JSON untouched', () => {
    expect(decodePlayerResponse('{"update":{},"answer":{"silent":true}}')).toEqual({
      value: { update: {}, answer: { silent: true } }, fixes: [],
    });
  });

  it.each([
    '\uFEFF {"update":{},"answer":{"say":["甲"]}} ',
    '```json\n{"update":{},"answer":{"say":["甲"]}}\n```',
    '```\n{"update":{},"answer":{"say":["甲"]}}\n```',
  ])('removes a complete transport wrapper %#', raw => {
    const decoded = decodePlayerResponse(raw);
    expect(decoded.value).toEqual({ update: {}, answer: { say: ['甲'] } });
    expect(decoded.fixes.length).toBeGreaterThan(0);
  });

  it.each([
    '{"update":{},"answer":{"say":["甲"]}',
    '{"update":{"answer":{"kind":"vote","raised":true,"useDeadVote":true}}',
    '{"answer":{"say":["甲"]},"update":{"memory":{"notebook":"线索"',
    '```json\n{"update":{},"answer":{"silent":true}\n```',
  ])('closes only wrapper objects after an already complete answer %#', raw => {
    const decoded = decodePlayerResponse(raw);
    expect(decoded.fixes).toContain('json.close_objects');
    expect(recover(decoded.value, raw.includes('vote') ? vote : speech).output.answer).toEqual(raw.includes('vote')
      ? { kind: 'vote', raised: true, useDeadVote: true } : raw.includes('silent') ? { silent: true } : { say: ['甲'] });
  });

  it('recovers a nested complete action while its outer objects are unfinished', () => {
    const decoded = decodePlayerResponse('{"update":{"answer":{"kind":"vote","raised":true,"useDeadVote":true}');
    expect(recover(decoded.value, vote).output).toEqual({
      update: {}, answer: { kind: 'vote', raised: true, useDeadVote: true },
    });
  });

  it.each([
    '{"update":{},"answer":{"say":["甲"]',
    '{"update":{},"answer":{"say":["甲"',
    '{"update":{},"answer":{"say":["甲',
    '{"update":{},"answer":{"kind":"vote","raised":tru',
    '{"update":{},"answer":{"kind":"vote","raised":true',
    '{"update":{},"body":{"answer":{"silent":true}}',
    '{"update":{"memory":{"notebook":"\\\"answer\\\":{\\\"silent\\\":true}"}}',
    '{"update":{},"answer":{"silent":true},',
    '{"update":{},"answer":{"silent":true},"extra":[{}',
    '{"answer":{"silent":true},"update":{"answer":{"silent":true',
    '{"update":{},"answer":{"silent":true}]',
    '{"answer":{"silent":true}} {"extra":{}',
    '说明：{"update":{},"answer":{"silent":true}',
    "{'update':{},'answer':{'silent':true}}",
    '{update:{},"answer":{"silent":true}',
    '```json\n{"answer":{"silent":true}}\n```\n额外说明',
    '{"answer":{"silent":true},"answer":{"say":["甲"]}',
  ])('rejects unsupported or ambiguous syntax %#', raw => {
    expect(() => decodePlayerResponse(raw)).toThrow();
  });

  it.each([
    '{"update":{},"answer":{"silent":true},"answer":{"say":["甲"]}}',
    '{"update":{"answer":{"silent":true},"answer":{"say":["甲"]}}}',
    '{"update":{"answer":{"silent":true}},"update":{"answer":{"say":["甲"]}}}',
  ])('rejects duplicate answer locations before JSON.parse can discard them %#', raw => {
    expect(() => decodePlayerResponse(raw)).toThrow();
  });

  const duplicateAnswerFields = [
    '{"kind":"confirm","kind":"confirm","extra":true}',
    '{"kind":"vote","kind":"confirm","extra":true}',
    '{"kind":"choosePlayers","seats":[2],"seats":[4],"extra":true}',
    '{"kind":"nominate","targetSeat":2,"targetSeat":4}',
    '{"kind":"vote","raised":false,"raised":true,"useDeadVote":true}',
    '{"say":["甲"],"say":["乙"]}',
    String.raw`{"say":["甲"],"s\u0061y":["乙"]}`,
    '{"say":["甲"],"extra":{"why":"甲","why":"乙"}}',
    '{"say":["甲"],"extra":[{"target":2,"target":4}]}',
    String.raw`{"say":["甲"],"extra":[{"nested":[{"why":"甲","\u0077hy":"乙"}]}]}`,
  ];

  it.each(duplicateAnswerFields)('rejects all duplicate fields below root.answer %#', answer => {
    expect(() => decodePlayerResponse(`{"update":{},"answer":${answer}}`)).toThrow();
  });

  it.each(duplicateAnswerFields)('rejects all duplicate fields below update.answer %#', answer => {
    expect(() => decodePlayerResponse(`{"update":{"answer":${answer}}}`)).toThrow();
  });

  it('does not repair wrappers around an ambiguous answer', () => {
    expect(() => decodePlayerResponse('{"update":{},"answer":{"say":["甲"],"say":["乙"]}')).toThrow();
    expect(() => decodePlayerResponse('```json\n{"update":{"answer":{"say":["甲"],"say":["乙"]}}}\n```')).toThrow();
  });

  it('keeps duplicate-key checks scoped to answer subtrees and each object', () => {
    const decoded = decodePlayerResponse('{"update":{},"answer":{"say":["甲"],"extra":[{"note":"甲"},{"note":"乙"}]},'
      + '"body":{"answer":{"say":["乙"],"say":["丙"]}}}');
    expect(recover(decoded.value).output).toEqual({ update: {}, answer: { say: ['甲'] } });
  });
});

describe('recoverTurnOutput', () => {
  it('returns strict valid output without reporting fixes', () => {
    expect(recover({ update: {}, answer: { say: ['甲'] } })).toEqual({
      output: { update: {}, answer: { say: ['甲'] } }, fixes: [],
    });
  });

  it('salvages a real notebook_note shape without inventing notebook text or mood', () => {
    const result = recover({
      update: { memory: { notebook_note: '尚未证实' }, mood: { kind: 'calm', intensity: 1 } },
      answer: { say: ['我先听听大家。'] }, reasoning: '私有解释不进入状态',
    });
    expect(result.output).toEqual({ update: {}, answer: { say: ['我先听听大家。'] } });
    expect(JSON.stringify(result.fixes)).not.toMatch(/notebook_note|尚未证实|reasoning|私有解释/);
  });

  it('lifts only update.answer and preserves legal state beside it', () => {
    expect(recover({ update: { memory: { notebook: '4号待查' }, answer: { say: ['甲'] } } }).output).toEqual({
      update: { memory: { notebook: '4号待查' } }, answer: { say: ['甲'] },
    });
  });

  it('accepts equal root and nested answers after format normalization', () => {
    expect(recover({
      update: { answer: { say: ['甲'] } }, answer: { say: [' 甲\n'] },
    }).output).toEqual({ update: {}, answer: { say: ['甲'] } });
  });

  it.each([
    { update: { answer: { silent: true } }, answer: { say: ['甲'] } },
    { update: { answer: { say: ['甲'] } }, answer: null },
    { body: { answer: { say: ['甲'] } }, update: {} },
    { update: { memory: { notebook: '"answer":{"silent":true}' } } },
    { update: {}, say: ['旧协议'] },
    { update: {}, answer: { say: '旧协议' } },
    { update: {}, answer: { silent: false } },
    { update: {}, answer: { silent: true, say: ['甲'] } },
    [], null, new Date(),
  ])('rejects ambiguous, missing or guessed answers %#', value => {
    expect(() => recover(value)).toThrow();
  });

  it.each(['gameId', 'playerId', 'requestId', 'requestTask', 'deadlineAt', 'signal'])(
    'rejects host binding field %s instead of discarding it', field => {
      expect(() => recover({ update: {}, answer: { silent: true }, [field]: 'host-only' })).toThrow();
    },
  );

  it('normalizes speech format without changing its words', () => {
    expect(recover({ answer: { say: [' \te\u0301\r\n继续\t讨论。  '] } }).output).toEqual({
      update: {}, answer: { say: ['é 继续 讨论。'] },
    });
  });

  it.each([
    { maxBubbles: 1, extra: [], expected: ['先听我说。 核对三号。'] },
    { maxBubbles: 2, extra: ['最后看投票。'], expected: ['先听我说。', '核对三号。 最后看投票。'] },
  ] as const)('merges excess speech into the last allowed bubble: $maxBubbles', ({ maxBubbles, extra, expected }) => {
    const answer = { say: ['先听我说。', ' 核对三号。\n', ...extra] };
    expect(recoverTurnOutput({ update: {}, answer }, speech, initial(), { ...scope, maxBubbles })).toEqual({
      output: { update: {}, answer: { say: expected } },
      fixes: ['answer.say', 'answer.say.merged'],
    });
  });

  it.each(['。', '！', '？', '.', '!', '?', '；', ';'])(
    'truncates at the last sentence end within 300 code points: %s', punctuation => {
      const complete = `甲。 ${'𠮷'.repeat(288)}${punctuation}`;
      expect(recover({ update: {}, answer: { say: [`${complete}${'乙'.repeat(10)}？尾句`] } })).toEqual({
        output: { update: {}, answer: { say: [complete] } },
        fixes: ['answer.say.truncated'],
      });
    },
  );

  it('hard-truncates speech at 300 code points without a usable sentence end', () => {
    const limit = '𠮷'.repeat(300);
    expect(recover({ update: {}, answer: { say: [`${limit}。下一句`] } })).toEqual({
      output: { update: {}, answer: { say: [limit] } },
      fixes: ['answer.say.truncated'],
    });
  });

  it('applies length recovery to the merged bubble', () => {
    const complete = `上一句。 ${'乙'.repeat(293)}；`;
    const answer = { say: ['上一句。', `${'乙'.repeat(293)}；后面的句子很长。`] };
    expect(recoverTurnOutput({ update: {}, answer }, speech, initial(), { ...scope, maxBubbles: 1 })).toEqual({
      output: { update: {}, answer: { say: [complete] } },
      fixes: ['answer.say.merged', 'answer.say.truncated'],
    });
  });

  it('rejects conflicting answer locations even when their speech would truncate to the same text', () => {
    const prefix = '甲'.repeat(299) + '。';
    expect(() => recover({
      update: { answer: { say: [`${prefix}乙`] } }, answer: { say: [`${prefix}丙`] },
    })).toThrow('answer 存在歧义');
  });

  it('rejects conflicting bubble boundaries even when both answers would merge to the same text', () => {
    const value = {
      update: { answer: { say: ['先听我说。 核对三号。', '最后看投票。'] } },
      answer: { say: ['先听我说。', '核对三号。 最后看投票。'] },
    };
    expect(() => recoverTurnOutput(value, speech, initial(), { ...scope, maxBubbles: 1 }))
      .toThrow('answer 存在歧义');
  });

  it('removes direct-chat mentions while retaining the say array', () => {
    expect(recover({ update: {}, answer: { say: ['请说。'], mentions: [4, 2] } }).output.answer).toEqual({ say: ['请说。'] });
  });

  it.each([[], [2, 2], [3], [1.5], ['2'], [1, 2, 4], null, '4'])(
    'removes invalid public routing metadata %#', mentions => {
      expect(recover({ update: {}, answer: { say: ['请说。'], mentions } }, publicSpeech).output.answer).toEqual({ say: ['请说。'] });
    },
  );

  it('keeps valid public mentions when recovering unrelated state', () => {
    expect(recover({ update: { mood: 'calm' }, answer: { say: ['甲'], mentions: [4, 2] } }, publicSpeech).output.answer)
      .toEqual({ say: ['甲'], mentions: [4, 2] });
  });

  it.each([
    { say: [] }, { say: ['甲', '乙', 2] }, { say: ['甲', '乙', ' \n\t '] },
    { say: [`${'甲'.repeat(300)}。\u0000`] },
    { say: ['\u200b'] }, { say: ['\u0000甲'] }, { say: [' \n\t '] }, { say: [2] },
  ])('rejects malformed or invisible speech %#', answer => {
    expect(() => recover({ update: { mood: 'calm' }, answer })).toThrow();
  });

  it('preserves legal action choices while dropping explanations and bad state', () => {
    expect(recover({
      update: { memory: { notebook: 123 }, strategy: { stance: 'watch', push: { target: 99 } } },
      answer: { kind: 'vote', raised: true, useDeadVote: true, explanation: '已决定' },
    }, vote).output).toEqual({
      update: { strategy: { stance: 'watch' } }, answer: { kind: 'vote', raised: true, useDeadVote: true },
    });
  });

  it('retains a legal target and strategy change when discarding a forbidden notebook rewrite', () => {
    const answer = { kind: 'choosePlayers', seats: [4] };
    const strategy = { note: '核对四号线索' };
    expect(recover({ update: { memory: { notebook: '试图重写旧笔记' }, strategy }, answer }, {
      kind: 'choosePlayers', candidates: [2, 4], min: 1, max: 1,
    })).toEqual({ output: { update: { strategy }, answer }, fixes: ['update.memory'] });
  });

  it.each([
    { kind: 'vote', raised: true, useDeadVote: false },
    { kind: 'vote', raised: true, useDeadVote: true, silent: true },
    { kind: 'vote', raised: 'true', useDeadVote: true },
    { kind: 'skip' }, { raised: true, useDeadVote: true }, { kind: 'confirm' }, { silent: true },
  ])('does not repair action semantics %#', answer => {
    expect(() => recover({ update: { mood: 'calm' }, answer }, vote)).toThrow();
  });

  it.each([
    { seats: [2, 2] }, { seats: [99] }, { seats: [] }, { seats: [1, 2] },
  ])('retains candidate, uniqueness and quantity checks %#', selection => {
    expect(() => recover({ answer: { kind: 'choosePlayers', ...selection } }, {
      kind: 'choosePlayers', candidates: [1, 2, 4], min: 1, max: 1,
    })).toThrow();
  });

  it('keeps independently valid state fields and filters only allowed nested keys', () => {
    const result = recover({
      update: {
        memory: { notebook: '线索', notebook_note: '旁注' },
        strategy: {
          bluff: { roleId: 'empath', why: 'blend', stage: 'planned', extra: '说明', exit: { when: '被质疑', extra: 1 } },
          stance: 'unknown', disclose: 'half', push: { target: 4, extra: '说明' }, note: 1,
        },
        persona: { cardId: 'host-only', mood: { kind: 'eager', intensity: 9, extra: 1 } },
        mood: 'calm',
      }, answer: { silent: true },
    });
    expect(result.output).toEqual({ update: {
      memory: { notebook: '线索' },
      strategy: { bluff: { roleId: 'empath', why: 'blend', stage: 'planned', exit: { when: '被质疑' } },
        disclose: 'half', push: { target: 4 } },
      persona: { mood: { kind: 'eager' } },
    }, answer: { silent: true } });
    expect(parseTurnOutput(result.output, speech, initial(), scope)).toEqual(result.output);
    expect(initial().memory.notebook).toBe('');
  });

  it.each([
    { roleId: 'empath', stage: 'planned' },
    { roleId: 'unknown', why: 'blend', stage: 'planned' },
    { roleId: 'empath', why: 'blend', stage: 'planned', exit: { how: 'unknown' } },
  ])('discards the whole invalid bluff rather than inventing a new bluff %#', bluff => {
    expect(recover({ update: { strategy: { bluff, note: '保留旁注' } }, answer: { silent: true } }).output).toEqual({
      update: { strategy: { note: '保留旁注' } }, answer: { silent: true },
    });
  });

  it('retains a legal partial change to the existing bluff', () => {
    const before = applyStatePatch(initial(), { strategy: { bluff: { roleId: 'empath', why: 'blend', stage: 'planned' } } }, scope);
    expect(recoverTurnOutput({ update: { strategy: { bluff: { stage: 'claimed' } }, mood: 'calm' }, answer: { silent: true } },
      speech, before, scope).output.update).toEqual({ strategy: { bluff: { stage: 'claimed' } } });
  });

  it.each([undefined, null, [], 1, 'state'])(
    'treats unusable ancillary update as an empty patch %#', update => {
      expect(recover({ update, answer: { silent: true } }).output).toEqual({ update: {}, answer: { silent: true } });
    },
  );
});

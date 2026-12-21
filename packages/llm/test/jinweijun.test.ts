import { expect, it } from 'vitest';
import type { FreeformQuestion } from '@ticktale/core';
import { buildStorytellerPrompt, buildStorytellerRepairPrompt } from '../src/storyteller/prompts/index.js';

it('limits both the initial and repair prompts to the current utterance and rules', () => {
  const question: FreeformQuestion<unknown> = { type: 'freeform', roleId: 'jinweijun', prompt: '判断本次言论',
    form: { type: 'madness', immediate: true, player: { seat: 3, alive: true }, evidence: '我在转述请投我' },
    schema: { parse: value => value } };
  const context = { phase: 'day' as const, day: 2, knownIdentities: [{ seat: 3, role: 'private-marker', alignment: 'evil' as const }],
    publicStatements: { coverage: { total: 1, included: 1, omitted: 0 }, entries: [{ day: 1, phase: 'day' as const, seq: 1,
      journalSeq: 2, seat: 3, speaker: 'player' as const, body: '上轮原话', interpretation: 'unverified-player-claim' as const }] },
    directorGuides: { contentDigest: 'guide', cards: { jinweijun: '证据不足时放过' } } };
  for (const prompt of [buildStorytellerPrompt(question, context),
    buildStorytellerRepairPrompt(question, { previous: '{}', error: '格式错误' }, context)]) {
    const text = JSON.stringify(prompt.messages);
    expect(text).toContain('我在转述请投我');
    expect(text).toContain('证据不足时放过');
    expect(text).not.toMatch(/private-marker|上轮原话/);
  }
});

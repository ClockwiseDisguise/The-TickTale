import { expect, it } from 'vitest';
import { collectQuality } from './player-quality/fixture.js';
import { PLAYER_TURN_PROTOCOL_VERSION } from '../src/player/types.js';

it.each(['cases', 'holdout'] as const)('captures current room requests and outputs for the offline %s review', async corpus => {
  const report = await collectQuality(corpus);
  expect(report.playerProtocol).toBe(PLAYER_TURN_PROTOCOL_VERSION);
  expect(report.playerBundleSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(report.verdict).toEqual({ winner: 'good', reason: 'all-demons-dead' });
  expect(report.cases).toHaveLength(3);
  for (const { call, review } of report.cases) {
    expect(call.messages.map(message => message.role)).toEqual(['system', 'user']);
    expect(JSON.parse(call.messages[1]!.content)).toEqual(call.input);
    expect(call.messages.map(message => message.content).join('')).not.toContain(review);
    expect(call.input.self.table.every(player => !('role' in player) && !('alignment' in player))).toBe(true);
    expect(call.input).not.toHaveProperty('historyTruncated');
    expect(call.input.contract).toMatchObject({ allowMemory: call.input.task.kind === 'speech', answer: { oneOf: expect.any(Array) } });
    expect(JSON.parse(String(call.output))).toEqual({ update: {}, answer: expect.any(Object) });
    expect(call.binding.gameId).toBeTruthy();
    expect(call.binding.requestId).toBeTruthy();
    expect(call.usage).toEqual({ prompt_tokens: 20, completion_tokens: 4 });
  }
  if (corpus === 'holdout') {
    const deadVote = report.cases.find(item => item.id === 'day-two-dead-vote')!.call;
    expect(deadVote.input.task).toMatchObject({ kind: 'vote', isDead: true, deadVoteAvailable: true });
    expect(JSON.parse(String(deadVote.output)).answer).toEqual({ kind: 'vote', raised: true, useDeadVote: true });
  }
});

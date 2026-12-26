import { describe, expect, it } from 'vitest';
import { parseSpeechAnswer } from '../src/player/chat.js';
import { snapshotPlayerContext, snapshotPlayerTask } from '../src/player/context.js';
import { context } from './player-fixtures.js';

it('preserves evil-group routing when copying a speech task and its authorized model history', () => {
  expect(snapshotPlayerTask({ kind: 'speech', channel: 'evil', trigger: 'reply' })).toEqual({ kind: 'speech', channel: 'evil', trigger: 'reply' });
  const input = context();
  const line = { id: 'evil-1', day: 1, phase: 'day', channel: 'evil', from: 3, text: '群内计划' } as const;
  const snapshot = snapshotPlayerContext({ ...input, privateChat: [line] });
  expect(snapshot.privateChat).toEqual([line]);
});

describe('parseSpeechAnswer', () => {
  it('keeps repeated, mechanically incorrect claims verbatim', () => {
    const say = ['我共情者，查到三名恶魔。', '我共情者，查到三名恶魔。'];
    expect(parseSpeechAnswer({ say })).toEqual({ say });
  });

  it('accepts silence as a separate answer', () => {
    expect(parseSpeechAnswer({ silent: true })).toEqual({ silent: true });
  });

  it('counts Unicode code points and preserves internal spacing', () => {
    const say = ['𠮷'.repeat(298) + ' 好'];
    expect(parseSpeechAnswer({ say })).toEqual({ say });
    expect(parseSpeechAnswer({ say: ['𠮷'] })).toEqual({ say: ['𠮷'] });
  });

  it.each([
    { kind: 'public', body: '我先听。' },
    { say: '我先听。' },
    { say: ['我先听。'], followUps: [] },
    { say: ['我先听。'], to: 2 },
    { say: ['我先听。'], silent: true },
    { silent: true, mentions: [1] },
    { silent: false },
    {},
    { say: [] },
    { say: ['甲', '乙', '丙'] },
    { say: [1] },
    { say: [''] },
    { say: [' '] },
    { say: [' 我先听。'] },
    { say: ['我先听。 '] },
    { say: ['有效气泡', '甲\n乙'] },
    { say: ['甲\u2028乙'] },
    { say: ['甲\u200b乙'] },
    { say: ['\ud800'] },
    { say: ['e\u0301'] },
    { say: ['𠮷'.repeat(301)] },
  ])('rejects an invalid speech shape or transport value %#', answer => {
    expect(() => parseSpeechAnswer(answer)).toThrow();
  });
});

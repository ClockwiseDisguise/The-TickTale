import { expect, it } from 'vitest';
import { createSpeechWakeRouter, planSpeechWake, type SpeechWakeCandidate } from '../../src/application/ai-player/runtime/speech-wake-router.js';

const roster = [
  { seat: 1, name: '真人' }, { seat: 2, name: '阿岚' }, { seat: 3, name: 'Bob' }, { seat: 5, name: '小五' },
  { seat: 11, name: '十一席' },
];
const candidates: readonly SpeechWakeCandidate[] = [
  { playerId: 'a', seat: 2, roleId: 'empath', bluffRoleId: null, pushTarget: null, lastSpokeAt: 20 },
  { playerId: 'b', seat: 3, roleId: 'imp', bluffRoleId: 'fortune-teller', pushTarget: null, lastSpokeAt: 100 },
  { playerId: 'c', seat: 5, roleId: null, bluffRoleId: null, pushTarget: null },
  { playerId: 'd', seat: 11, roleId: 'poisoner', bluffRoleId: null, pushTarget: null, lastSpokeAt: 40 },
];
const event = (text: string, patch = {}) => ({ senderId: 'human', senderSeat: 1, text, ai: false, ...patch });

it.each([
  ['3号先说，十一号接着，@2补充。', ['b', 'd', 'a']],
  ['2、5，轮到你们。', ['a', 'c']],
  ['阿岚先说，Bob补一句。', ['a', 'b']],
  ['三号再报一遍，3号不用重复。', ['b']],
  ['OK.3号先说。', ['b']],
  ['好．3号先说。', ['b']],
  ['2、5只说结论。', ['a', 'c']],
  ['2、5组队核对。', ['a', 'c']],
])('routes literal seat and seated-name anchors in mention order: %s', (text, expected) => {
  const plan = planSpeechWake(event(text), candidates, roster);
  expect(plan.anchored).toBe(true);
  expect(plan.wakes.map(wake => wake.playerId)).toEqual(expected);
  expect(plan.wakes.every(wake => wake.priority === 0)).toBe(true);
});

it.each(['你怎么看？', '我有2、5条线索。', '有2、5个可能。', '有2、5张票。', '等2、5分钟。',
  '有2、5种角色。', '有2、5组线索。', '2、5.5票。', '1.3号。', '@3.5', '2个人昨晚死了。', '编号123号。', 'Bobby先说。']) (
  'uses hot/cold fallback without guessing pronouns, quantities or name substrings: %s', text => {
    const plan = planSpeechWake(event(text), candidates, roster);
    expect(plan.anchored).toBe(false);
    expect(plan.parallel).toBe(true);
    expect(plan.wakes).toEqual([
      { playerId: 'b', priority: 0, reason: 'hot' },
      { playerId: 'c', priority: 2, reason: 'cold' },
    ]);
  },
);

it('orders direct names before own/bluff roles before push relations', () => {
  const seats = candidates.map(row => row.playerId === 'd' ? { ...row, pushTarget: 1 } : row);
  const plan = planSpeechWake(event('5号，你怎么看共情者和占卜？'), seats, roster);
  expect(plan.wakes.map(wake => [wake.playerId, wake.priority, wake.reason])).toEqual([
    ['c', 0, 'seat'], ['a', 1, 'role'], ['b', 1, 'role'], ['d', 2, 'relation'],
  ]);
});

it('wakes own and bluff roles from AI text without structured mentions', () => {
  const plan = planSpeechWake(event('共情者和占卜怎么看？5号和十一席呢？', { ai: true }), candidates, roster);
  expect(plan).toEqual({ anchored: true, parallel: false, wakes: [
    { playerId: 'c', priority: 0, reason: 'seat' },
    { playerId: 'd', priority: 0, reason: 'seat' },
    { playerId: 'a', priority: 1, reason: 'role' },
    { playerId: 'b', priority: 1, reason: 'role' },
  ] });
});

it.each([false, true])('routes experimental Balloonist mentions to real and bluff roles (AI: %s)', ai => {
  const seats = candidates.map(row => row.playerId === 'a' ? { ...row, roleId: 'balloonist' }
    : row.playerId === 'b' ? { ...row, bluffRoleId: 'balloonist' } : row);
  expect(planSpeechWake(event('气球驾驶员请按顺序报一下读数。', { ai }), seats, roster)).toEqual({
    anchored: true, parallel: false, wakes: [
      { playerId: 'a', priority: 1, reason: 'role' }, { playerId: 'b', priority: 1, reason: 'role' },
    ],
  });
});

it('deduplicates AI mentions in order before role wakes and excludes the sender', () => {
  const plan = planSpeechWake(event('共情者和占卜都来。', { ai: true, senderId: 'd', mentions: [5, 3, 5, 99, 11] }), candidates, roster);
  expect(plan.wakes).toEqual([
    { playerId: 'c', priority: 0, reason: 'seat' },
    { playerId: 'b', priority: 0, reason: 'seat' },
    { playerId: 'a', priority: 1, reason: 'role' },
  ]);
});

it.each([false, true])('routes registered local role aliases to own and bluff candidates (AI: %s)', ai => {
  const seats = candidates.map(row => row.playerId === 'a' ? { ...row, roleId: 'evil-twin' }
    : row.playerId === 'b' ? { ...row, bluffRoleId: 'nodashii' } : row);
  const plan = planSpeechWake(event('镜像双子和诺 - 达鲺的说法需要核对。', { ai }), seats, roster);
  expect(plan).toEqual({ anchored: true, parallel: false, wakes: [
    { playerId: 'a', priority: 1, reason: 'role' },
    { playerId: 'b', priority: 1, reason: 'role' },
  ] });
});

it('merges AI structured mentions first and then explicit seats and nicknames', () => {
  const plan = planSpeechWake(event('2号和Bob都来。', { ai: true, mentions: [5, 99, 2, 1, 5] }), candidates, roster);
  expect(plan).toEqual({ anchored: true, parallel: false, wakes: [
    { playerId: 'c', priority: 0, reason: 'seat' },
    { playerId: 'a', priority: 0, reason: 'seat' },
    { playerId: 'b', priority: 0, reason: 'seat' },
  ] });
  expect(planSpeechWake(event('你怎么看'), [candidates[1]!], roster).wakes).toHaveLength(1);
});

it.each([
  ['structured only', '', [2]],
  ['body only', '我就是2号', undefined],
  ['both', '我是二号', [2, 2, 99]],
] as const)('keeps a self-only AI reference anchored without a cold relay (%s)', (_, text, mentions) => {
  const plan = planSpeechWake(event(text, { ai: true, senderId: 'a', senderSeat: 2, mentions }), candidates, roster);
  expect(plan).toEqual({ anchored: true, parallel: false, wakes: [] });
});

it('leaves an AI reference to absent seats unanchored', () => {
  const plan = planSpeechWake(event('99号', { ai: true, senderId: 'a', senderSeat: 2, mentions: [99] }), candidates, roster);
  expect(plan).toEqual({ anchored: false, parallel: false, wakes: [{ playerId: 'c', priority: 2, reason: 'cold' }] });
});

it('chooses the longest overlapping nickname and respects accented Latin name boundaries', () => {
  const names = [{ seat: 2, name: '阿岚' }, { seat: 3, name: '小阿岚' }, { seat: 5, name: 'Ana' }, { seat: 11, name: 'Anaïs' }];
  expect(planSpeechWake(event('小阿岚先说，Anaïs再说。'), candidates, names).wakes.map(row => row.playerId)).toEqual(['b', 'd']);
});

it('debounces each human burst, deduplicates sequence numbers even while typing', () => {
  let now = 0;
  const router = createSpeechWakeRouter({ now: () => now });
  const input = (seq: number, text: string, senderId = 'human') => ({ seq, senderId, text, ai: false, phase: 'day1', listeners: ['a', 'b'], at: now });
  expect(router.observe(input(1, '3号'))).toBe(true);
  now = 1000;
  expect(router.observe(input(2, '再说一遍'))).toBe(true);
  expect(router.observe(input(2, '重复事件'))).toBe(false);
  now = 2199;
  expect(router.flush(false)).toEqual([]);
  now = 2200;
  expect(router.flush(true)).toMatchObject([{ seq: 2, text: '3号\n再说一遍', observedAt: 0, at: 1000 }]);
  expect(router.hasPending()).toBe(false);
  expect(router.flush(false)).toEqual([]);
});

it('keeps speakers separate, releases AI immediately and clears old phase bursts', () => {
  let now = 0;
  const router = createSpeechWakeRouter({ now: () => now });
  const input = (seq: number, senderId: string, ai: boolean, phase = 'day1') =>
    ({ seq, senderId, ai, phase, text: senderId, at: now, listeners: ['a'] });
  router.observe(input(1, 'human', false));
  router.observe(input(2, 'human2', false));
  router.observe(input(3, 'a', true));
  expect(router.flush(false).map(row => row.senderId)).toEqual(['a']);
  now = 1750;
  expect(router.flush(false).map(row => row.senderId)).toEqual(['human', 'human2']);
  router.observe(input(4, 'human', false));
  router.observe(input(5, 'human', false, 'day2'));
  now = 3500;
  expect(router.flush(false)).toMatchObject([{ seq: 5, phase: 'day2' }]);
  router.observe(input(6, 'human', false, 'day2'));
  router.clear();
  expect(router.hasPending()).toBe(false);
});

it('accepts late AI receipt metadata and keeps only common listeners in a human burst', () => {
  let now = 0;
  const router = createSpeechWakeRouter({ now: () => now });
  router.observe({ seq: 2, senderId: 'human', ai: false, phase: 'day', text: '2号', at: now, listeners: ['a', 'b'] });
  expect(router.observe({ seq: 1, senderId: 'bot', ai: true, phase: 'day', text: '', mentions: [3], at: now, listeners: ['a'] })).toBe(true);
  expect(router.flush(false)).toMatchObject([{ seq: 1, mentions: [3] }]);
  now = 500;
  router.observe({ seq: 3, senderId: 'human', ai: false, phase: 'day', text: '继续', at: now, listeners: ['b', 'c'] });
  now = 2250;
  expect(router.flush(false)).toMatchObject([{ seq: 3, listeners: ['b'] }]);
});

it('retains separate AI group mentions before the next flush', () => {
  const router = createSpeechWakeRouter({ now: () => 0 });
  const source = { senderId: 'bot', ai: true, phase: 'day', text: '', at: 0, listeners: ['a', 'b'] };
  router.observe({ ...source, seq: 1, mentions: [2] });
  router.observe({ ...source, seq: 2, mentions: [5] });
  expect(router.flush(false).map(row => [row.seq, row.mentions])).toEqual([[1, [2]], [2, [5]]]);
});

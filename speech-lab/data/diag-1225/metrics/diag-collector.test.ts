import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { GameDto, JournalPageDto } from '../../../../packages/protocol/src/index.js';
import { createApiLookup, parseApiAnswer } from './diagnostic-dns.js';
import { canOpenHumanChat, createCollector, mentionsSeat, usageOf } from './diag-collector.js';

test('a stale chat stage cannot trigger a night opening, and day chat gives AI time to speak', () => {
  const day = { phase: 'day', dayStage: 'chat' } as const;
  assert.equal(canOpenHumanChat({ ...day, phase: 'night' }, 3, 30_000), false);
  assert.equal(canOpenHumanChat(day, 1, 18_000), false);
  assert.equal(canOpenHumanChat(day, 2, 5_000), true);
  assert.equal(canOpenHumanChat(day, 0, 18_001), true);
});

test('诊断域名解析只接受预设主机的完整 A 记录集，使用最短有效期', async () => {
  const query = { name: 'api.openai.com.', type: 1 };
  const row = { ...query, TTL: 27, data: '192.0.2.1' };
  const answer = { Status: 0, TC: false, Question: [query], Answer: [row, { ...row, TTL: 9, data: '192.0.2.2' }] };
  assert.deepEqual(parseApiAnswer(JSON.stringify(answer), 1000), {
    expiresAt: 10_000, addresses: [{ address: '192.0.2.1', family: 4 }, { address: '192.0.2.2', family: 4 }],
  });
  for (const override of [{ Status: 2 }, { TC: true }, { Answer: [] }, { Answer: [row, { ...row, name: 'example.org.' }] },
    { Answer: [{ ...row, data: 'invalid' }] }, { Question: [{ ...query, type: 28 }] }]) {
    assert.throws(() => parseApiAnswer(JSON.stringify({ ...answer, ...override }), 0));
  }
  const controller = new AbortController();
  try { await assert.rejects(createApiLookup(controller.signal)('example.org'), /Unexpected API hostname/); }
  finally { controller.abort(); }
});

test('模拟真人点名识别独立座号、空格与全角字符，避免 11 号被 1 号接话', () => {
  for (const text of ['1号怎么看', '问下１ 号', '＠１ 你说', '@ 1']) assert.equal(mentionsSeat(text, 1), true, text);
  for (const text of ['11号说', '１２ 号', '@11', '@ 12号']) assert.equal(mentionsSeat(text, 1), false, text);
  assert.equal(mentionsSeat('问11号', 11), true);
});

test('区分缓存命中为零、缺失、越界和确实命中，保留完整输入分母', () => {
  const usage = { prompt_tokens: 1000, completion_tokens: 30 };
  assert.deepEqual(usageOf({ ...usage, prompt_tokens_details: { cached_tokens: 864 } }),
    { inputTokens: 1000, outputTokens: 30, cachedInputTokens: 864 });
  assert.equal(usageOf({ ...usage, prompt_cache_hit_tokens: 0 })?.cachedInputTokens, 0);
  assert.equal(usageOf(usage)?.cachedInputTokens, null);
  assert.equal(usageOf({ ...usage, prompt_cache_hit_tokens: 1001 })?.cachedInputTokens, null);
  assert.equal(usageOf(undefined), null);
});

function day(players: GameDto['players'], voting: GameDto['voting'] = null): GameDto {
  return {
    id: 'fixture', dayNumber: 1, lifecycle: 'running', phase: 'day', dayStage: voting ? 'vote' : 'chat',
    players, voting, busy: !!voting, journalEpoch: 'fixture', journalHead: 0, decisions: [], actions: [],
    nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
  };
}

test('按实际发生时刻保留转阵营、死亡与复活，重复轮询和终局重放不重复记账', () => {
  let clock = 1000;
  const collector = createCollector(() => clock, clock);
  const player = { seat: 2, role: 'snakecharmer', alignment: 'good' as const, alive: true };
  collector.observe(day([player]));
  collector.observe(day([player]));
  clock += 400;
  const demon = { ...player, role: 'fanggu', alignment: 'evil' as const };
  collector.observe(day([demon]));
  const change: JournalPageDto['entries'][number] = {
    seq: 7, id: 'change', day: 1, phase: 'day', category: 'state', audience: { kind: 'truth' },
    event: { type: 'alignment.changed', seat: 2, before: 'good', after: 'evil' },
  };
  collector.journal(change);
  clock += 300;
  collector.observe(day([{ ...demon, alive: false }]));
  clock += 200;
  collector.observe(day([demon]));
  collector.journal(change);
  assert.deepEqual(collector.data.roleHistory.map(h => [h.atMs, h.players[0]?.alignment, h.players[0]?.alive]),
    [[0, 'good', true], [400, 'evil', true], [700, 'evil', false], [900, 'evil', true]]);
  assert.equal(collector.data.roleEvents.length, 1);
  assert.equal(collector.data.roleEvents[0]?.atMs, 400);
});

test('忙碌期保留首两席真实顺序与光标期限，快捷票和被取消的预取分别落到终态', () => {
  let clock = 10_000;
  const collector = createCollector(() => clock, clock);
  const vote = { id: 'v1', nominator: 4, nominee: 2, order: [4, 5, 1, 2], cursor: 0,
    threshold: 3, deadline: 15_000, ballots: [] };
  collector.observe(day([], vote));
  collector.observe(day([], vote));
  const common = { day: 1, stage: 'vote', taskKind: 'vote', startedAt: clock, nominator: 4, nominee: 2 } as const;
  collector.trace({ ...common, requestId: 'v1-short', seat: 4, orderIndex: 0, route: 'shortcut', raised: true,
    attempts: 0, inputChars: 0, latencyMs: 0, finishedAt: clock, modelOutcome: 'skip',
    acceptedOutcome: 'accepted', publishedOutcome: 'published' });
  clock += 5000;
  collector.observe(day([], { ...vote, cursor: 1, deadline: 20_000 }));
  collector.trace({ ...common, requestId: 'v1-model', seat: 5, orderIndex: 1, route: 'model', prefetched: true,
    attempts: 1, inputChars: 4600, latencyMs: 5000, finishedAt: clock, modelOutcome: 'timeout',
    acceptedOutcome: 'rejected', publishedOutcome: 'dropped', cancelReason: 'deadline_exceeded' });
  assert.deepEqual(collector.data.voteStarts.map(v => v.order.slice(0, 2)), [[4, 5]]);
  assert.deepEqual(collector.data.voteCursors.map(v => [v.cursor, v.atMs, v.deadlineMs]),
    [[0, 0, 5000], [1, 5000, 10000]]);
  assert.deepEqual(collector.data.audit.map(e => [e.atMs, e.requestId, e.route, e.publishedOutcome, e.cancelReason]),
    [[0, 'v1-short', 'shortcut', 'published', undefined], [5000, 'v1-model', 'model', 'dropped', 'deadline_exceeded']]);
});

test('单向镜像双子读数不能判定配对，只采集互相获知身份的两席编号', () => {
  const collector = createCollector(() => 75, 50);
  const tell = (seq: number, from: number, to: number, role: string) => collector.journal({
    id: String(seq), seq, day: 0, phase: 'night', category: 'ability', audience: { kind: 'seat', seat: from },
    event: { type: 'information.received', recipientSeat: from, channel: 'ability',
      actualMessage: { type: 'playerRole', player: { seat: to }, role } },
  });
  tell(1, 1, 3, 'eviltwin');
  assert.equal(collector.data.twinPairs.length, 0);
  tell(2, 3, 8, 'artist');
  tell(3, 8, 3, 'eviltwin');
  assert.deepEqual(collector.data.twinPairs, [{ atMs: 25, seq: 3, day: 0, phase: 'night', evilSeat: 3, goodSeat: 8 }]);
});

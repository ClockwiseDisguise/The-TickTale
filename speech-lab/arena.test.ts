import assert from 'node:assert/strict';
import test from 'node:test';
import { guideRequest, runArena, runProbes, type ArenaEvent, type ArenaVariant } from './arena.js';

const baseline: ArenaVariant = { id: 'v0', focus: 'reply', level: 0, guide: '' };

test('同一公开前缀只增强指定发言任务，不引用私聊或未投递资料', () => {
  const wire = (task: object) => JSON.stringify({ messages: [
    { role: 'system', content: '原有规则' },
    { role: 'user', content: JSON.stringify({
      day: 2, self: { seat: 2 },
      task,
      publicLedger: { days: [], yesterdayNominations: [
        { nominator: 3, nominee: 4, votes: 1, yesVoters: [3], outcome: 'failed' },
      ] },
      publicChat: [
        { day: 1, entries: [{ from: 2, text: '我还想等一轮' }] },
      ],
      recentPublicChat: [
        { day: 2, entries: [
          { from: 1, text: '2 号，你会举手吗？' },
          { from: 2, text: '11号，我听见了。' },
          { from: 6, text: '12号，你会举手吗？' },
        ] },
      ],
      privateChat: [{ day: 2, entries: [{ channel: 'direct', from: 5, text: '2号，你的私聊呢？' }] }],
      persona: { temperament: '直率', rhythm: '先问后说', underPressure: '说短句' },
    }) },
  ] });
  const body = wire({ kind: 'speech', channel: 'public', prompt: '轮到你了' });
  const variant = { ...baseline, level: 1, guide: '想想前面的发言。' };
  const request = (focus: ArenaVariant['focus']) =>
    JSON.parse(JSON.parse(guideRequest(body, { ...variant, focus })).messages[1].content);
  assert.equal(guideRequest(body, baseline), body);
  for (const task of [{ kind: 'vote' }, { kind: 'speech', channel: 'direct' }, { kind: 'speech', channel: 'evil' }]) {
    assert.equal(guideRequest(wire(task), variant), wire(task));
  }
  assert.equal(request('reply').task.prompt, '轮到你了\n想想前面的发言。');
  assert.equal(request('reply').publicContext.最近点名提问.seat, 1);
  assert.equal(request('memory').publicContext.本席公开原话.text, '我还想等一轮');
  assert.deepEqual(request('memory').publicContext.公开票型,
    { day: 1, nominator: 3, nominee: 4, votes: 1, yesVoters: [3], outcome: 'failed' });
  assert.deepEqual(request('style').publicContext, { 本席性格: '直率', 本席表达习惯: '先问后说', 受压时的表现: '说短句' });
  for (const focus of ['reply', 'memory', 'style'] as const) {
    assert.doesNotMatch(JSON.stringify(request(focus).publicContext), /私聊/u);
  }
});

test('八席离线局可逐事件复跑，真实公开票型与随后发言一致', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', () => { throw Error('离线测试禁止联网'); });
  const play = async (variant: ArenaVariant) => {
    const events: ArenaEvent[] = [];
    const result = await runArena({
      seed: 200, variant, signal: new AbortController().signal,
      onEvent: event => events.push(event), checkpoint: async () => {},
    });
    assert.equal(result.mode, 'scripted');
    assert.equal(result.reason, 'outcome');
    assert.ok(result.transmissions > 0);
    return events;
  };
  const first = await play(baseline);
  assert.deepEqual(await play(baseline), first);
  const speech = first.filter(event => event.kind === 'speech');
  assert.equal(new Set(speech.map(event => event.seat)).size, 8);
  assert.ok(speech.every(event => event.seat && /[\p{Script=Han}]/u.test(event.text)));
  assert.ok(first.every((event, index) => !index || first[index - 1]!.at <= event.at));
  assert.doesNotMatch(JSON.stringify(first), /accountId|roleId|winner|alignment|私聊|阵营|底牌|恶魔获胜/u);
  const votes = first.filter(event => event.kind === 'vote');
  assert.ok(votes.length);
  for (const vote of votes) {
    assert.ok(first.some(row => row.kind === 'nomination' && row.day === vote.day &&
      row.seat === vote.seat && row.target === vote.target && row.at < vote.at));
    assert.equal(vote.voters?.length, Number(vote.text.match(/获(\d+)票/u)?.[1]));
  }
  assert.ok(first.some(row => row.kind === 'death'));
  const candidate = await play({ ...baseline, focus: 'memory', level: 1 });
  const comments = candidate.filter(row => row.kind === 'speech' && /^第\d+天投\d+号/u.test(row.text));
  assert.ok(comments.length);
  for (const comment of comments) {
    const [, day, target] = comment.text.match(/第(\d+)天投(\d+)号/u)!;
    const previous = candidate.find(row => row.kind === 'vote' && row.day === Number(day) && row.target === Number(target));
    assert.ok(previous && previous.day < comment.day);
    assert.equal(previous.voters?.includes(comment.seat!), !/没投|没举手/u.test(comment.text.split('，')[1]!));
  }
  assert.equal(outbound.mock.callCount(), 0);
});

test('暂停检查点阻断推进，取消后没有新增送达', async () => {
  const controller = new AbortController();
  const events: ArenaEvent[] = [];
  let pumps = 0;
  await assert.rejects(runArena({
    seed: 201, variant: baseline, signal: controller.signal,
    onEvent: event => events.push(event),
    checkpoint: async () => { if (++pumps === 3) controller.abort(); },
  }), { name: 'AbortError' });
  assert.equal(pumps, 3);
  assert.equal(events.filter(row => row.kind === 'speech').length, 0);
});

test('六题共用前情，保留沉默和历史举手不同的反例', async () => {
  const options = { seed: 200, base: baseline, signal: new AbortController().signal, checkpoint: async () => {} };
  const play = (focus: ArenaVariant['focus']) => runProbes({ ...options, candidate: { ...baseline, focus, level: 1 } });
  const reply = await play('reply');
  const memory = await play('memory');
  const style = await play('style');
  assert.equal(new Set(reply.map(test => JSON.stringify(test.prefix))).size, 6);
  assert.ok(reply.some(row => !row.a.length && !row.b.length));
  for (const cases of [memory, style, reply]) {
    assert.deepEqual(cases.map(({ prefix, a }) => ({ prefix, a })), reply.map(({ prefix, a }) => ({ prefix, a })));
    assert.ok(cases.some(({ a, b }) => a[0]?.text !== b[0]?.text));
  }
  const ballotCases = memory.filter(row => row.prefix.some(e => e.kind === 'vote'));
  assert.equal(ballotCases.length, 2);
  assert.deepEqual(ballotCases[0]!.prefix.filter(e => e.kind !== 'vote'), ballotCases[1]!.prefix.filter(e => e.kind !== 'vote'));
  assert.notEqual(ballotCases[0]!.b[0]?.text, ballotCases[1]!.b[0]?.text);
});

test('短题只给模拟网关发送同一公开前缀，逐侧检查暂停，失败不重试', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', () => { throw Error('模拟网关禁止联网'); });
  const references: ArenaEvent[][] = [[
    { kind: 'speech', day: 1, at: 1000, seat: 2, text: '7号，你想先听谁报信息？' },
    { kind: 'speech', day: 1, at: 2000, seat: 7, text: '不可见的未来回答' },
  ]];
  const options = { seed: 201, base: baseline, references, signal: new AbortController().signal,
    candidate: { ...baseline, level: 1, guide: '先看看有没有人问你。' } };
  const requests: string[] = [];
  let checks = 0;
  const checkpoint = async () => { checks++; };
  const result = await runProbes({ ...options, checkpoint, live: { model: 'mock', fetch: async (url, init) => {
    assert.equal(new URL(url).hostname, 'scripted.invalid');
    assert.equal(checks, requests.length + 1);
    const wire = JSON.parse(init.body);
    assert.equal(wire.max_tokens, 768);
    const prompt = wire.messages[1].content;
    assert.doesNotMatch(prompt, /不可见的未来回答|privateChat|roleId|winner|variant/u);
    requests.push(prompt);
    const answer = requests.length % 2 ? { silent: true } : { say: ['先听我旁边的。'] };
    return Response.json({ choices: [{ message: { content: JSON.stringify({ update: {}, answer }) } }] });
  } } });
  assert.equal(requests.length, 12);
  for (let i = 0; i < requests.length; i += 2) {
    const a = JSON.parse(requests[i]!);
    const b = JSON.parse(requests[i + 1]!);
    assert.ok(a.publicChat.length);
    assert.deepEqual(a.publicChat, b.publicChat);
    assert.deepEqual(a.publicLedger, b.publicLedger);
    assert.deepEqual(a.dayCourt, b.dayCourt);
    assert.deepEqual(a.board, b.board);
    assert.deepEqual(a.self, b.self);
    assert.deepEqual(a.persona, b.persona);
    assert.equal(a.task.prompt, undefined);
    assert.equal(b.task.prompt, options.candidate.guide);
  }
  assert.ok(result.every(row => row.a.length === 0 && row.b[0]?.text === '先听我旁边的。'));
  assert.deepEqual(result.at(-1)!.prefix, references[0]!.slice(0, 1));
  assert.equal(result.at(-1)!.b[0]?.seat, 7);
  let attempts = 0;
  await assert.rejects(runProbes({ ...options, checkpoint, live: { model: 'mock', fetch: async () => {
    attempts++;
    return new Response(null, { status: 429 });
  } } }), /HTTP 429/u);
  assert.equal(attempts, 1);
  assert.equal(outbound.mock.callCount(), 0);
});

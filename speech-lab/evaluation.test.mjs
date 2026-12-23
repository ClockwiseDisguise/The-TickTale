import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { anonymousPair, assess, judge, judgeCases, screenSample } from './evaluation.mjs';

const say = (seat, text) => ({ kind: 'speech', day: 1, seat, text, at: 5000 });
const start = { kind: 'phase', day: 1, text: '第1天', at: 0 };
const question = say(1, '２号，你为什么不投？');
const reply = say(2, '我觉得你的判断还缺依据。');
const other = say(3, '能不能先听听他说？');
const table = [start, question, other, say(3, '我还没说完。'), say(4, '有道理。'), reply];

test('点名后按发言轮次计算接话，连续气泡只占一轮，证据指向原始事件', () => {
  const silent = [...table.slice(0, -1), say(5, '时间到了。'), reply];
  const result = assess(table, silent);
  assert.equal(result.left.messages, 5);
  assert.equal(result.left.speakers, 4);
  assert.equal(result.left.replyRate, 1);
  assert.equal(result.right.replyRate, 0);
  assert.ok(result.evidence.some(({ side, index }) => side === 'left' && index === 5));
  assert.match(result.reason, /离线/);
});

test('没有完整的观察窗口、目标有歧义或发言跨阶段时均记为缺样', () => {
  for (const events of [
    [question, other, say(4, '嗯。')],
    [question, other, start, reply, other, say(4, '嗯。')],
    [say(1, '2号和3号怎么看？'), reply, other, say(4, '嗯。')],
    [question, ...table.slice(2).map(event => ({ ...event, day: 2 }))],
  ]) {
    assert.equal(assess(events, []).left.replyRate, null);
  }
  assert.equal(assess([], table).choice, 'unknown');
});

test('离线重复提示能换边复核，短应答不计复读，真人参考按独立局汇总', () => {
  const repeat = [start, reply, say(6, '我觉得你的判断还缺依据!'), other, say(1, '好'), say(2, '好')];
  const sample = { accepted: true, events: table, fingerprint: 'a' };
  const result = assess(table, repeat, [sample, sample, { accepted: false, events: repeat }]);
  assert.equal(result.right.repeats, 1);
  assert.ok(result.evidence.some(({ side, index }) => side === 'right' && index === 2));
  assert.equal(result.reference.games, 1);
  assert.equal(result.reference.replyRate, 1);
  assert.equal(result.choice, 'left');
  assert.equal(assess(repeat, table).choice, 'right');
  assert.equal(assess(table, table).choice, 'tie');
});

const input = {
  title: '暗流涌动 八人全程',
  bvid: 'BV1Fa4y1N7Pn',
  transcript: `00:00 开局 第1天
00:05 1号：2号，你刚才为什么不信我？
00:06 解说：最后2号会死。
00:07 【底牌】2号是小恶魔。
00:10 2号：你前后说法不一样。
00:15 3号：我先听完再表态。
00:20 4号：我想先投2号。
00:25 5号：我还没想好。
00:30 6号：2号刚刚解释过了。
00:35 7号：我也先观望。
00:40 8号：听听2号的辩护。
00:45 4号提名2号
00:50 2号：我从头到尾只怀疑1号。
00:55 投票 2号：1、4、5、7
01:00 游戏结束 善良阵营获胜
01:05 复盘：3号是厨师。`,
};

test('仅保留可定位的匿名公聊和实际票型，去重忽略来源、时间偏移和标点', () => {
  const sample = screenSample(input);
  assert.equal(sample.accepted, true, sample.reason);
  assert.equal(sample.events[1].at, 5000);
  assert.equal(sample.events[1].text, '2号，你刚才为什么不信我？');
  assert.equal(sample.events.at(-3).seat, 2);
  assert.deepEqual(sample.events.at(-2).voters, [1, 4, 5, 7]);
  assert.equal(sample.events.at(-2).target, 2);
  assert.equal(sample.events.at(-1).at, 60_000);
  assert.doesNotMatch(JSON.stringify(sample), /transcript|解说|最后|小恶魔|厨师|获胜/);
  const repost = screenSample({
    title: '八人实录', bvid: 'BV1cM411C7ZL',
    transcript: input.transcript.replaceAll('。', '！').replace('00:05', '00:00:04'),
  });
  assert.equal(repost.fingerprint, sample.fingerprint);
  const different = screenSample({ ...input, transcript: input.transcript.replace('1、4、5、7', '1、4') });
  assert.notEqual(different.fingerprint, sample.fingerprint);
});

test('隔离缺段、明显剪辑、席位不清、票型矛盾、时间倒退和混合多局，不保存原文', () => {
  for (const transcript of [
    '', input.transcript.split('01:00')[0], input.transcript.replace('1天', '3天'),
    input.transcript.replace('7号：', '9号：'), input.transcript.replace('8号：', '6号：'),
    input.transcript.replace('4号提名2号', '4号提名5号'), input.transcript.replace('1、4', '4、4'),
    input.transcript.replace('00:55', '00:25'), input.transcript.replace('00:07', '00:07 跳剪\n00:07'),
    input.transcript + '\n01:10 开局 第1天',
  ]) {
    const sample = screenSample({ ...input, transcript });
    assert.equal(sample.accepted, false);
    assert.deepEqual(sample.events, []);
    assert.ok(sample.reason && !sample.transcript);
  }
  assert.equal(screenSample({ ...input, bvid: 'not-a-bvid' }).accepted, false);
});

const verdict = {
  choice: 'left', reason: '左边的追问得到了回应。', evidence: [
    { side: 'left', index: 5, note: '解释没有投票的原因' },
    { side: 'right', index: 1, note: '提出追问' },
  ],
};
const success = { status: 'SUCCESS', structured_output: verdict, num_turns: 1, usage: { input_tokens: 90, output_tokens: 21 } };

test('匿名题只带公开字段，清除胜方、诊断和时间，保留玩家声称的身份和原索引', () => {
  const ballot = { kind: 'vote', day: 1, target: 5, text: '5号获3票，1、2、4号举手，门槛3票，平票。' };
  const pair = anonymousPair([
    { ...start, version: '私有标记' },
    { kind: 'action', day: 1, text: '内部策略 私有标记' },
    { ...say(5, '我才是厨师。'), role: '小恶魔', model: '私有标记' },
    { kind: 'phase', day: 1, text: '游戏结束 善良阵营获胜' },
    ballot,
    { kind: 'vote', day: 1, target: 8, voters: [2], text: '私有标记' },
  ], table);
  assert.doesNotMatch(JSON.stringify(pair), /私有标记|小恶魔|获胜|"at"/);
  assert.deepEqual(pair.left.find(row => row.index === 2), {
    kind: 'speech', day: 1, index: 2, seat: 5, text: '我才是厨师。',
  });
  assert.equal(pair.left.find(row => row.index === 4)?.text, ballot.text);
  assert.deepEqual(pair.left.find(row => row.index === 5)?.voters, [2]);
});

test('agy 默认关闭，开启后通过独立临时目录发送匿名题并清理，只接收结构化判词', async t => {
  let request;
  t.mock.method(childProcess, 'execFile', (command, args, options, callback) => {
    const schema = JSON.parse(readFileSync(args[args.indexOf('--json-schema') + 1], 'utf8'));
    request = { command, args, options, schema };
    callback(null, JSON.stringify(success), '');
  });
  await assert.rejects(judge(table, table, { model: 'demo' }), /未开启/);
  const options = { allowNetwork: true, model: 'demo' };
  await assert.rejects(judge(table, table, { ...options, signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(request, undefined);
  const result = await judge([{ ...start, name: '私有标记' }, ...table.slice(1)], table, options);
  assert.deepEqual(result.evidence, verdict.evidence);
  assert.deepEqual(result.usage, success.usage);
  assert.equal(request.command, 'agy');
  assert.equal(request.args[request.args.indexOf('--model') + 1], 'demo');
  assert.equal(request.args[request.args.indexOf('--output-format') + 1], 'json');
  assert.ok(request.args.includes('--print-timeout'));
  assert.ok(request.schema.required.includes('evidence'));
  assert.doesNotMatch(request.args.join(' '), /私有标记/);
  assert.ok(request.args.includes('-p'));
  assert.equal(existsSync(request.options.cwd), false);
});

test('agy 拒绝工具调用、无效引文、异常状态和超长题目，不重试或降级成本地结论', async t => {
  let output;
  let calls = 0;
  t.mock.method(childProcess, 'execFile', (command, args, options, callback) => {
    calls++;
    callback(null, JSON.stringify({ ...success, ...output }), '');
  });
  const options = { allowNetwork: true, model: 'demo' };
  await assert.rejects(judge([say(5, '长'.repeat(70_000))], table, options), /过长/);
  assert.equal(calls, 0);
  for (output of [
    { num_turns: 2 }, { tool_calls: [{ name: 'read_file' }] },
    { status: 'FAILED' }, { usage: null }, { structured_output: { ...verdict, evidence: [] } },
    { structured_output: { ...verdict, evidence: [{ side: 'left', index: 50, note: '越界' }, verdict.evidence[1]] } },
    { structured_output: { ...verdict, choice: 'approve' } },
  ]) {
    const before = calls;
    await assert.rejects(judge(table, table, options));
    assert.equal(calls, before + 1);
  }
});

test('agy 超时或异常诊断后清理临时目录，错误不带原始请求', async t => {
  const dirs = [];
  t.mock.method(childProcess, 'execFile', (command, args, options, callback) => {
    dirs.push(options.cwd);
    if (dirs.length === 1) callback(new Error('timeout 私有标记'), '', '');
    else callback(null, JSON.stringify(success), '异常诊断 私有标记');
  });
  for (let i = 0; i < 2; i++) {
    await assert.rejects(judge(table, table, { allowNetwork: true, model: 'demo' }), err => {
      assert.doesNotMatch(err.message, /私有标记/);
      return true;
    });
  }
  assert.notEqual(dirs[0], dirs[1]);
  assert.ok(dirs.every(dir => !existsSync(dir)));
});

const probes = Array.from({ length: 6 }, (_, i) => ({
  prefix: [start, question, { ...say(4, '私有标记'), channel: 'private' }],
  left: i === 0 ? [] : [{ ...reply, model: '私有标记' }],
  right: i === 0 ? [reply] : [],
  guide: '私有标记',
}));
const decisions = probes.map((_, i) => ({ choice: i ? 'left' : 'right', reason: '说明了没有举手的原因' }));

test('短题一次调用按原顺序盲评六组，只提供公开前情和各自回答，保留沉默', async t => {
  const prompts = [];
  t.mock.method(childProcess, 'execFile', (command, args, options, callback) => {
    prompts.push(args[args.indexOf('-p') + 1]);
    callback(null, JSON.stringify({ ...success, structured_output: { choices: decisions } }), '');
  });
  await assert.rejects(judgeCases(probes, { model: 'demo' }), /未开启/);
  const result = await judgeCases(probes, { model: 'demo', allowNetwork: true });
  assert.equal(prompts.length, 1);
  assert.doesNotMatch(prompts[0], /私有标记/);
  assert.ok(prompts[0].includes(question.text) && prompts[0].includes(reply.text));
  assert.match(prompts[0], /"left":\[\]/);
  assert.match(prompts[0], /"right":\[\]/);
  assert.deepEqual(result, { choices: decisions, usage: success.usage });
});

test('短题拒绝超长请求、遗漏或多出的判词、无效输出、工具活动，不重试', async t => {
  let output, calls = 0;
  t.mock.method(childProcess, 'execFile', (command, args, options, callback) => {
    calls++;
    callback(null, JSON.stringify({ ...success, ...output }), '');
  });
  const options = { model: 'demo', allowNetwork: true };
  await assert.rejects(judgeCases([{ ...probes[0], prefix: [say(1, '长'.repeat(30_000))] }], options), /过长/);
  assert.equal(calls, 0);
  for (output of [
    { structured_output: { choices: decisions.slice(1) } },
    { structured_output: { choices: [...decisions, decisions[0]] } },
    { structured_output: { choices: decisions.with(2, { choice: 'left', reason: 12 }) } },
    { structured_output: { choices: decisions.with(2, { choice: 'approve', reason: '无效' }) } },
    { structured_output: { choices: decisions }, tool_calls: [{ name: 'read_file' }] },
  ]) {
    const before = calls;
    await assert.rejects(judgeCases(probes, options));
    assert.equal(calls, before + 1);
  }
});

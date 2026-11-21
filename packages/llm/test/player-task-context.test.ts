import { expect, it } from 'vitest';
import { buildSeatViewpoint, createLlmPlayer, type PlayerContext, type PlayerTask } from '../src/index.js';
import { projectPlayerContext } from '../src/player/context.js';
import { context, credentials, model } from './player-fixtures.js';

const speech = { kind: 'public', id: 's', reason: '发言' } as const;
const vote = { kind: 'vote', id: 'v', prompt: '投票', nominator: 1, nominee: 3, canRaise: true, isDead: false, deadVoteAvailable: false } as const;
const message = (seq: number, senderId: string, body: string) => ({ gameId: 'game-one', day: 1, phase: 'day' as const, seq, senderId, body });
const project = (input: PlayerContext, budget = 16000, task: PlayerTask = vote) =>
  JSON.parse(JSON.stringify(projectPlayerContext(input, budget, task)));

it.each(['missing', 'third-party', 'wrong-game', 'duplicate', 'insufficient-budget'])('rejects %s essential vote evidence before transport', async reason => {
  const row = { ...message(1, 'p3', '提名前他已私下向我报过圣徒。' + '谨慎。'.repeat(80)),
    ...(reason === 'third-party' ? { recipientId: 'p4' } : {}), ...(reason === 'wrong-game' ? { gameId: 'other' } : {}) };
  const id = reason === 'missing' ? 'invented' : reason === 'third-party' ? 'chat:["game-one",["p3","p4"],1]'
    : reason === 'wrong-game' ? 'chat:["other","public",1]' : 'chat:["game-one","public",1]';
  const input = { ...context(), chat: [row], viewpoint: { evidence: [{ id, kind: 'claim' as const, sourceIds: [id], text: '外部推断' }] } };
  const fake = model({ kind: 'vote', raised: false, useDeadVote: false });
  const focus = { ...vote, focusEvidenceIds: reason === 'duplicate' ? [id, id] : [id] };
  const budget = JSON.stringify(project({ ...context(), information: [], publicFacts: [] })).length + JSON.stringify(focus).length + 220;
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, contextMaxChars: reason === 'insufficient-budget' ? budget : 16000 });
  await expect(player.decide(input, focus)).rejects.toMatchObject({ reason: 'invalid-request', requests: 0 });
  expect(fake.calls).toHaveLength(0);
});

it('includes the complete testimony and its visible quoted source before filling an already crowded vote prompt', async () => {
  const original = '我昨晚查到4号是坏人。', witness = '我亲自验到4号是坏人。转述3号：“我昨晚查到4号是坏人。”';
  const input = { ...context(), chat: [message(1, 'p3', original), message(2, 'p4', witness)],
    publicFacts: Array.from({ length: 60 }, (_, i) => ({ id: `event-${i}`, day: 1, phase: 'day' as const, text: '公开事件。'.repeat(80) })) };
  const fake = model({ kind: 'vote', raised: false, useDeadVote: false });
  const id = 'chat:["game-one","public",2]', source = 'chat:["game-one","public",1]';
  await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, contextMaxChars: 2400 }).decide(input, { ...vote, focusEvidenceIds: [id] });
  const request = JSON.parse(fake.calls[0]!.messages[1]!.content);
  expect(request.context.viewpoint.evidence).toEqual(expect.arrayContaining([
    expect.objectContaining({ id, sourceIds: [id, source], text: expect.stringContaining(witness) }),
    expect.objectContaining({ id: source, sourceIds: [source], text: expect.stringContaining(original) }),
  ]));
  expect(JSON.stringify(request.context).length + JSON.stringify(request.task).length).toBeLessThanOrEqual(2400);
});

it('projects matched and unresolved hearsay in recent chat, with two independent firsthand accounts', () => {
  const input = { ...context(), chat: [message(1, 'p2', '昨夜得到0。'), message(2, 'p3', '引用2号：“昨夜得到0。”'),
    message(3, 'p3', '我听2号说4号是坏人。'), message(4, 'p4', '昨夜得到0。')] };
  const items = buildSeatViewpoint(input).evidence.filter(row => row.speakerId);
  expect(items[2]!.sourceIds).toEqual([]);
  const p = project(input);
  expect(p.chat.map((row: { sourceIds: string[] }) => row.sourceIds)).toEqual([
    [items[0]!.id], [items[0]!.id], [], [items[3]!.id],
  ]);
  expect(p.viewpoint.evidence).toContainEqual(expect.objectContaining({ id: items[0]!.id, text: expect.stringContaining('昨夜得到0') }));
});

it('keeps an explicitly unnamed hearsay source unresolved without reclassifying a personal reading that denies being hearsay', () => {
  const input = { ...context(), chat: [message(1, 'p3', '我听小李说4号是坏人。'), message(2, 'p4', '这不是转述，我亲自查到了4号。')] };
  const claims = buildSeatViewpoint(input).evidence.filter(row => row.speakerId);
  expect(claims.map(row => row.sourceIds)).toEqual([[], [claims[1]!.id]]);
});

it('keeps every sentence in an unnamed quotation out of the relay speaker’s evidence and position', () => {
  const input = { ...context(), scriptRoles: catalogue, chat: [message(1, 'p2', '我听小李说：“4号是坏人。我是圣徒。”')] };
  const memory = buildSeatViewpoint(input);
  expect(memory.evidence.find(row => row.speakerId === 'p2')!.sourceIds).toEqual([]);
  expect(memory.position).toBeUndefined();

  const mixed = buildSeatViewpoint({ ...input, chat: [message(1, 'p2', '我听小李说：“4号是坏人。我是圣徒。”我是「厨师」。')] });
  const own = mixed.evidence.find(row => row.speakerId === 'p2')!;
  expect(own.sourceIds).toEqual([own.id]);
  expect(mixed.position).toContain('我是「厨师」');
});

it('uses the same attribution for 表示 and 刚才说, preserving independent observations in mixed statements', () => {
  const input = { ...context(), chat: [message(1, 'p2', '4号是坏人。'), message(2, 'p3', '2号表示4号是坏人。'),
    message(3, 'p3', '2号刚才说4号是坏人。'), message(4, 'p4', '我亲自验到4号是坏人，和2号说的一样。'),
    message(5, 'p5', '我昨晚真的查到4号是坏人。我想引用投票规则。'),
    message(6, 'p4', '我亲自验到4号是坏人。引用2号：“4号是坏人。”'),
    message(7, 'p3', '2号说：“我亲自验到4号是坏人。”')] };
  const rows = buildSeatViewpoint(input).evidence.filter(row => row.speakerId);
  const id = (index: number) => rows[index]!.id;
  expect(rows.map(row => row.sourceIds)).toEqual([[id(0)], [id(0)], [id(0)], [id(3)], [id(4)], [id(5), id(0)], []]);
  expect(project(input).chat[5].sourceIds).toEqual([id(5), id(0)]);
});

it('retains question uncertainty in both quoted and unquoted attribution before matching a source', () => {
  const input = { ...context(), chat: [message(1, 'p2', '4号是坏人。'), message(2, 'p3', '2号说：4号是坏人？'),
    message(3, 'p3', '2号说：“4号是坏人？”'), message(4, 'p2', '4号是坏人？'),
    message(5, 'p3', '2号说：4号是坏人？'), message(6, 'p3', '2号说：“4号是坏人？”'), message(7, 'p3', '2号说：4号是坏人。')] };
  const rows = buildSeatViewpoint(input).evidence.filter(row => row.speakerId);
  expect(rows.slice(1).map(row => row.sourceIds)).toEqual([[], [], [rows[3]!.id], [rows[3]!.id], [rows[3]!.id], [rows[0]!.id]]);
});

it('matches an unquoted assertion ending at a semicolon before the speaker’s response', () => {
  const input = { ...context(), chat: [message(1, 'p3', '4号是坏人。'), message(2, 'p2', '3号说：4号是坏人；我同意。')] };
  const rows = buildSeatViewpoint(input).evidence.filter(row => row.speakerId);
  expect(rows[1]!.sourceIds).toEqual([rows[0]!.id]);
});

it('pins the original accuser’s explicit retraction together with a nominee’s clarification comparing accounts', () => {
  const input = { ...context(), chat: [message(1, 'p1', '我怀疑3号被查到是坏人。'),
    message(2, 'p1', '我收回对3号的指控。'), message(3, 'p3', '我澄清一下，昨夜没有醒，和2号说的一样。'),
    ...Array.from({ length: 100 }, (_, i) => message(i + 4, 'p4', '我怀疑5号没说清。' + '仍要讨论。'.repeat(30)))] };
  const p = project(input);
  for (const seq of [1, 2, 3]) expect(p.viewpoint.evidence).toContainEqual(expect.objectContaining({ id: `chat:["game-one","public",${seq}]` }));
  expect(p.historyTruncated).toBe(true);
});

it('keeps each prioritized accuser’s withdrawal with their own accusation as further accusers retract', () => {
  const chat = [message(1, 'p1', '我怀疑3号被查到是坏人。'), message(2, 'p1', '我收回对3号的指控。'),
    message(3, 'p3', '我澄清一下，昨夜没有醒。'), message(4, 'p2', '我怀疑3号是坏人。'),
    message(5, 'p2', '我撤回对3号的指控。'), message(6, 'p5', '我怀疑3号是恶魔。'), message(7, 'p5', '我撤回对3号的指控。'),
    ...Array.from({ length: 100 }, (_, i) => message(i + 8, 'p4', '我怀疑5号没说清。' + '仍要讨论。'.repeat(30)))];
  const projectedIds = (budget: number): Set<string> => new Set(project({ ...context(), chat }, budget).viewpoint.evidence.map((row: { id: string }) => row.id));
  const ids = projectedIds(16000);
  const id = (seq: number) => `chat:["game-one","public",${seq}]`;
  for (const seq of [1, 2, 3, 4, 5, 6, 7]) expect(ids.has(id(seq))).toBe(true);
  for (const budget of [1200, 1600, 2200]) {
    const tight = projectedIds(budget);
    for (const [accusation, withdrawal] of [[1, 2], [4, 5], [6, 7]] as const) expect(tight.has(id(accusation))).toBe(tight.has(id(withdrawal)));
  }
});

it('keeps task and defense cards while old all-script mentions stay optional under the budget', () => {
  const roles = Array.from({ length: 25 }, (_, i) => ({ id: `role-${i}`, name: `角【${i}】`, ability: '规则'.repeat(360) }));
  const discussion = roles.map((row, i) => message(i + 1, 'p1', `听说过${row.name}。`));
  const input = { ...context(), scriptRoles: [...context().scriptRoles!, ...roles], chat: [...discussion,
    message(26, 'p3', '我澄清一下，我是角【24】。')] };
  const p = project(input);
  expect(p.scriptRoles).toHaveLength(26);
  expect(p.scriptRoles[0].ability).toBe(context().scriptRoles![0]!.ability);
  expect(p.scriptRoles.at(-1).ability).toBe(roles.at(-1)!.ability);
  expect(JSON.stringify(p).length).toBeLessThanOrEqual(16000);
  expect(p.scriptRoles.some((row: { ability?: string }) => !row.ability)).toBe(true);
});

it('pins a nominee clarification sent well before the latest ordinary messages', () => {
  const defense = '我澄清一下，昨夜根本没有醒过。';
  const p = project({ ...context(), chat: [message(1, 'p1', '我怀疑3号。'), message(2, 'p3', defense),
    ...Array.from({ length: 120 }, (_, i) => message(i + 3, 'p5', '我在听。'.repeat(45)))] });
  expect(p.viewpoint.evidence).toContainEqual(expect.objectContaining({ speakerId: 'p3', text: expect.stringContaining(defense) }));
});

it('clips a recent chat body to the remaining JSON budget without dropping its source ID or breaking Unicode', () => {
  const empty = { ...context(), publicFacts: [], information: [], actions: [] };
  const budget = JSON.stringify(project(empty)).length + JSON.stringify(vote).length + 440;
  const p = project({ ...empty, chat: [message(8, 'p1', '熟悉“😀"'.repeat(60))] }, budget);
  expect(p.chat[0]).toMatchObject({ id: 'chat:["game-one","public",8]', body: expect.stringMatching(/^熟悉.*…$/u) });
  expect(p.chat[0].body).not.toMatch(/[\p{Cs}]/u);
  expect(JSON.stringify(p).length + JSON.stringify(vote).length).toBeLessThanOrEqual(budget);
  expect(p.historyTruncated).toBe(true);
});

const custom = { id: 'custom', name: '自创身份', ability: '镇民。暂无公开能力说明。' };
const catalogue = [...context().scriptRoles!, custom, { id: 'chef', name: '厨师', ability: '镇民。首夜得到数字。' },
  { id: 'saint', name: '圣徒', ability: '外来者。圣徒能力。' }];
it.each(['我是间谍啊。', '我其实是间谍。', '我跳个间谍。', '我是自创身份。', '我是“间谍”。', '我跳「间谍」。', '听明白了吗？我其实是间谍。'])('repairs an explicit new unsupported claim %s', async body => {
  const scriptRoles = [...catalogue, { id: 'spy', name: '间谍', ability: '爪牙。查看魔典。' }];
  const discussion = '3号说：“我其实是间谍。”有人听到了吗？';
  const fake = model({ kind: 'public', body }, { kind: 'public', body: discussion });
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
  expect((await player.speak({ ...context(), scriptRoles }, speech)).intent).toEqual({ kind: 'public', body: discussion });
});

it('uses the same affirmative forms for delivered own position and ignores a quoted claim actually made by a peer', () => {
  const input = { ...context(), scriptRoles: catalogue, chat: [
    message(1, 'p2', '听明白了吗？我其实是“圣徒”。'), message(2, 'p2', '3号刚才说：“我其实是厨师。”')] };
  expect(buildSeatViewpoint(input).position).toContain('我其实是“圣徒”');
});

it('preserves an affirmative own role claim and its independently quoted source while ignoring a purely relayed role claim', () => {
  const input = { ...context(), scriptRoles: catalogue, chat: [message(1, 'p3', '4号是坏人。'), message(2, 'p2', '我是“圣徒”。3号刚才说4号是坏人。'),
    message(3, 'p3', '我其实是厨师。'), message(4, 'p2', '3号说：“我其实是厨师。”')] };
  const memory = buildSeatViewpoint(input);
  const claims = memory.evidence.filter(row => row.speakerId);
  expect(claims[1]!.sourceIds).toEqual([claims[1]!.id, claims[0]!.id]);
  expect(claims[3]!.sourceIds).toEqual([claims[2]!.id]);
  expect(memory.position).toContain('我是“圣徒”');
});

it('chooses a documented cover and lets the perceived custom role describe its missing public explanation', async () => {
  const p = project({ ...context(), scriptRoles: catalogue }, 16000, speech);
  expect(p.scriptRoles[1]).toMatchObject({ name: '自创身份', ruleStatus: 'missing' });
  expect(p.scriptRoles[2]).toMatchObject({ ruleStatus: 'full', ability: '镇民。首夜得到数字。' });
  expect(p.scriptRoles[3]).toMatchObject({ ruleStatus: 'full', ability: '外来者。圣徒能力。' });
  const body = '我是自创身份。没有公开能力说明。';
  const fake = model({ kind: 'public', body });
  expect((await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch }).speak({
    ...context(), self: { role: 'custom', alignment: 'good' }, scriptRoles: catalogue }, speech)).intent).toEqual({ kind: 'public', body });
});

it('keeps formal declarations as attributed unverified speech in both projected representations', () => {
  const input = { ...context(), publicFacts: [{ id: 'decl-1', day: 1, phase: 'day' as const, claimantSeat: 3, text: '3号声明：我是圣徒。' }] };
  const p = project(input);
  const declaration = { id: 'decl-1', speakerId: 'p3', interpretation: 'unverified-player-claim' };
  expect(p.publicFacts[0]).toMatchObject(declaration);
  expect(p.viewpoint.evidence).toContainEqual(expect.objectContaining({ ...declaration, kind: 'claim' }));
});

it('keeps the accepted vote alongside the latest long self-claim and promise', () => {
  const p = project({ ...context(), actions: [{ id: 'vote:last', playerId: 'p2', day: 1, phase: 'day', text: '已对3号放手。' }],
    chat: [message(1, 'p2', '我是共情者，' + '继续说'.repeat(95)), message(2, 'p2', '我承诺，' + '继续说'.repeat(95))] });
  expect(p.viewpoint.position).toMatch(/我是共情者[\s\S]*我承诺[\s\S]*已对3号放手/u);
});

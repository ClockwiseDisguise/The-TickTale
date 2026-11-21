import { afterEach, expect, it, vi } from 'vitest';
import { buildSeatViewpoint, createLlmPlayer, type PlayerRoleAdviceLoader, type PlayerRoleAdviceQuery } from '../src/index.js';
import { completion, context, credentials, model } from './player-fixtures.js';

const speech = { id: 's', kind: 'public', reason: '补充' } as const;

it('omits an oversized rule packet whole and holds the unsupported skill report for repair', async () => {
  const fake = model({ kind: 'public', body: '我是调查员。我首夜得知两人里有投毒者。' }, {kind:'silent'});
  const loadRoleRules = vi.fn((id: string) => ({id:id+'.rules',version:'test',sourceRevision:1,text:'条件'.repeat(9000)}));
  const player = createLlmPlayer({loadCredentials:credentials,loadRoleRules,fetch:fake.fetch});
  await expect(player.speak({...seat(),self:{role:'inv',alignment:'good'}},speech)).resolves.toMatchObject({intent:{kind:'silent'}});
  expect(fake.calls).toHaveLength(2);
  const prompt = JSON.parse(fake.calls[0]!.messages[1]!.content).context;
  expect(prompt.scriptRoles.find((r: {id:string}) => r.id === 'inv')).toMatchObject({ruleStatus:'base'});
  expect(JSON.stringify(prompt)).not.toContain('条件条件');
  expect(loadRoleRules.mock.calls.filter(([id])=>id==='inv')).toHaveLength(1);
});
const rows = [
  { id: 'saint', name: '圣徒', ability: '外来者。被处决则善良落败。', mechanics: 'execution-loss' },
  { id: 'inv', name: '调查员', ability: '镇民。首夜得知两人之一为一名爪牙。', mechanics: 'first-night-pair-minion' },
  { id: 'emp', name: '共情者', ability: '镇民。每晚得知邻座中的邪恶数量。', mechanics: 'living-neighbor-count' },
  { id: 'ft-alias', name: '占卜师', ability: '镇民。选择两人得知有无恶魔。', mechanics: 'two-player-demon' },
  { id: 'soldier', name: '士兵', ability: '镇民。恶魔不能杀死你。' },
  { id: 'mayor', name: '镇长', ability: '镇民。最后三人可获胜。' },
  { id: 'spy', name: '间谍', ability: '爪牙。你可查看魔典。' },
  { id: 'custom', name: '自创', ability: '镇民。暂无公开能力说明。' },
] as const;
const seat = (id = 'p2') => ({ ...context(id), self: { role: 'saint', alignment: 'good' as const }, scriptRoles: [...rows] });
const said = (body: string, seq = 1, senderId = 'p2') => ({ gameId: 'game-one', seq, day: 1, phase: 'day' as const, senderId, body });
const vote = { id: 'v', kind: 'vote', prompt: '投票', nominee: 3, nominator: 1, isDead: false, deadVoteAvailable: false, canRaise: true } as const;
const quiet = { kind: 'silent' } as const;
afterEach(() => vi.useRealTimers());

it('lets either suggested candidate speak immediately and never treats suggestions or drafts as delivered claims', async () => {
  const queries: PlayerRoleAdviceQuery[][] = [];
  let pick = 0;
  const player = createLlmPlayer({ loadCredentials: credentials, loadRoleAdvice: async q => { queries.push([...q]); return []; },
    fetch: async (_url, init) => {
      const { context: c } = JSON.parse(JSON.parse(init.body).messages[1].content);
      expect(c.viewpoint.claimedRoleId).toBeUndefined();
      const full = c.scriptRoles.filter((r: typeof rows[number] & { ruleStatus: string }) => r.ruleStatus === 'full' && r.id !== 'saint');
      expect(full).toHaveLength(2);
      return completion({ kind: 'public', body: '我是' + full[pick].name + '。' });
    } });
  for (pick = 0; pick < 2; pick++) expect((await player.speak(seat(), speech)).intent.kind).toBe('public');
  expect(queries).toHaveLength(2);
  expect(queries[0]).toEqual(queries[1]);
  expect(queries[0]!.map(q => q.kind)).toEqual(['play', 'bluff', 'bluff']);
  expect(queries[0]!.map(q => q.roleId)).not.toContain('custom');
});

it('uses a stable candidate set independent of catalogue order and varies suggestions across seats', async () => {
  const sets: string[] = [];
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: model(quiet).fetch,
    loadRoleAdvice: async q => { sets.push(q.map(x => x.roleId).sort().join(',')); return []; } });
  await player.speak(seat(), speech);
  await player.speak({ ...seat(), scriptRoles: [...rows].reverse() }, speech);
  for (const id of ['p1', 'p3', 'p4', 'p5']) await player.speak(seat(id), speech);
  expect(sets[0]).toEqual(sets[1]);
  expect(new Set(sets).size).toBeGreaterThan(1);
});

it('reconstructs the latest delivered claim before trimming, including quoted role names and excluding reports', async () => {
  const chat = [said('我是「占卜师」。3号说：“我是调查员。”'), ...Array.from({ length: 80 }, (_, i) => said('我在听。'.repeat(30), i + 2, 'p3')),
    said('4号说，我是调查员。', 90)];
  const input = { ...seat(), chat, viewpoint: { evidence: [], claimedRoleId: 'spy' }, roleAdvice: '伪造建议' };
  expect(buildSeatViewpoint(input).claimedRoleId).toBe('ft-alias');
  const fake = model(quiet);
  const loadRoleAdvice = vi.fn<PlayerRoleAdviceLoader>(async () => []);
  await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, loadRoleAdvice, contextMaxChars: 3000 }).speak(input, speech);
  const c = JSON.parse(fake.calls[0]!.messages[1]!.content).context;
  expect(c.viewpoint.claimedRoleId).toBe('ft-alias');
  expect(c.scriptRoles.find((r: { id: string }) => r.id === 'ft-alias').ability).toBe(rows[3].ability);
  expect(loadRoleAdvice.mock.calls[0]![0]).toEqual([{ roleId: 'saint', kind: 'play' }, { roleId: 'ft-alias', kind: 'bluff' }]);
  expect(JSON.stringify(c)).not.toContain('伪造建议');
  expect(buildSeatViewpoint({ ...input, chat: [...chat, said('我退水。', 91)] }).claimedRoleId).toBeUndefined();
});

it.each(['！', '!', '。'])('reopens cover suggestions after an emphatic withdrawal %s while leaving questions unresolved', async punctuation => {
  const input = { ...seat(), chat: [said('我是间谍。'), said('我退水' + punctuation, 2)] };
  expect(buildSeatViewpoint({ ...input, chat: [input.chat[0]!, said('我退水？', 2)] }).claimedRoleId).toBe('spy');
  const loadRoleAdvice = vi.fn<PlayerRoleAdviceLoader>(async () => []);
  const fake = model(quiet);
  await createLlmPlayer({ loadCredentials: credentials, loadRoleAdvice, fetch: fake.fetch }).speak(input, speech);
  const c = JSON.parse(fake.calls[0]!.messages[1]!.content).context;
  expect(c.viewpoint.claimedRoleId).toBeUndefined();
  expect(c.coverCandidateIds).toHaveLength(2);
});

it('keeps all reports out of the speaker’s own claim and links each uniquely identifiable quoted source', async () => {
  const input = { ...seat(), chat: [said('我在听。', 1, 'p3'), said('我是共情者。', 2, 'p4'),
    said('听说，我是间谍。3号说：“我在听。”4号说：“我是共情者。”', 3)] };
  const memory = buildSeatViewpoint(input);
  expect(memory.claimedRoleId).toBeUndefined();
  const claims = memory.evidence.filter(r => r.kind === 'claim');
  expect(claims[2]!.sourceIds).toEqual([claims[0]!.id, claims[1]!.id]);
  const body = '听说，我是间谍。3号说：“我在听。”';
  const fake = model({ kind: 'public', body });
  await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch }).speak(input, speech);
  expect(fake.calls).toHaveLength(1);
});

it.each([
  ['Investigator', 'investigator', rows[1]], ['Fortuneteller', 'fortune-teller', rows[3]], ['Spy', 'spy', rows[6]],
] as const)('resolves catalogue %s and perceived %s to the same known speech role', async (catalogue, engine, card) => {
  const scriptRoles = [{ ...card, id: catalogue }, ...rows.filter(r => r.id !== card.id), { ...card, id: engine },
    { id: 'FooBar', name: '自创甲', ability: '暂无公开能力说明。' }, { id: 'foo-bar', name: '自创乙', ability: '暂无公开能力说明。' }];
  const input = { ...seat(), self: { role: engine, alignment: 'good' as const }, scriptRoles };
  const body = '我是' + card.name + '。';
  const loadRoleAdvice = vi.fn<PlayerRoleAdviceLoader>(async () => []);
  const fake = model({ kind: 'public', body });
  const player = createLlmPlayer({ loadCredentials: credentials, loadRoleAdvice, fetch: fake.fetch });
  await player.speak(input, speech);
  expect(fake.calls).toHaveLength(1);
  const initial = JSON.parse(fake.calls[0]!.messages[1]!.content).context;
  expect(initial.coverCandidateIds).not.toContain(catalogue);
  expect(initial.scriptRoles.map((r: {id: string}) => r.id)).toEqual(expect.arrayContaining(['FooBar', 'foo-bar']));
  const delivered = { ...input, chat: [said(body)] };
  expect(buildSeatViewpoint(delivered).claimedRoleId).toBe(engine);
  await player.speak(delivered, speech);
  expect(fake.calls).toHaveLength(2);
  expect(loadRoleAdvice.mock.calls[1]![0]).toEqual([{ roleId: engine, kind: 'play' }]);
});

it('loads an omitted card once for the existing repair and snapshots caller data before credentials and Wiki waits', async () => {
  const input = { ...seat(), scriptRoles: rows.map(r => ({ ...r, ability: r.ability as string })), chat: [said('我在听。')] };
  let name: string, id: string, ability: string;
  const calls: string[] = [], queries: PlayerRoleAdviceQuery[][] = [];
  const player = createLlmPlayer({ loadCredentials: async () => { input.chat[0]!.body = '泄漏变更'; return credentials(); },
    loadRoleAdvice: async q => { queries.push([...q]); for (const r of input.scriptRoles) r.ability = '被篡改'; return []; },
    fetch: async (_url, init) => {
      calls.push(init.body);
      const { context: c } = JSON.parse(JSON.parse(init.body).messages[1].content);
      if (calls.length === 1) {
        const omitted = c.scriptRoles.find((r: {ruleStatus: string}) => r.ruleStatus === 'omitted');
        ({ name, id } = omitted); ability = rows.find(r => r.id === id)!.ability;
      } else expect(c.scriptRoles.find((r: {id: string}) => r.id === id).ability).toBe(ability);
      return completion({ kind: 'public', body: '我是' + name + '。' });
    } });
  expect((await player.speak(input, speech)).intent.kind).toBe('public');
  expect(calls).toHaveLength(2);
  expect(calls.join('')).not.toMatch(/泄漏变更|被篡改/u);
  expect(queries[1]).toEqual([{ roleId: id!, kind: 'bluff' }]);
});

it('projects whole advice sentences within both serialization budgets, omits source and ignores unrelated results', async () => {
  const fake = model(quiet);
  const loadRoleAdvice: PlayerRoleAdviceLoader = async queries => [...queries.map(q => ({ ...q, source: { url: 'https://secret.example', revisionId: 1 },
    paragraphs: ['如果要装作调查员，你需要注意以下几点：', '开口前先核对规则。', '甲'.repeat(620) + '。', '这条不完整'] })),
    { roleId: 'spy', kind: 'play', paragraphs: ['不属于本次查询。'] }];
  await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, loadRoleAdvice }).speak(seat(), speech);
  const { context: c, task } = JSON.parse(fake.calls[0]!.messages[1]!.content);
  const advice = JSON.stringify({ roleAdvice: c.roleAdvice });
  expect(advice).toContain('开口前先核对规则。');
  expect(advice).not.toMatch(/以下几点|secret|不属于|不完整|甲/u);
  expect(advice.length).toBeLessThanOrEqual(600);
  expect(JSON.stringify(c).length + JSON.stringify(task).length).toBeLessThanOrEqual(16_000);
});

it('aborts a hung advice wait at 1200ms and still issues exactly one model request', async () => {
  vi.useFakeTimers();
  const fake = model(quiet);
  const loadRoleAdvice = vi.fn<PlayerRoleAdviceLoader>(() => new Promise(() => {}));
  const pending = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, loadRoleAdvice }).speak(seat(), speech);
  await vi.advanceTimersByTimeAsync(1199);
  expect(fake.calls).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect((await pending).intent).toEqual(quiet);
  expect(loadRoleAdvice.mock.calls[0]![1].signal.aborted).toBe(true);
  expect(fake.calls).toHaveLength(1);
});

it('never starts knowledge on decisions, invalid opportunities or missing credentials', async () => {
  const loadRoleAdvice = vi.fn<PlayerRoleAdviceLoader>(async () => []);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: model({ kind: 'vote', raised: false, useDeadVote: false }).fetch, loadRoleAdvice });
  await player.decide(seat(), vote);
  await expect(player.speak(seat(), { ...speech, kind: 'reply', peerId: 'unknown' })).rejects.toMatchObject({ reason: 'invalid-request' });
  await expect(createLlmPlayer({ loadCredentials: async () => [], loadRoleAdvice }).speak(seat(), speech)).rejects.toMatchObject({ reason: 'no-credentials' });
  expect(loadRoleAdvice).not.toHaveBeenCalled();
});

it('fits a forced full card under a tight budget by releasing unchosen optional candidate cards', async () => {
  const scriptRoles = rows.map(r => ({ ...r, ability: r.ability + '说明'.repeat(150) }));
  let requests = 0;
  const player = createLlmPlayer({ loadCredentials: credentials, contextMaxChars: 2100, fetch: async (_url, init) => {
    requests++;
    const { context: c, task } = JSON.parse(JSON.parse(init.body).messages[1].content);
    expect(JSON.stringify(c).length + JSON.stringify(task).length).toBeLessThanOrEqual(2100);
    if (requests === 2) expect(c.scriptRoles.find((r: {id: string}) => r.id === 'spy').ability).toBe(scriptRoles[6]!.ability);
    return completion({ kind: 'public', body: '我是间谍。' });
  } });
  expect((await player.speak({ ...seat(), scriptRoles }, speech)).intent.kind).toBe('public');
  expect(requests).toBe(2);
});

it('does not pin questions, reports, other seats, or private speech the seat never received', () => {
  const input = { ...seat(), chat: [said('我是圣徒？'), said('3号说：“我是间谍。”', 2), said('我是圣徒。', 3, 'p3'),
    { ...said('我是共情者。', 4, 'p3'), recipientId: 'p4' }] };
  expect(buildSeatViewpoint(input).claimedRoleId).toBeUndefined();
});

it('keeps absent-card lookups inside valid channels, limits them across credentials and counts exact prompt characters', async () => {
  const queries: PlayerRoleAdviceQuery[][] = [], requests: number[] = [], finalMetrics: number[] = [];
  const player = createLlmPlayer({ loadCredentials: async () => [...await credentials(), ...await credentials()],
    loadRoleAdvice: async q => { queries.push([...q]); throw new Error('offline'); }, onCall: m => { finalMetrics.push(m.requests, m.inputChars); },
    fetch: async (_url, init) => {
      const { messages } = JSON.parse(init.body);
      requests.push(messages.reduce((sum: number, m: { content: string }) => sum + m.content.length, 0));
      const c = JSON.parse(messages[1].content).context;
      const role = c.scriptRoles.find((r: { ruleStatus: string }) => r.ruleStatus === 'omitted');
      const kind = requests.length === 1 ? 'direct' : 'public';
      return completion({ kind, body: '我是' + role.name + '。', ...(kind === 'direct' && { peerId: 'p4' }) });
    } });
  await expect(player.speak(seat(), speech)).rejects.toMatchObject({ reason: 'failed', requests: 4 });
  expect(queries.map(q => q.length)).toEqual([3, 1]);
  expect(finalMetrics).toEqual([4, requests.reduce((sum, n) => sum + n, 0)]);
});

it('never fetches knowledge for invalid channel or JSON answers', async () => {
  const loadRoleAdvice = vi.fn<PlayerRoleAdviceLoader>(async () => []);
  let requests = 0;
  const player = createLlmPlayer({ loadCredentials: credentials, loadRoleAdvice, fetch: async () => {
    requests++;
    if (requests === 1) return completion({ kind: 'direct', peerId: 'p4', body: '我是间谍。' });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '我是间谍。' } }] }) };
  } });
  await expect(player.speak(seat(), speech)).rejects.toMatchObject({ reason: 'failed', requests: 2 });
  expect(loadRoleAdvice).toHaveBeenCalledTimes(1);
});

it('cancels a waiting loader without sending a model request or committing its drafts', async () => {
  const controller = new AbortController();
  let started!: () => void;
  const loading = new Promise<void>(r => { started = r; });
  const loadRoleAdvice = vi.fn<PlayerRoleAdviceLoader>(() => { started(); return new Promise(() => {}); });
  const fake = model(quiet);
  const result = createLlmPlayer({ loadCredentials: credentials, loadRoleAdvice, fetch: fake.fetch })
    .speak(seat(), speech, { signal: controller.signal });
  await loading;
  controller.abort();
  await expect(result).rejects.toMatchObject({ reason: 'cancelled', requests: 0 });
  expect(loadRoleAdvice.mock.calls[0]![1].signal.aborted).toBe(true);
  expect(fake.calls).toHaveLength(0);
});

it.each([
  ['我是间谍，还是调查员？', false],
  ['我是间谍。你是调查员吗？', true],
  ['我是间谍，是不是该你报身份了？', true],
  ['我是间谍，是不是？', false],
] as const)('distinguishes a role question from a delivered declaration: %s', async (body, declares) => {
  const fake = model({ kind: 'public', body }, { kind: 'public', body }, quiet);
  const loadRoleAdvice = vi.fn<PlayerRoleAdviceLoader>(async () => []);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, loadRoleAdvice });
  expect((await player.speak(seat(), speech)).intent).toEqual({ kind: 'public', body });
  expect.soft(fake.calls).toHaveLength(declares ? 2 : 1);
  expect.soft(loadRoleAdvice.mock.calls.map(([queries]) => queries.length)).toEqual(declares ? [3, 1] : [3]);
  const delivered = { ...seat(), chat: [said(body)] };
  const next = model(quiet);
  await createLlmPlayer({ loadCredentials: credentials, fetch: next.fetch }).speak(delivered, speech);
  const c = JSON.parse(next.calls[0]!.messages[1]!.content).context;
  expect(c.viewpoint.claimedRoleId).toBe(declares ? 'spy' : undefined);
  if (!declares) expect(c.coverCandidateIds).toHaveLength(2);
});

it.each([
  ['我首夜得知2号是间谍或者4号是间谍。', true],
  ['我首夜得知2号是间谍。', false],
  ['我首夜得知2号是士兵或者4号是士兵。', false],
] as const)('checks paired Investigator alternatives under the delivered cover: %s', async (body, allowed) => {
  const draft = { kind: 'public', body };
  const fake = model(draft, quiet);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch });
  expect((await player.speak({ ...seat(), chat: [said('我是调查员。')] }, speech)).intent).toEqual(allowed ? draft : quiet);
  expect(fake.calls).toHaveLength(allowed ? 1 : 2);
});

// Complete source sentences from the Gossip and Imp play sections in role-wiki-details.ts.
it.each([
  '当你试图弄清楚某人是否因你的能力而死亡时，一个可能是真的或假的模糊声明（例如“恶魔昨天污蔑了一位善良玩家为邪恶的。”）对你没有帮助。',
  '他们可能会质问这位玩家"如果你是真的占卜师，凭什么能活到现在？"，然后就将他处决。',
  '一，如果有人因为你的能力而死，很难否认你是造谣者（前提是你可以追溯这名玩家的死亡是因为你的能力，而不是其他原因。但如果是沙巴洛斯或珀这样的多刀恶魔这在游戏中，这个方法会不太有效！）。',
])('keeps a complete Wiki sentence across a nested example: %s', async sentence => {
  const fake = model(quiet);
  const loadRoleAdvice: PlayerRoleAdviceLoader = async ([first]) => [{ ...first!, paragraphs: [sentence] }];
  await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, loadRoleAdvice }).speak(seat(), speech);
  const { roleAdvice } = JSON.parse(fake.calls[0]!.messages[1]!.content).context;
  expect(roleAdvice[0].paragraphs).toEqual([sentence]);
  expect(JSON.stringify({ roleAdvice }).length).toBeLessThanOrEqual(600);
});
it('uses the existing repair for a safe alternative when the omitted card cannot fit', async () => {
  const input = { ...seat(), scriptRoles: rows.map(row => row.id === 'spy' ? { ...row, ability: '爪牙。' + '说明'.repeat(1250) } : row) };
  const fake = model({ kind: 'public', body: '我是间谍。' }, quiet);
  const player = createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, contextMaxChars: 1850 });
  expect((await player.speak(input, speech)).intent).toEqual(quiet);
  expect(fake.calls).toHaveLength(2);
  const repair = fake.calls[1]!.messages;
  expect(JSON.parse(repair[1]!.content).context.scriptRoles.find((row: { id: string }) => row.id === 'spy').ruleStatus).toBe('omitted');
  expect(repair.at(-1)!.content).toContain('沉默');
});

it('keeps each reviewed assertion with its exception even at the advice limit', async () => {
  const intro = '这条说法只有在能力有效时成立。';
  const tooLarge = intro + '限定'.repeat(290) + '例如醉酒时应重新判断。';
  const unit = '可以留待明天说明。前提是仍有说明机会。';
  const loadRoleAdvice: PlayerRoleAdviceLoader = async ([first]) => [{ ...first!, format: 'assertion-packages',
    paragraphs: [tooLarge, unit] }];
  const fake = model(quiet);
  await createLlmPlayer({ loadCredentials: credentials, fetch: fake.fetch, loadRoleAdvice }).speak(seat(), speech);
  const { context: c } = JSON.parse(fake.calls[0]!.messages[1]!.content);
  expect(c.roleAdvice[0].paragraphs).toEqual([unit]);
});

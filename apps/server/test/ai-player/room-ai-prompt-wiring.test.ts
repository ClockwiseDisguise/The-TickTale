import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatFetch, PlayerChatMessage, PlayerContext, PlayerSpeechOpportunity, PromptMessage } from '@ticktale/llm';
import { createApplication } from '../../src/application/create-application.js';
import type { ApplicationServer } from '../../src/server.js';
import { owner, qualityServer } from '../support/room-ai-quality-fixture.js';

vi.mock(import('../../src/application/create-application.js'), { spy: true });
const styles: { styleHints: string[]; cases: { id: string; channel: string; questions: string[];
  samples: { code: string; condition: number; responses: string[] }[] }[] } =
  JSON.parse(readFileSync(new URL('../../../../docs/records/validation/ai-players/ai-player-scripted-style-20261121.json', import.meta.url), 'utf8'));
const now = () => 1000;
const publicTask = { id: 's', kind: 'public', reason: '回应当前听众。' } as const;
const voteTask = { id: 'v', kind: 'vote', prompt: '是否举手？', nominator: 1, nominee: 2, isDead: false, canRaise: true, deadVoteAvailable: false } as const;
const seat: PlayerContext = {
  gameId: 'synthetic-game', playerId: 'p3', seat: 3, day: 1, phase: 'day', stage: 'chat',
  self: { role: 'investigator', alignment: 'good' }, players: Array.from({ length: 8 }, (_, i) => ({ id: 'p' + (i + 1), name: '玩家' + (i + 1), seat: i + 1, alive: true })),
  scriptRoles: [
    { id: 'investigator', name: '调查员', ability: '镇民。首夜得知两人之一是一名爪牙。', mechanics: 'first-night-pair-minion' },
    { id: 'saint', name: '圣徒', ability: '外来者。死于处决时阵营落败。', mechanics: 'execution-loss' },
    { id: 'chef', name: '厨师', ability: '镇民。首夜获知邪恶相邻对数。' },
    { id: 'soldier', name: '士兵', ability: '镇民。恶魔无法杀死你。' },
    { id: 'spy', name: '间谍', ability: '爪牙。每晚查看魔典。' },
    { id: 'poisoner', name: '投毒者', ability: '爪牙。每晚选择一名玩家中毒。' },
  ],
  publicFacts: [{ id: 'current-day', day: 1, phase: 'day', text: '门槛4票。已计入3票。' }],
  information: [{ id: 'reading-one', playerId: 'p3', day: 1, phase: 'night', text: '你获知3号和5号中有一名投毒者。' }],
};
const row = (seq: number, senderId: string, body: string, recipientId?: string): PlayerChatMessage =>
  ({ gameId: seat.gameId, day: 1, phase: 'day', seq, senderId, body, ...(recipientId ? { recipientId } : {}) });
const ok = (answer: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify({ answer }) } }], usage: { prompt_tokens: 20, completion_tokens: 4 } });
let server: ApplicationServer | undefined;
afterEach(async () => { await server?.shutdown(); server = undefined; vi.mocked(createApplication).mockClear(); });
async function player(fake: ChatFetch, fallback = false) {
  const started = await qualityServer(fake, now, fallback);
  server = started.server;
  return started.createPlayer({ roomId: '123456', gameId: seat.gameId, memberId: seat.playerId, ownerId: owner.id,
    signal: new AbortController().signal, onRequest: () => () => {}, reserveAttempt: () => () => {} });
}

it('keeps a legal omitted role and whole source cards across its existing repair and credential fallback', async () => {
  const calls: { model: string; messages: PromptMessage[] }[] = [];
  const answer = { kind: 'public', body: '我是间谍。' };
  const p = await player(async (_url, init) => {
    const request = JSON.parse(init.body);
    calls.push(request);
    if (calls.length === 2) throw Error('synthetic unavailable');
    return ok(answer);
  }, true);
  expect((await p.speak({ ...seat, speechStyle: '先问措辞。' }, publicTask)).intent).toEqual(answer);
  expect(calls.map(call => call.messages.length)).toEqual([2, 4, 2]);
  expect(calls.map(call => call.model)).toEqual(['script', 'script', 'script-fallback']);
  const contexts = calls.map(call => JSON.parse(call.messages[1]!.content).context);
  const spy = (c: { scriptRoles: { id: string; ruleStatus: string }[] }) => c.scriptRoles.find(role => role.id === 'spy')!;
  expect(spy(contexts[0]).ruleStatus).toBe('omitted');
  expect(spy(contexts[1]).ruleStatus).toBe('full');
  expect(contexts[2]).toEqual(contexts[1]);
  for (const c of contexts) {
    expect(c.speechStyle).toBe('先问措辞。');
    expect(c.roleAdvice.some((entry: { roleId: string; kind: string }) => entry.roleId === 'investigator' && entry.kind === 'play')).toBe(true);
  }
});

it('produces byte-identical observer prompts when only hidden identity or someone else’s private message changes', async () => {
  const prompts: PromptMessage[][] = [];
  const p = await player(async (_url, init) => { prompts.push(JSON.parse(init.body).messages); return ok({ kind: 'vote', raised: false, useDeadVote: false }); });
  for (const role of ['saint', 'imp']) {
    const input = { ...seat, undisclosedRoleOfSeat2: role, chat: [row(1, 'p2', '我私下自称' + role, 'p1')] };
    await p.decide(input, voteTask);
  }
  expect(prompts[0]).toEqual(prompts[1]);
  const visible = { ...seat, publicFacts: [{ id: 'current-day', day: 1, phase: 'day' as const, text: '门槛4票。已计入4票。' }],
    chat: [row(1, 'p4', '我亲自看到了不同的读数。')] };
  await p.decide(visible, voteTask);
  expect(prompts[2]).not.toEqual(prompts[1]);
  expect(prompts[2]![1]!.content).toContain('已计入4票');
  expect(prompts[2]![1]!.content).toContain('我亲自看到了不同的读数');
  expect(prompts[2]![1]!.content).not.toContain('speechStyle');
});

it('replays six situations and three speech styles in two rounds, changing only voice for the same evidence', async () => {
  let answer: Record<string, unknown> = {};
  const calls: PromptMessage[][] = [];
  const p = await player(async (_url, init) => { calls.push(JSON.parse(init.body).messages); return ok(answer); });
  const codes = new Set<string>();
  for (const scenario of styles.cases) {
    const peer = scenario.channel === 'reply' ? 'p1' : undefined;
    const opportunity: PlayerSpeechOpportunity = peer ? { ...publicTask, kind: 'reply', peerId: peer } : publicTask;
    for (let round = 0; round < 2; round++) {
      const chat = [row(1, 'p1', scenario.questions[0]!, peer ? seat.playerId : undefined)];
      if (round) chat.push(row(2, seat.playerId, scenario.samples[0]!.responses[0]!, peer), row(3, 'p1', scenario.questions[1]!, peer ? seat.playerId : undefined));
      let reference: unknown;
      for (const sample of scenario.samples) {
        codes.add(sample.code);
        const text = sample.responses[round]!;
        answer = peer ? { kind: 'direct', peerId: peer, body: text } : { kind: 'public', body: text };
        const style = styles.styleHints[sample.condition]!;
        expect((await p.speak({ ...seat, chat, speechStyle: style }, opportunity)).intent).toEqual(answer);
        const messages = calls.at(-1)!;
        expect(messages).toHaveLength(2);
        const { context, ...payload } = JSON.parse(messages[1]!.content);
        const { speechStyle, ...shared } = context;
        expect(speechStyle).toBe(style);
        const observation = [messages[0], shared, payload];
        if (reference === undefined) reference = observation;
        else expect(observation).toEqual(reference);
      }
    }
  }
  expect(codes.size).toBe(18);
  expect(calls.length).toBe(36);
});

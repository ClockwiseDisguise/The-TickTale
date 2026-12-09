import { describe, expect, it, vi } from 'vitest';
import { KNOWLEDGE_VERSION, readFull, readRoleArticle } from '@ticktale/content/knowledge/full';
import { loadStorytellerRoles } from '@ticktale/content/storyteller-roles';
import {publicRoleAssetId} from '@ticktale/content/roles';
import { createOfficialRegistry, zombuul } from '@ticktale/characters';
import type { AccountId, GameId, RoomId, StorytellerQuestion } from '@ticktale/core';
import { createGameSession, type StorytellerContextSnapshot } from '@ticktale/room';
import { buildStorytellerContext, loadStorytellerPromptText, type FullRuleKnowledge, type LlmStorytellerCallMetrics } from '@ticktale/llm';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { nominateForTest } from '../../../../packages/room/test/day-test-helpers.js';
import { createRoomLlmStoryteller } from '../../src/application/storyteller/room-llm-storyteller.js';
import type { AccountServices } from '../../src/application/accounts/services.js';
import { createRoomGameUsage } from '../../src/application/rooms/room-game-usage.js';

vi.mock('@ticktale/content/knowledge/full', { spy: true });

const owner = 'owner' as AccountId;
const question: StorytellerQuestion = { type: 'freeform', prompt: 'confirm', form: { type: 'confirmation' }, schema: { parse: value => value } };
const credentials = [{ apiKey: 'test', baseUrl: 'https://test.invalid', model: 'test' }];
const snapshot = (): StorytellerContextSnapshot => ({ gameId: 'g', phase: 'night', day: 1,
  players: [], scriptRoles: [], journal: [], releasedJournalSeqs: [] });

it('routes system bluff selection through the real host without loading a fictional character', async () => {
  const systemId = createOfficialRegistry().systemAbilities![0]!.id;
  const choices = ['washerwoman', 'librarian', 'chef'];
  const fetch = vi.fn(async () => ({ok:true,status:200,json:async()=>({choices:[{message:{content:JSON.stringify({answer:choices})}}]})}));
  const provider = createRoomLlmStoryteller({
    ownerId:owner, getSnapshot:snapshot,
    services:{aiSettings:{credentials:async()=>credentials}} as unknown as AccountServices,
    fetch,
  });
  const answer = await provider.decide({type:'freeform',prompt:'选择三个不在场的善良伪装角色',systemId,roleId:systemId,
    form:{type:'bluffs',roles:choices.map(id=>({id,name:id,team:'townsfolk'})),count:3},
    schema:{parse:value=>value},
  });
  expect(answer).toEqual(choices);
  expect(fetch).toHaveBeenCalledTimes(1);
});

function recordPrompts(getSnapshot: (question: StorytellerQuestion) => StorytellerContextSnapshot) {
  const loadCredentials = vi.fn(async () => credentials);
  const services = { aiSettings: { credentials: loadCredentials } } as unknown as AccountServices;
  const prompts: string[] = [];
  const provider = createRoomLlmStoryteller({ services, ownerId: owner, getSnapshot,
    fetch: async (_url, init) => {
      prompts.push(JSON.parse(init.body).messages[1].content);
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"answer":"good"}' } }] }) };
    },
  });
  return { provider, prompts, loadCredentials };
}

function promptContext(prompt: string): { day: number; ruleKnowledge: FullRuleKnowledge } {
  return JSON.parse(prompt.split('\n\n【当前决策】\n')[0]!.slice('【游戏上下文】\n'.length));
}

describe('room LLM storyteller context and routing', () => {
  it('keeps a registered-dead Zombuul alive in the director balance and counts its vote exactly until it is cast', async () => {
    const registry = createTestRegistry();
    registry.register({ ...zombuul, hooks: { onDeath: zombuul.hooks.onDeath } });
    const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'zombuul'];
    const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'balance' as GameId, registry, random: createTestRandom() });
    const host = { kind: 'storyteller' } as const;
    const balance = () => buildStorytellerContext(game.getStorytellerContext(), question).balanceSummary;
    try {
      await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
        seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
      await game.dispatch({ type: 'enterNight' }, host);
      await game.dispatch({ type: 'enterDay' }, host);
      expect(balance()?.deadVotesRemaining).toBe(0);
      await game.dispatch({ type: 'storytellerKill', target: 5 }, host);
      expect(game.getStorytellerContext().players.find(player => player.seat === 5)).toMatchObject({ alive: true, publicAlive: false });
      expect(balance()).toMatchObject({ aliveTotal: 5, aliveGood: 3, aliveEvil: 2, demonAlive: true,
        finalThreeApproaching: false, deadVotesRemaining: 1 });
      await game.dispatch({ type: 'nominations' }, host);
      await nominateForTest(game, { type: 'nominate', nominee: 3 }, { kind: 'player', seat: 1 });
      const ballot = game.dispatch({ type: 'startVote' }, host);
      await expect.poll(() => game.snapshot(host).voting?.id).toBeTruthy();
      const vote = game.snapshot(host).voting!;
      game.setVote(5, vote.id, true, true);
      for (const _seat of vote.order) game.advanceVote(vote.id);
      await ballot;
      expect(balance()).toMatchObject({ aliveTotal: 5, demonAlive: true, deadVotesRemaining: 0 });
    } finally { game.close(); }
  });
  it('attaches only both requested director cards in the user guide and records the asset digests for initial and repair', async () => {
    const cards = await loadStorytellerRoles(createOfficialRegistry().all().map(role => publicRoleAssetId(role.id)));
    const traces: { contentDigest?: string; promptDigest?: string; requestBody: string }[] = [];
    const services = { aiSettings: { credentials: async () => credentials } } as unknown as AccountServices;
    let calls = 0;
    const provider = createRoomLlmStoryteller({ services, ownerId: owner, getSnapshot: snapshot,
      traceRequestId: () => 'q', onTrace: start => {
        traces.push(start); return { complete() {}, parsed() {} };
      }, fetch: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: {
        content: ++calls === 1 ? 'bad' : '{"answer":{"role":"imp"}}',
      } }] }) }) });
    await provider.decide({ type: 'registerPlayer', prompt: '登记', roleId: 'recluse', player: { seat: 2, alive: true },
      allowed: [{ role: 'imp' }], registrationQuery: { askerSeat: 1, targetSeat: 2, abilityRole: 'fortuneteller', reading: 'role' } });
    expect(traces).toHaveLength(2);
    const assets = loadStorytellerPromptText();
    for (const trace of traces) {
      expect(trace.contentDigest).toBe(cards.digest);
      expect(trace.promptDigest).toBe(assets.digest);
      const [system, user] = JSON.parse(trace.requestBody).messages as { content: string }[];
      expect(system!.content).toBe(assets.system);
      const guide = user!.content.split('【裁决指引】\n')[1]!;
      expect(guide).toContain(assets.scenarios.registration);
      expect(guide).toContain(cards.cards.recluse);
      expect(guide).toContain(cards.cards.fortuneteller);
      expect(guide).not.toContain(cards.cards.spy);
    }
  });
  it('cancels pending credential loading before a restarted game can start a paid request', async () => {
    let release!: (value: { apiKey: string; baseUrl: string; model: string }[]) => void;
    let started!: () => void;
    const credentialLoadStarted = new Promise<void>(resolve => { started = resolve; });
    const summaries: unknown[] = [];
    const usage = createRoomGameUsage('room', 'g', value => summaries.push(value));
    let requests = 0;
    const services = { aiSettings: { credentials: () => new Promise(resolve => { release = resolve; started(); }) } } as unknown as AccountServices;
    const provider = createRoomLlmStoryteller({ services, ownerId: owner, signal: usage.signal, onRequest: usage.observe('storyteller', 0),
      getSnapshot: () => ({ gameId: 'g', phase: 'night', day: 0, players: [], scriptRoles: [], journal: [], releasedJournalSeqs: [] }),
      fetch: async () => { requests++; throw new Error('request should have been cancelled'); } });
    const pending = provider.decide({ type: 'freeform', prompt: '请选择恶魔伪装角色', schema: { parse: value => value } });
    await credentialLoadStarted;
    usage.finish('restart');
    await expect(pending).rejects.toMatchObject({ reason: 'cancelled' });
    release(credentials);
    expect(requests).toBe(0);
    expect(summaries).toHaveLength(1);
  });
  it('links a registration, its delivered information and intervening public speech into the next request', async () => {
    let current: StorytellerContextSnapshot = {gameId: 'g', phase: 'night', day: 0, players: [],
      scriptRoles: [{id: 'recluse'}, {id: 'fortuneteller'}], journal: [], releasedJournalSeqs: []};
    const bodies: {messages: {content: string}[]}[] = [];
    const services = {aiSettings: {credentials: async () => [{apiKey: 'key', baseUrl: 'https://example.test/v1', model: 'test'}]}} as unknown as AccountServices;
    const provider = createRoomLlmStoryteller({services, ownerId: owner, getSnapshot: () => current,
      fetch: async (_url, init) => { bodies.push(JSON.parse(init.body)); return {ok: true, status: 200,
        json: async () => ({choices: [{message: {content: bodies.length === 1 ? '{"answer":{"role":"recluse"}}' : '{"answer":"good"}'}}]})}; }});
    await provider.decide({type: 'registerPlayer', prompt: '登记', actorSeat: 6, roleId: 'recluse',
      player: {seat: 6, alive: true}, allowed: [{role: 'recluse'}, {role: 'imp'}],
      registrationQuery: {askerSeat: 1, targetSeat: 6, abilityRole: 'fortuneteller', reading: 'role', purpose: 'demonAmongTwo', actionId: 'a1'}});
    current = {...current, day: 1, journal: [{id: 'g:j1', seq: 1, day: 0, phase: 'night', category: 'ability',
      audience: {kind: 'seat', seat: 1}, actionId: 'a1', event: {type: 'information.received', recipientSeat: 1,
        channel: 'ability', actualMessage: {type: 'demonAmongTwo', players: [{seat: 2}, {seat: 6}], yes: false}}}],
      releasedJournalSeqs: [1], publicStatements: [{seq: 1, journalSeq: 1, day: 1, phase: 'day', seat: 1, speaker: 'player', body: '昨夜查2、6，得到否'}]};
    await provider.decide({type: 'chooseAlignment', prompt: '下一夜裁决', actorSeat: 1});
    expect(bodies[0]!.messages[1]!.content).toContain('"askerSeat":1');
    expect(bodies[0]!.messages[1]!.content).toContain('demonAmongTwo');
    expect(bodies[1]!.messages[1]!.content).toContain('information.received');
    expect(bodies[1]!.messages[1]!.content).toContain('昨夜查2、6，得到否');
    expect(bodies[1]!.messages[1]!.content).toContain('"actionId":"a1"');
  });
  it('resolves fixed forms without reading credentials, context or network', async () => {
    const metrics: LlmStorytellerCallMetrics[] = [];
    const forbidden = () => { throw new Error('fixed forms must not perform external reads'); };
    const services = { aiSettings: { credentials: forbidden } } as unknown as AccountServices;
    const provider = createRoomLlmStoryteller({ services, ownerId: owner, getSnapshot: forbidden,
      fetch: forbidden, onCall: metric => metrics.push(metric), now: () => 10,
    });
    vi.mocked(readFull).mockClear();
    vi.mocked(readRoleArticle).mockClear();
    await expect(provider.decide({ ...question, roleId: 'saint' })).resolves.toEqual({ confirmed: true });
    expect(readFull).not.toHaveBeenCalled();
    expect(readRoleArticle).not.toHaveBeenCalled();
    expect(metrics).toEqual([{ route: 'fixed', questionType: 'freeform', outcome: 'success', attempts: 0, requests: 0, durationMs: 0, inputChars: 0 }]);
  });
  it('fails a discretionary production question when its working snapshot is unavailable', async () => {
    const services = { aiSettings: { credentials: async () => [] } } as unknown as AccountServices;
    const provider = createRoomLlmStoryteller({ services, ownerId: owner, getSnapshot: () => undefined });
    await expect(provider.decide({type: 'chooseAlignment', prompt: 'choose'})).rejects.toMatchObject({ reason: 'failed', requests: 0 });
  });
  it('rejects a pinned rules revision different from the director snapshot before requesting credentials', async () => {
    const loadCredentials = vi.fn(async () => credentials);
    const services = { aiSettings: { credentials: loadCredentials } } as unknown as AccountServices;
    const provider = createRoomLlmStoryteller({ services, ownerId: owner, getSnapshot: snapshot, knowledgeVersion: 'other-version' });
    await expect(provider.decide({ type: 'chooseAlignment', prompt: 'choose' })).rejects.toMatchObject({
      reason: 'failed', message: expect.stringContaining('other-version'), requests: 0,
    });
    expect(loadCredentials).not.toHaveBeenCalled();
  });
  it('sends the working snapshot rather than the fallback committed view and keeps retries pinned', async () => {
    const current: StorytellerContextSnapshot = { gameId: 'g', day: 1, phase: 'night', scriptRoles: [{ id: 'empath' }],
      players: [{ seat: 2, role: 'drunk', perceivedRole: 'empath', alive: false, publicAlive: true, alignment: 'good', drunk: true, poisoned: true, deadVoteAvailable: true }],
      journal: [], releasedJournalSeqs: [] };
    const services = { aiSettings: { credentials: async () => [{ apiKey: 'key', baseUrl: 'https://example.test/v1', model: 'test' }] } } as unknown as AccountServices;
    const bodies: string[] = [];
    const provider = createRoomLlmStoryteller({ services, ownerId: owner, getSnapshot: () => current,
      fetch: async (_url, init) => { bodies.push(init.body); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"answer":"good"}' } }] }) }; },
    });
    const discretionary: StorytellerQuestion = { type: 'chooseAlignment', prompt: 'choose', actorSeat: 2, roleId: 'investigator' as NonNullable<StorytellerQuestion['roleId']> };
    await provider.decide(discretionary);
    (current as { day: number }).day = 7;
    await provider.decide(discretionary);
    const prompt = JSON.parse(bodies[0]!).messages[1].content as string;
    expect(prompt).toContain('"day":1');
    expect(prompt).toContain('"perceivedRole":"empath"');
    expect(prompt).toContain('"publicAlive":true');
    expect(prompt).toContain('Investigator.rules');
    expect(prompt).toContain('中毒或醉酒');
    expect(prompt).not.toContain('Investigator.bluff');
    expect(prompt).not.toContain('Empath.rules');
    expect(JSON.parse(bodies[1]!).messages[1].content).toBe(prompt);
    await provider.decide({ ...discretionary });
    expect(JSON.parse(bodies[2]!).messages[1].content).toContain('"day":7');
  });

  it.each([
    ['saint', 'Saint', '邪恶阵营获胜', '最后一名存活的恶魔'],
    ['investigator', 'Investigator', '首个夜晚', '中毒或醉酒'],
    ['mastermind', 'Mastermind', '没有玩家被处决', '主谋存活'],
    ['spy', 'Spy', '探查或影响玩家的阵营或角色', '善良的间谍'],
  ])('sends the full ability, operation and rules of %s', async (roleId, sourceRole, operationCondition, ruleCondition) => {
    const { provider, prompts } = recordPrompts(snapshot);
    await provider.decide({ type: 'chooseAlignment', prompt: 'choose', roleId });
    const { ruleKnowledge } = promptContext(prompts[0]!);
    const ability = (await readFull(KNOWLEDGE_VERSION, sourceRole, 'ability'))!;
    const operation = (await readRoleArticle(KNOWLEDGE_VERSION, sourceRole))!.find(section => section.heading === '运作方式')!;
    const rules = (await readFull(KNOWLEDGE_VERSION, sourceRole, 'rules'))!;
    const expected = [
      ['ability', ability.title, ability.paragraphs],
      ['operation', operation.heading, operation.paragraphs],
      ['rules', rules.title, rules.paragraphs],
    ] as const;
    expect(ruleKnowledge).toEqual({ version: KNOWLEDGE_VERSION,
      sections: expected.map(([section, title, paragraphs]) => ({ roleId, section, title,
        text: paragraphs.map(paragraph => paragraph.text).join('\n\n'),
        sourceRevision: ability.source.revisionId, paragraphIds: paragraphs.map(paragraph => paragraph.id) })) });
    expect(ruleKnowledge.sections[1]!.text).toContain(operationCondition);
    expect(ruleKnowledge.sections[2]!.text).toContain(ruleCondition);
    if (roleId === 'spy') expect(ruleKnowledge.sections[2]!.text.length).toBeGreaterThan(600);
  });

  it('uses only the two explicit question roles, in order and without duplicates', async () => {
    const { provider, prompts } = recordPrompts(() => ({ ...snapshot(), scriptRoles: [{ id: 'empath' }],
      publicStatements: [{ seq: 1, journalSeq: 1, day: 1, phase: 'day', seat: 2, speaker: 'player', body: '我是共情者' }] }));
    const ask = (abilityRole: string) => provider.decide({ type: 'chooseAlignment', prompt: 'choose', roleId: 'spy',
      registrationQuery: { askerSeat: 2, targetSeat: 1, abilityRole, reading: 'alignment' } });
    await ask('fortuneteller');
    await ask('spy');
    expect(promptContext(prompts[0]!).ruleKnowledge.sections.map(section => section.roleId))
      .toEqual(['spy', 'spy', 'spy', 'fortuneteller', 'fortuneteller', 'fortuneteller']);
    expect(promptContext(prompts[1]!).ruleKnowledge.sections.map(section => section.roleId))
      .toEqual(['spy', 'spy', 'spy']);
  });

  it('sends the ability and operation for a role with no rules section', async () => {
    const { provider, prompts } = recordPrompts(snapshot);
    await provider.decide({ type: 'chooseAlignment', prompt: 'choose', roleId: 'imp' });
    expect(promptContext(prompts[0]!).ruleKnowledge.sections.map(section => section.section))
      .toEqual(['ability', 'operation']);
  });

  it('reports missing requested knowledge even when the other requested role is known', async () => {
    const { provider, prompts, loadCredentials } = recordPrompts(snapshot);
    await expect(provider.decide({ type: 'chooseAlignment', prompt: 'choose', roleId: 'saint',
      registrationQuery: { askerSeat: 2, targetSeat: 1, abilityRole: 'unknown-role', reading: 'alignment' } }))
      .rejects.toMatchObject({ reason: 'failed', message: expect.stringContaining('unknown-role'), requests: 0 });
    expect(loadCredentials).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(0);
  });

  it('shares one in-flight load and retries a failed load from the first cloned snapshot', async () => {
    let rejectLoad!: (error: Error) => void;
    const failedLoad = new Promise<never>((_, reject) => { rejectLoad = reject; });
    vi.mocked(readRoleArticle).mockClear().mockReturnValueOnce(failedLoad);
    const current = { ...snapshot(), day: 1 };
    const getSnapshot = vi.fn(() => current);
    const { provider, prompts, loadCredentials } = recordPrompts(getSnapshot);
    const discretionary = { type: 'chooseAlignment', prompt: 'choose', roleId: 'saint' } as const;
    const first = provider.decide(discretionary);
    const second = provider.decide(discretionary);
    const results = Promise.allSettled([first, second]);

    expect(getSnapshot).toHaveBeenCalledOnce();
    expect(readRoleArticle).toHaveBeenCalledOnce();
    expect(loadCredentials).not.toHaveBeenCalled();
    current.day = 7;
    const error = new Error('read failed');
    rejectLoad(error);
    expect(await results).toEqual(Array.from({ length: 2 }, () => ({ status: 'rejected',
      reason: expect.objectContaining({ reason: 'failed', cause: error, requests: 0 }) })));
    await expect(provider.decide(discretionary)).resolves.toBe('good');
    expect(getSnapshot).toHaveBeenCalledOnce();
    expect(readRoleArticle).toHaveBeenCalledTimes(2);
    expect(promptContext(prompts[0]!).day).toBe(1);
    await provider.decide({ ...discretionary });
    expect(promptContext(prompts[1]!).day).toBe(7);
  });
});

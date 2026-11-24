import { describe, expect, it } from 'vitest';
import type { AccountId, StorytellerQuestion } from '@ticktale/core';
import type { StorytellerContextSnapshot } from '@ticktale/room';
import type { LlmStorytellerCallMetrics } from '@ticktale/llm';
import { createRoomLlmStoryteller } from '../../src/application/storyteller/room-llm-storyteller.js';
import type { AccountServices } from '../../src/application/accounts/services.js';
import { createRoomGameUsage } from '../../src/application/rooms/room-game-usage.js';

const owner = 'owner' as AccountId;
const question: StorytellerQuestion = { type: 'freeform', prompt: 'confirm', form: { type: 'confirmation' }, schema: { parse: value => value } };

describe('room LLM storyteller context and routing', () => {
  it('cancels pending credential loading before a restarted game can start a paid request', async () => {
    let release!: (value: { apiKey: string; baseUrl: string; model: string }[]) => void;
    const summaries: unknown[] = [];
    const usage = createRoomGameUsage('room', 'g', value => summaries.push(value));
    let requests = 0;
    const services = { aiSettings: { credentials: () => new Promise(resolve => { release = resolve; }) } } as unknown as AccountServices;
    const provider = createRoomLlmStoryteller({ services, ownerId: owner, signal: usage.signal, onRequest: usage.observe('storyteller', 0),
      getSnapshot: () => ({ gameId: 'g', phase: 'night', day: 0, players: [], scriptRoles: [], journal: [], releasedJournalSeqs: [] }),
      fetch: async () => { requests++; throw new Error('request should have been cancelled'); } });
    const pending = provider.decide({ type: 'freeform', prompt: '请选择恶魔伪装角色', schema: { parse: value => value } });
    usage.finish('restart');
    release([{ apiKey: 'test', baseUrl: 'https://test.invalid', model: 'test' }]);
    await expect(pending).rejects.toMatchObject({ reason: 'cancelled' });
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
    expect(bodies[0]!.messages[1]!.content).toContain('"askerSeat": 1');
    expect(bodies[0]!.messages[1]!.content).toContain('demonAmongTwo');
    expect(bodies[1]!.messages[1]!.content).toContain('information.received');
    expect(bodies[1]!.messages[1]!.content).toContain('昨夜查2、6，得到否');
    expect(bodies[1]!.messages[1]!.content).toContain('"actionId": "a1"');
  });
  it('resolves fixed forms without reading credentials, context or network', async () => {
    const metrics: LlmStorytellerCallMetrics[] = [];
    const forbidden = () => { throw new Error('fixed forms must not perform external reads'); };
    const services = { aiSettings: { credentials: forbidden } } as unknown as AccountServices;
    const provider = createRoomLlmStoryteller({ services, ownerId: owner, getSnapshot: forbidden,
      fetch: forbidden, onCall: metric => metrics.push(metric), now: () => 10,
    });
    await expect(provider.decide(question)).resolves.toEqual({ confirmed: true });
    expect(metrics).toEqual([{ route: 'fixed', questionType: 'freeform', outcome: 'success', attempts: 0, requests: 0, durationMs: 0, inputChars: 0 }]);
  });
  it('fails a discretionary production question when its working snapshot is unavailable', async () => {
    const services = { aiSettings: { credentials: async () => [] } } as unknown as AccountServices;
    const provider = createRoomLlmStoryteller({ services, ownerId: owner, getSnapshot: () => undefined });
    await expect(provider.decide({type: 'chooseAlignment', prompt: 'choose'})).rejects.toMatchObject({ reason: 'failed', requests: 0 });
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
    expect(prompt).toContain('"day": 1');
    expect(prompt).toContain('"perceivedRole": "empath"');
    expect(prompt).toContain('"publicAlive": true');
    expect(prompt).toContain('Investigator.rules');
    expect(prompt).toContain('醉酒或中毒');
    expect(prompt).not.toContain('Investigator.bluff');
    expect(prompt).not.toContain('Empath.rules');
    expect(JSON.parse(bodies[1]!).messages[1].content).toBe(prompt);
    await provider.decide({ ...discretionary });
    expect(JSON.parse(bodies[2]!).messages[1].content).toContain('"day": 7');
  });
});

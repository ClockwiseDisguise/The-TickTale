import { createOfficialRegistry } from '@ticktale/characters';
import type { AccountId } from '@ticktale/core';
import type { ChatFetch, PlayerContext, PlayerRoleAdvice, PlayerSpeechOpportunity } from '@ticktale/llm';
import type { AccountProfileDto, SnapshotDto } from '@ticktale/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import { roleCatalogue } from '../src/application/roles.js';
import { createPlayerWikiKnowledge } from '../src/application/services/player-wiki-knowledge.js';
import { playerScriptRoles } from '../src/application/services/room-ai-player-reference.js';
import { createSoloGameService } from '../src/application/services/solo-game.js';
import { createSoloGameUsage } from '../src/application/services/solo-game-usage.js';
import { createAccountContainer } from '../src/composition/container.js';
import { readServerConfig } from '../src/config/env.js';
import { createServer, type ApplicationServer } from '../src/server.js';

vi.mock(import('../src/application/services/solo-game.js'), { spy: true });

const config = readServerConfig({
  TICKTALE_STORAGE: 'memory',
  TICKTALE_AI_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString('base64'),
});
const logger = { info() {}, warn() {}, error() {} };
const now = () => 1000;
const owner: AccountProfileDto = {
  id: 'af96184d-a49d-48fd-8e28-07fa61c4f0a1', username: 'owner', displayName: '房主',
  email: 'owner@solo.invalid', avatar: null, createdAt: now(), recordsVisibility: 'private', role: 'user',
};
const modelUrl = 'https://model.example/chat/completions';
const speech: PlayerSpeechOpportunity = { id: 'speech-1', kind: 'public', reason: '轮到你发言。' };
const declaration = { kind: 'public', body: '我是调查员。' };
const investigatorCard = {
  id: 'investigator', name: '调查员', ruleStatus: 'full',
  ability: '镇民。在你的首个夜晚，你会得知两名玩家和一个爪牙角色：这两名玩家之一是该角色。',
};
const investigatorAdvice = { roleId: 'investigator', kind: 'bluff', paragraphs: ['先把首夜的信息讲清楚。'] };

function seat(gameId = 'game-one'): PlayerContext {
  const players = Array.from({ length: 5 }, (_, i) => ({
    id: 'p' + (i + 1), seat: i + 1, name: '玩家' + (i + 1), alive: true,
  }));
  const perceivedRole = 'fortune-teller';
  const snapshot: SnapshotDto = {
    serverTime: now(),
    room: {
      id: '123456', title: '测试', status: 'playing', hostId: 'p1', storyteller: { kind: 'ai' },
      seatCount: 5, memberLimit: 64, spectatorVisibility: 'public', members: players.map(player => ({
        accountId: player.id, displayName: player.name, seat: player.seat, joinedAt: now(),
      })), version: 1, createdAt: now(), updatedAt: now(),
    },
    setup: {
      seatCount: 5, deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
      script: { id: 'trouble-brewing', name: '暗流涌动', minPlayers: 5, maxPlayers: 15,
        roles: ['fortuneteller', 'investigator', 'soldier', 'poisoner', 'imp'] },
      readiness: { scriptSelected: true, seatCountInRange: true, allSeatsOccupied: true, allSeatsPreset: true,
        assignmentValid: true, canStart: false },
    },
    roles: roleCatalogue(createOfficialRegistry()), game: null,
  };
  return { gameId, playerId: 'p2', seat: 2, day: 1, phase: 'day', stage: 'chat',
    self: { role: perceivedRole, alignment: 'good' }, players, scriptRoles: playerScriptRoles(snapshot, perceivedRole) };
}

interface ModelInput {
  readonly context: {
    readonly coverCandidateIds?: string[];
    readonly scriptRoles: { id: string; name: string; ruleStatus: string; ability?: string }[];
    readonly roleAdvice?: PlayerRoleAdvice[];
  };
}

const servers: ApplicationServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.shutdown()));
  vi.mocked(createSoloGameService).mockClear();
  vi.unstubAllGlobals();
});

async function start(wikiFetch: typeof fetch, ...answers: unknown[]) {
  const inputs: ModelInput[] = [];
  const playerFetch = vi.fn<ChatFetch>(async (url, init) => {
    if (url !== modelUrl) throw new Error('Unexpected model endpoint');
    const { messages } = JSON.parse(init.body) as { messages: { content: string }[] };
    const index = inputs.push(JSON.parse(messages[1]!.content) as ModelInput) - 1;
    const answer = answers[index] ?? declaration;
    return Response.json({ choices: [{ message: { content: JSON.stringify({ answer }) } }],
      usage: { prompt_tokens: 20 + index, completion_tokens: 4 } });
  });
  // Keep the pre-wiring provider deterministic too, while detecting fallback to the default transport.
  const defaultFetch = vi.fn(playerFetch);
  vi.stubGlobal('fetch', defaultFetch);
  const container = await createAccountContainer(config, logger, { now });
  const preset = await container.aiPresets.create({ name: '模型', baseUrl: modelUrl });
  await container.aiSettings.update(owner.id as AccountId, [{ id: 'main', presetId: preset.id, model: 'test', apiKey: 'test-key' }]);
  const createWikiKnowledge = vi.fn<typeof createPlayerWikiKnowledge>(options => {
    const wiki = createPlayerWikiKnowledge({ ...options, fetch: wikiFetch });
    vi.spyOn(wiki, 'load');
    return wiki;
  });
  servers.push(await createServer({ config, container, logger, now, createWikiKnowledge, playerFetch }));
  const solo = vi.mocked(createSoloGameService).mock.lastCall![0];
  return {
    createPlayer: (usage?: ReturnType<typeof createSoloGameUsage>) => solo.createPlayer(owner, solo.now!, usage),
    inputs, createWikiKnowledge, playerFetch, defaultFetch,
  };
}

it('delivers candidate cards and retrieved bluff advice through players sharing one server cache', async () => {
  const wikiFetch = vi.fn<typeof fetch>(async input => {
    const title = new URL(String(input)).searchParams.get('page');
    const advice = title === '调查员' ? investigatorAdvice.paragraphs[0] : '白天多听其他玩家的发言。';
    return Response.json({ parse: { revid: 123, text: '<h2>伪装成' + title + '</h2><p>' + advice + '</p>' } });
  });
  const { createPlayer, inputs, createWikiKnowledge, defaultFetch } = await start(wikiFetch);

  for (const gameId of ['game-one', 'game-two']) {
    await expect(createPlayer().speak(seat(gameId), speech, { deadlineAt: now() + 1000 })).resolves.toMatchObject({ intent: declaration });
  }

  expect(inputs).toHaveLength(2);
  for (const { context } of inputs) {
    expect(context.coverCandidateIds).toEqual(expect.arrayContaining(['investigator', 'soldier']));
    expect(context.scriptRoles).toContainEqual(investigatorCard);
    expect(context.scriptRoles).toContainEqual({
      id: 'soldier', name: '士兵', ruleStatus: 'full', ability: '镇民。恶魔的负面能力对你无效。',
    });
    expect(context.scriptRoles.filter(card => card.name === '占卜师').map(card => card.id)).toEqual(['fortune-teller']);
    expect(context.roleAdvice ?? []).toContainEqual(investigatorAdvice);
  }
  expect(wikiFetch.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('page')).sort()).toEqual(['士兵', '调查员']);
  expect(createWikiKnowledge).toHaveBeenCalledExactlyOnceWith({ now });
  expect(defaultFetch).not.toHaveBeenCalled();
});

it('skips model calls for invalid or cancelled speech and skips the Wiki for votes', async () => {
  const wikiFetch = vi.fn<typeof fetch>();
  const vote = { kind: 'vote', raised: false, useDeadVote: false };
  const { createPlayer, inputs, createWikiKnowledge } = await start(wikiFetch, vote);
  const player = createPlayer();
  const controller = new AbortController();
  controller.abort();

  await expect(player.speak(seat(), { ...speech, kind: 'reply', peerId: 'absent' })).rejects.toMatchObject({ reason: 'invalid-request', requests: 0 });
  await expect(player.speak(seat(), speech, { signal: controller.signal })).rejects.toMatchObject({ reason: 'cancelled', requests: 0 });
  await expect(player.speak(seat(), speech, { deadlineAt: now() })).rejects.toMatchObject({ reason: 'timeout', requests: 0 });
  expect(inputs).toHaveLength(0);
  await expect(player.decide(seat(), { id: 'vote-1', kind: 'vote', prompt: '投票', nominator: 1, nominee: 3,
    canRaise: true, isDead: false, deadVoteAvailable: false })).resolves.toMatchObject({ intent: vote });

  expect(inputs).toHaveLength(1);
  expect(inputs[0]!.context.roleAdvice).toBeUndefined();
  expect(wikiFetch).not.toHaveBeenCalled();
  expect(createWikiKnowledge).toHaveBeenCalledTimes(1);
  expect(createWikiKnowledge.mock.results[0]!.value.load).not.toHaveBeenCalled();
});

it('keeps the complete candidate card through a Wiki outage and counts the model repair', async () => {
  const wikiFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }));
  const { createPlayer, inputs } = await start(wikiFetch, { kind: 'direct', peerId: 'p1', body: '你好。' }, declaration);
  const report = vi.fn();
  const usage = createSoloGameUsage('solo-one', report);

  await expect(createPlayer(usage).speak(seat(), speech)).resolves.toMatchObject({ intent: declaration });
  usage.finish('shutdown');

  expect(wikiFetch).toHaveBeenCalledTimes(2);
  expect(inputs).toHaveLength(2);
  for (const { context } of inputs) {
    expect(context.scriptRoles).toContainEqual(investigatorCard);
    expect(context.roleAdvice?.some(advice => advice.kind === 'bluff') ?? false).toBe(false);
  }
  expect(report).toHaveBeenCalledWith(expect.objectContaining({
    soloId: 'solo-one', requests: 2, receipts: 2, inputTokens: 41, outputTokens: 8, unknownUsageRequests: 0,
    buckets: [
      { model: 'test', task: 'public-chat', attempt: 'initial', requests: 1, receipts: 1, inputTokens: 20, outputTokens: 4 },
      { model: 'test', task: 'public-chat', attempt: 'repair', requests: 1, receipts: 1, inputTokens: 21, outputTokens: 4 },
    ],
  }));
});

function pendingWiki() {
  const fetch = vi.fn<typeof globalThis.fetch>((_input, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
  }));
  const knowledge = createPlayerWikiKnowledge({ fetch, now });
  const dispose = vi.spyOn(knowledge, 'dispose');
  return { fetch, knowledge, dispose, load: () => knowledge.load([{ roleId: 'investigator', kind: 'bluff' }],
    { signal: new AbortController().signal, deadlineAt: now() + 1000 }) };
}

it('releases an in-flight Wiki request when server initialization fails', async () => {
  const wiki = pendingWiki();
  const failure = new Error('registry startup failure');
  const registry = { ...createOfficialRegistry(), all() { throw failure; } };
  let pending: ReturnType<typeof wiki.load> | undefined;

  await expect(createServer({ config, logger, now, registry, createWikiKnowledge: () => {
    pending = wiki.load();
    return wiki.knowledge;
  } })).rejects.toBe(failure);

  expect(wiki.fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await expect(pending).resolves.toEqual([]);
  expect(wiki.dispose).toHaveBeenCalledTimes(1);
});

it('aborts Wiki transport and disposes the cache once on repeated shutdown', async () => {
  const wiki = pendingWiki();
  const server = await createServer({ config, logger, now, createWikiKnowledge: () => wiki.knowledge });
  servers.push(server);
  const pending = wiki.load();
  expect(wiki.fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);

  const closing = server.shutdown();
  expect(server.shutdown()).toBe(closing);
  await closing;

  expect(wiki.fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await expect(pending).resolves.toEqual([]);
  expect(wiki.dispose).toHaveBeenCalledTimes(1);
});

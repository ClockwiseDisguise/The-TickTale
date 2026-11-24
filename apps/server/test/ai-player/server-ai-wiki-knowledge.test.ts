import { createOfficialRegistry } from '@ticktale/characters';
import { KNOWLEDGE_VERSION, selectBrief } from '@ticktale/characters/knowledge/brief';
import type { AccountId } from '@ticktale/core';
import type { ChatFetch, PlayerContext, PlayerRoleAdvice, PlayerSpeechOpportunity } from '@ticktale/llm';
import type { AccountProfileDto, SnapshotDto } from '@ticktale/protocol';
import { afterEach, expect, it, vi } from 'vitest';
import { roleCatalogue } from '../../src/application/rooms/roles.js';
import { createPlayerWikiKnowledge } from '../../src/application/ai-player/player-wiki-knowledge.js';
import { playerScriptRoles } from '../../src/application/ai-player/runtime/room-ai-player-reference.js';
import { createApplication } from '../../src/application/create-application.js';
import { createAccountContainer } from '../../src/infrastructure/account-container.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import { createServer, type ApplicationServer } from '../../src/server.js';

vi.mock(import('../../src/application/create-application.js'), { spy: true });

const config = readServerConfig({
  TICKTALE_STORAGE: 'memory',
  TICKTALE_AI_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString('base64'),
});
const logger = { info() {}, warn() {}, error() {} };
const now = () => 1000;
const owner: AccountProfileDto = {
  id: 'af96184d-a49d-48fd-8e28-07fa61c4f0a1', username: 'owner', displayName: '房主',
  email: 'owner@example.invalid', avatar: null, createdAt: now(), recordsVisibility: 'private', role: 'user',
};
const modelUrl = 'https://model.example/chat/completions';
const speech: PlayerSpeechOpportunity = { id: 'speech-1', kind: 'public', reason: '轮到你发言。' };
const declaration = { kind: 'public', body: '我是调查员。' };
const investigatorCard = {
  id: 'investigator', name: '调查员', ruleStatus: 'full',
  ability: '镇民。在你的首个夜晚，你会得知两名玩家和一个爪牙角色：这两名玩家之一是该角色。',
};
const investigatorBluff = selectBrief(KNOWLEDGE_VERSION, 'investigator', 'bluff', [], 600).packets
  .find(packet => packet.id === 'Investigator.bluff')!;
const investigatorAdvice = { roleId: 'investigator', kind: 'bluff', paragraphs: [investigatorBluff.text] };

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
    readonly scriptRoles: { id: string; name: string; ruleStatus: string; ability?: string;
      rulePacket?: {id:string; version:string; text:string; sourceRevision:number} }[];
    readonly roleAdvice?: PlayerRoleAdvice[];
  };
}

const servers: ApplicationServer[] = [];


afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.shutdown()));
  vi.mocked(createApplication).mockClear();
  vi.unstubAllGlobals();
});

async function start(...answers: unknown[]) {
  const inputs: ModelInput[] = [];
  const playerFetch = vi.fn<ChatFetch>(async (url, init) => {
    if (url !== modelUrl) throw Error('Unexpected model endpoint');
    const { messages } = JSON.parse(init.body) as { messages: { content: string }[] };
    const index = inputs.push(JSON.parse(messages[1]!.content) as ModelInput) - 1;
    const answer = answers[index] ?? declaration;
    if (answer instanceof Response) return answer;
    return Response.json({ choices: [{ message: { content: JSON.stringify({ answer }) } }],
      usage: { prompt_tokens: 20 + index, completion_tokens: 4 } });
  });
  const outside = vi.fn(() => { throw Error('External network disabled'); });
  vi.stubGlobal('fetch', outside);
  const container = await createAccountContainer(config, logger, { now });
  const preset = await container.aiPresets.create({ name: '模型', baseUrl: modelUrl });
  const primary = {id:'main',presetId:preset.id,model:'test',apiKey:'test-key'};
  await container.aiSettings.update(owner.id as AccountId, [primary, ...(answers.some(a => a instanceof Response)
    ? [{...primary,id:'backup',apiKey:'backup-test-key'}] : [])]);
  const knowledge = createPlayerWikiKnowledge({now});
  const lookup = vi.spyOn(knowledge,'load');
  const createWikiKnowledge = vi.fn(() => knowledge);
  const server = await createServer({ config, container, logger, now, createWikiKnowledge, playerFetch });
  servers.push(server);
  const factory = vi.mocked(createApplication).mock.calls[0]?.[2]?.createRoomPlayer;
  if (!factory) throw Error('Ordinary room player factory missing');
  const receipt = vi.fn();
  const observe = vi.fn(() => receipt);
  const createPlayer = (gameId: string) => factory({
    roomId: '123456', gameId, memberId: 'p2', ownerId: owner.id, signal: new AbortController().signal,
    onRequest: observe, reserveAttempt: () => () => {},
  });
  return {inputs,lookup,createWikiKnowledge,createPlayer,outside,observe,receipt,server,knowledge};
}

it('loads the same local candidate packets through the ordinary server factory in two games', async () => {
  const {inputs,createPlayer,createWikiKnowledge,outside} = await start();
  for (const id of ['game-one','game-two']) {
    await expect(createPlayer(id).speak(seat(id),speech,{deadlineAt:now()+1000})).resolves.toMatchObject({intent:declaration});
  }
  expect(inputs).toHaveLength(2);
  for (const {context} of inputs) {
    expect(context.coverCandidateIds).toEqual(expect.arrayContaining(['investigator','soldier']));
    const card = context.scriptRoles.find(r => r.id === 'investigator');
    expect(card).toMatchObject(investigatorCard);
    expect(card?.rulePacket).toMatchObject({id:'Investigator.rules',version:KNOWLEDGE_VERSION,sourceRevision:6197});
    expect(card?.rulePacket?.text).toContain('醉酒或中毒');
    expect(context.scriptRoles.filter(r => r.rulePacket).map(r=>r.id).sort()).toEqual(['fortune-teller','investigator','soldier']);
    expect(context.roleAdvice).toContainEqual(investigatorAdvice);
  }
  expect(createWikiKnowledge).toHaveBeenCalledOnce();
  expect(outside).not.toHaveBeenCalled();
});

it('skips lookup and model calls for invalid or cancelled speech and skips advice for votes', async () => {
  const vote = {kind:'vote',raised:false,useDeadVote:false};
  const {inputs,createPlayer,lookup,outside} = await start(vote);
  const player = createPlayer('game-one');
  await expect(player.speak(seat(),{...speech,kind:'reply',peerId:'absent'})).rejects.toMatchObject({reason:'invalid-request',requests:0});
  await expect(player.speak(seat(),speech,{signal:AbortSignal.abort()})).rejects.toMatchObject({reason:'cancelled',requests:0});
  await expect(player.speak(seat(),speech,{deadlineAt:now()})).rejects.toMatchObject({reason:'timeout',requests:0});
  expect(inputs).toHaveLength(0);
  await expect(player.decide(seat(),{id:'vote-1',kind:'vote',prompt:'投票',nominator:1,nominee:3,
    canRaise:true,isDead:false,deadVoteAvailable:false})).resolves.toMatchObject({intent:vote});
  expect(inputs[0]?.context.roleAdvice).toBeUndefined();
  expect(lookup).not.toHaveBeenCalled();
  expect(outside).not.toHaveBeenCalled();
});

it('repairs with the same complete local advice and records both fake transport receipts', async () => {
  const {inputs,createPlayer,observe,receipt,outside} = await start({kind:'direct',peerId:'p1',body:'你好。'},declaration);
  await expect(createPlayer('game-one').speak(seat(),speech)).resolves.toMatchObject({intent:declaration});
  expect(inputs).toHaveLength(2);
  expect(inputs[0]?.context.roleAdvice).toEqual(inputs[1]?.context.roleAdvice);
  expect(inputs[0]?.context.scriptRoles).toEqual(inputs[1]?.context.scriptRoles);
  for (const row of inputs) expect(row.context.roleAdvice).toContainEqual(investigatorAdvice);
  expect(observe).toHaveBeenCalledTimes(2);
  expect(receipt).toHaveBeenCalledTimes(2);
  expect(outside).not.toHaveBeenCalled();
});

it('uses a clean first-answer input with the same source revision after switching credentials', async () => {
  const {inputs,createPlayer,outside} = await start(new Response(null,{status:503}), declaration);
  await expect(createPlayer('game-one').speak(seat(),speech)).resolves.toMatchObject({intent:declaration});
  expect(inputs).toHaveLength(2);
  expect(inputs[1]?.context).toEqual(inputs[0]?.context);
  expect(inputs[1]?.context.scriptRoles.find(card => card.id === 'investigator')?.rulePacket?.sourceRevision).toBe(6197);
  expect(outside).not.toHaveBeenCalled();
});

it('disposes the local service once on shutdown and initialization failure', async () => {
  const {server,knowledge} = await start();
  const dispose = vi.spyOn(knowledge,'dispose');
  await Promise.all([server.shutdown(),server.shutdown()]);
  expect(dispose).toHaveBeenCalledOnce();
  const fallback = createPlayerWikiKnowledge({now});
  const failedDispose = vi.spyOn(fallback,'dispose');
  const error = Error('Failed to start registry');
  const registry = {...createOfficialRegistry(), all() { throw error; }};
  await expect(createServer({ config, logger, now, registry, createWikiKnowledge:() => fallback })).rejects.toBe(error);
  expect(failedDispose).toHaveBeenCalledOnce();
});

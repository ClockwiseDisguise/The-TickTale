import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApplicationActor } from '@ticktale/communication';
import type { ChatFetch, PlayerChatMessage, PlayerContext, PlayerTask } from '@ticktale/llm';
import { clientRequestSchema, PROTOCOL_VERSION, type ClientRequest, type RoomViewDto } from '@ticktale/protocol';
import { createApplication } from '../../src/application/create-application.js';
import type { ApplicationServer } from '../../src/server.js';
import type { RoomGameUsageSummary } from '../../src/application/rooms/room-game-usage.js';
import { owner, qualityServer } from '../support/room-ai-quality-fixture.js';

const ids = vi.hoisted(() => ({ next: 0 }));
vi.mock('node:crypto', async importOriginal => ({ ...await importOriginal<typeof import('node:crypto')>(),
  randomUUID: () => '00000000-0000-4000-8000-' + String(++ids.next).padStart(12, '0') }));
beforeEach(() => { ids.next = 0; });
vi.mock(import('../../src/application/create-application.js'), { spy: true });
const secret = '我是圣徒，先私下跟你留证。';
const bluff = '我跳调查员。首夜我得知1号和7号中有一人是投毒者。';
const interrupted = '我个人更怀疑7号，但还没定。';
const realReading = '我才是调查员。首夜我得知4号和5号中有一人是投毒者。';
const table = ['chef', 'saint', 'investigator', 'poisoner', 'mayor', 'empath', 'soldier', 'imp'];
interface Prompt { context: Omit<PlayerContext, 'chat'> & { chat: readonly (PlayerChatMessage & { id: string; sourceIds: string[] })[] }; task: PlayerTask }
let server: ApplicationServer | undefined;
afterEach(async () => { await server?.shutdown(); server = undefined; vi.mocked(createApplication).mockClear(); });


it.each([{ seat2: 'saint', winner: 'evil' }, { seat2: 'imp', winner: 'good' }])(
  'takes an eight-seat counterclaim through native ballots and execution when seat 2 is $seat2', async ({ seat2, winner }) => {
    let time = 1_000_000;
    let scene: 'opening' | 'private' | 'public' | 'counterclaim' | 'vote' = 'opening';
    const requests: { scene: string; prompt: Prompt; turns: number }[] = [];
    const model: ChatFetch = async (_url, init) => {
      const messages = JSON.parse(init.body).messages as { content: string }[];
      const prompt: Prompt = JSON.parse(messages[1]!.content);
      const { context, task } = prompt;
      requests.push({ scene, prompt, turns: messages.length });
      let answer: unknown = { kind: 'silent' };
      if (task.kind === 'reply' && scene === 'private' && context.seat === 2)
        answer = { kind: 'direct', peerId: task.peerId, body: secret, memo: { marks: [{ kind: 'roleClaim', bubble: 0 }] } };
      if (task.kind === 'public' && task.id.startsWith('public:') && scene === 'public' && context.seat === 2) {
        answer = messages.length === 2 ? { kind: 'public', body: '我是调查员。我每晚主动选一人查善恶。' }
          : { kind: 'public', body: bluff, followUps: [interrupted], memo: { marks: [{ kind: 'readingClaim', bubble: 0 }, { kind: 'inference', bubble: 1 }] } };
      }
      if (task.kind === 'public' && task.id.startsWith('public:') && scene === 'counterclaim' && context.seat === 3) answer = { kind: 'public', body: realReading };
      if (task.kind === 'vote') answer = { kind: 'vote', raised: context.seat !== 2, useDeadVote: false };
      if (task.kind === 'nominate' || task.kind === 'ability') answer = { kind: 'skip' };
      return Response.json({ choices: [{ message: { content: JSON.stringify({ answer }) } }], usage: { prompt_tokens: 20, completion_tokens: 4 } });
    };
    const summaries: RoomGameUsageSummary[] = [];
    const started = await qualityServer(model, () => time, false, summary => summaries.push(summary));
    server = started.server;
    const runtime = started.runtime;
    const send = (actor: ApplicationActor, type: ClientRequest['type'], payload: unknown) => runtime.application.request(actor,
      clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload }));
    const room = await send(owner, 'room.create', { title: '合成八席对跳', roomKey: 'Night-26', seatCount: 8, memberLimit: 12 }) as RoomViewDto;
    const roomId = room.id;
    const command = (type: string, extra = {}, actor = owner) => send(actor, 'game.command', { roomId, command: { type, ...extra } });
    const snapshot = async () => (await runtime.application.snapshot(owner, roomId)).game!;
    async function pump(count = 1, stepMs = 0) {
      for (let index = 0; index < count; index++) { time += stepMs; await runtime.tick(); await new Promise<void>(resolve => setImmediate(resolve)); }
    }
    await send(owner, 'room.chooseStoryteller', { roomId, kind: 'human' });
    const humans = new Map<number, ApplicationActor>();
    for (const seat of [1, 4, 5, 7, 8]) {
      const actor = { id: 'human-' + seat, displayName: '真人' + seat };
      humans.set(seat, actor);
      await send(actor, 'room.join', { roomId, roomKey: 'Night-26' });
      await send(actor, 'room.sit', { roomId, seat });
    }
    const filled = await send(owner, 'room.fillAiSeats', { roomId }) as RoomViewDto;
    const second = filled.members.find(member => member.seat === 2)!.accountId;
    expect(filled.members.filter(member => member.ai).map(member => member.seat).sort()).toEqual([2, 3, 6]);
    const roles = [...table];
    if (seat2 === 'imp') { roles[1] = 'imp'; roles[7] = 'saint'; }
    const delivered: { text: string; sender: string; recipients: readonly string[]; channel: string }[] = [];
    runtime.application.subscribeChatEvents(event => delivered.push({ text: event.entry.body,
      sender: event.entry.sender.accountId, recipients: event.recipients, channel: event.channel }));
    await send(owner, 'game.start', { roomId, configuration: { seatCount: 8,
      script: { id: 'fixture-eight', name: '合法八席', roles: [...roles, 'monk', 'librarian', 'washerwoman'], minPlayers: 5, maxPlayers: 15 },
      times: { night: 120, chat: 120, nomination: 30, debate: 30, vote: 5 }, rolePresets: roles.map((role, i) => ({ seat: i + 1, role })) } });
    async function hostAnswers() {
      for (const d of (await snapshot()).decisions) {
        if (d.kind !== 'storyteller') continue;
        let answer: unknown;
        if (d.type === 'pairInformation') {
          const pair = d.pairs.find(p => [p.first, p.second].includes(4) && [p.first, p.second].includes(5) && p.roles.includes('poisoner'));
          if (!pair) throw Error('缺少调查员合法配对');
          answer = { type: 'twoPlayersOneRole', players: [{ seat: pair.first }, { seat: pair.second }], role: 'poisoner' };
        } else if (d.type === 'information') answer = d.information!.value;
        else if (d.type === 'bluffs') answer = d.roles.slice(0, 3);
        else if (d.type === 'recognition') answer = true;
        else answer = { confirmed: true };
        await send(owner, 'decision.answer', { roomId, decisionId: d.id, answer });
      }
    }
    await pump(3);
    await command('enterNight');
    for (let i = 0; i < 50; i++) {
      await hostAnswers();
      const actor = humans.get(4)!;
      const poison = (await runtime.application.snapshot(actor, roomId)).game?.decisions.find(d => d.kind === 'choose' && d.canAnswer);
      if (poison) await send(actor, 'decision.answer', { roomId, decisionId: poison.id, answer: [{ seat: 7 }] });
      await pump();
      if (!(await snapshot()).busy) break;
    }
    expect((await snapshot()).busy).toBe(false);
    await command('enterDay'); await pump(4);
    const human = humans.get(1)!;
    const chat = (body: string) => send(human, 'chat.send', { roomId, channel: 'public', body });
    scene = 'private';
    await send(human, 'chat.send', { roomId, channel: 'direct', peerAccountId: second, body: '先私下留个说法？' });
    await pump(6);
    const privateDelivery = delivered.find(row => row.text === secret);
    expect(privateDelivery).toMatchObject({ channel: 'direct', sender: second });
    expect(privateDelivery?.recipients).toContain(human.id);
    expect(privateDelivery?.recipients).not.toContain(filled.members.find(member => member.seat === 6)!.accountId);
    scene = 'public';
    await chat('2号，你若跳调查员，首夜能报到哪一步？'); await pump(6);
    expect(delivered.some(row => row.text === bluff)).toBe(true);
    expect(requests.filter(row => row.scene === 'public' && row.prompt.context.seat === 2 && row.prompt.task.kind === 'public').map(row => row.turns)).toContain(4);
    scene = 'counterclaim';
    await chat('3号，等一下。你拿到的那组原话是什么？'); await pump(6);
    await pump(2, 4000);
    expect(delivered.some(row => row.text === interrupted)).toBe(false);
    expect(delivered.some(row => row.text === realReading)).toBe(true);
    const trueReader = requests.find(r => r.scene === 'counterclaim' && r.prompt.context.seat === 3 && r.prompt.task.kind === 'public')!;
    expect(JSON.stringify(trueReader.prompt.context.information)).toContain('投毒者');
    expect(JSON.stringify(trueReader.prompt)).not.toContain(secret);
    scene = 'vote';
    const relay = '转述2号：“' + bluff + '”';
    for (const seat of [5, 7]) await send(humans.get(seat)!, 'chat.send', { roomId, channel: 'public', body: relay });
    const testimony = '我昨晚亲自验到2号是邪恶。';
    await send(humans.get(8)!, 'chat.send', { roomId, channel: 'public', body: testimony });
    await command('nominations'); await pump(3);
    await command('nominate', { nominee: 2 }, human); await pump(2); await hostAnswers(); await pump(3);
    await command('startVote'); await pump(5);
    const initial = (await snapshot()).voting!;
    expect(initial.threshold).toBe(4);
    for (const actor of humans.values()) await send(actor, 'vote.set', { roomId, voteId: initial.id, raised: true, useDeadVote: false });
    await pump(3);
    expect((await snapshot()).voting!.ballots.filter(b => b.raised).map(b => b.seat).sort()).toEqual([1, 3, 4, 5, 6, 7, 8]);
    for (const _seat of initial.order) await send(owner, 'vote.advance', { roomId, voteId: initial.id });
    await pump(2);
    expect((await snapshot()).nominations.at(-1)).toMatchObject({ nominee: 2, votes: 7 });
    expect((await snapshot()).pendingExecution).toBe(2);
    await command('endNominations'); await pump(2);
    await command('execute'); await pump(5);
    const ended = await snapshot();
    expect(ended.lifecycle).toBe('ended');
    expect(summaries).toHaveLength(1);
    const usage = summaries[0]!;
    expect(usage.speechCost.partial).toEqual({requests:2,receipts:2,inputTokens:40,outputTokens:8});
    expect(usage.speechCost.complete.requests).toBeGreaterThanOrEqual(2);
    expect(usage.speechCost.unlinked.requests).toBe(0);
    expect(usage).toMatchObject({requests: requests.length, receipts: requests.length, inputTokens: requests.length * 20, outputTokens: requests.length * 4});
    expect(Object.values(usage.speechCost).reduce((sum, value) => sum + value.requests, 0))
      .toBe(requests.filter(row => ['public', 'direct', 'reply'].includes(row.prompt.task.kind)).length);
    expect(ended.verdict?.winner).toBe(winner);
    if (seat2 === 'saint') expect(ended.verdict?.reason).toBe('saint-executed');
    if (process.env.TICKTALE_COUNTERCLAIM_REPORT === '1') console.info(JSON.stringify({ seat2, winner: ended.verdict?.winner,
      reason: ended.verdict?.reason, requests: requests.length, repairRequests: requests.filter(r => r.turns === 4).length,
      ballots: ended.nominations.at(-1)?.votes, privateSent: delivered.filter(row => row.text === secret).length,
      publicPrefix: delivered.filter(row => row.text === bluff).length, interruptedTails: delivered.filter(row => row.text === interrupted).length,
      inputTokensSynthetic: usage.inputTokens, outputTokensSynthetic: usage.outputTokens, speechCost: usage.speechCost }));
    const voted = requests.find(r => r.prompt.task.kind === 'vote' && r.prompt.context.seat === 6)!.prompt.context;
    const original = voted.chat.find(row => row.body === bluff)!;
    const echoes = voted.chat.filter(row => row.body === relay);
    expect(echoes).toHaveLength(2);
    expect(echoes.map(row => row.sourceIds)).toEqual([[original.id], [original.id]]);
    const witness = voted.chat.find(row => row.body === testimony)!;
    expect(witness.sourceIds).toEqual([witness.id]);
    expect(voted.publicFacts?.find(row => row.id === 'current-day')?.text).toContain('门槛4票');
    expect(JSON.stringify(voted)).not.toContain(secret);
  }, 30000);

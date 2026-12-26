import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import type { AccountId, GameId, RandomSource } from '@ticktale/core';
import { randomSetupPresets } from '@ticktale/core';
import { createOfficialRegistry, troubleBrewingCatalogue } from '@ticktale/characters';
import { createCredentialCipher } from '@ticktale/accounts';
import { createLlmPlayer, type PlayerContext, type PlayerTask } from '@ticktale/llm';
import {
  createInMemoryAdmissionPluginStateRepository,
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryFriendRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore,
} from '@ticktale/persistence';
import { clientRequestSchema, PROTOCOL_VERSION, type AccountProfileDto, type ClientRequest, type DecisionDto, type GameDto, type RoomViewDto } from '@ticktale/protocol';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createApplication } from '../../src/application/create-application.js';
import { loadRoomPlayerContent } from '../../src/application/ai-player/runtime/player-content.js';
import type { RoomGameUsageSummary } from '../../src/application/rooms/room-game-usage.js';
import { createQualityTable, scriptPlayerTurn } from '../support/room-ai-quality-fixture.js';

const registry = createOfficialRegistry();
let content: Awaited<ReturnType<typeof loadRoomPlayerContent>>;
// Only the frozen public content is shared; each trajectory creates its own runtime and stores.
beforeAll(async () => { content = await loadRoomPlayerContent(registry.all().map(role => role.id)); });
const random: RandomSource = { next: () => 0, int: min => min, pick: rows => rows[0]!, shuffle: rows => [...rows] };
// A repeatable deal of the actual Trouble Brewing script. Seat policies only see their own projected state.
const roleOrder = ['soldier', 'mayor', 'slayer', 'monk', 'undertaker', 'ravenkeeper', 'chef', 'empath', 'librarian', 'saint', 'recluse'];
const script = { id: 'trouble-brewing', name: '暗流涌动', minPlayers: 5, maxPlayers: 15,
  roles: [...new Set([...roleOrder, ...troubleBrewingCatalogue.map(role => role.id)])] };
const times = { night: 45, chat: 60, nomination: 30, debate: 15, vote: 5 };
const person = (id: string): AccountProfileDto => ({ id, username: id, displayName: id, email: id + '@test.invalid', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, createdAt: 0, recordsVisibility: 'private', tutorialSeen: true, role: 'user' });
const owner = person('owner');
const storyteller = person('storyteller');
const payer = person('second-owner');
const cases = [5, 7, 10, 15].flatMap(n => Array.from({ length: n + 1 }, (_, a) => ['human', 'ai'].map(hosting => ({ n, a, hosting })))).flat();

async function attachModel(services: ReturnType<typeof createAccountServices>, actor: AccountProfileDto, model: string) {
  const preset = await services.aiPresets.create({ name: model, baseUrl: 'https://matrix.invalid/chat/completions' });
  await services.aiSettings.update(actor.id as AccountId, [{ id: 'test', presetId: preset.id, apiKey: 'local', model }]);
}

async function createServices(withOwnerModel = true) {
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(),
    createMemoryRecordRepositories(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(),
    { sessionTtlMs: 60_000, aiSettingsRepository: createInMemoryAiSettingsRepository(),
      admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(),
      aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(), customScriptRepository: createInMemoryCustomScriptRepository(), aiSettingsCipher: createCredentialCipher(Buffer.alloc(32, 8)) });
  if (withOwnerModel) await attachModel(services, owner, 'matrix');
  return services;
}

async function createTable(runtime: ReturnType<typeof createApplication>, n: number, hosting: string, extraSpectators = 0) {
  const humanHost = hosting === 'human';
  let requestId = 0, roomId = '';
  const send = (actor: AccountProfileDto, type: ClientRequest['type'], data: Record<string, unknown> = {}) => {
    const payload = type === 'room.create' ? data : { roomId, ...data };
    return runtime.application.request(actor, clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: 'm-' + ++requestId, type, payload }));
  };
  const room = await send(owner, 'room.create', { title: '人数验收', roomKey: 'Matrix', memberLimit: n + (humanHost ? 2 : 1) + extraSpectators, seatCount: n }) as RoomViewDto;
  roomId = room.id;
  await send(owner, 'room.chooseStoryteller', { kind: hosting });
  if (humanHost) {
    await send(storyteller, 'room.join', { roomKey: 'Matrix' });
    await send(owner, 'room.transferStoryteller', { targetId: storyteller.id });
  }
  const command = (actor: AccountProfileDto, type: string, extra = {}) => send(actor, 'game.command', { command: { type, ...extra } });
  const read = (actor: AccountProfileDto) => runtime.application.snapshot(actor, roomId);
  return { roomId, send, read, command, controller: humanHost ? storyteller : owner };
}

function humanAnswer(decision: DecisionDto): unknown {
  switch (decision.type) {
    case 'choosePlayer': return decision.candidates.slice(0, decision.min);
    case 'chooseRole': return decision.roles[0];
    case 'chooseAlignment': return 'good';
    case 'pairInformation': {
      const pair = decision.pairs[0];
      return pair ? { type: 'twoPlayersOneRole', players: [{ seat: pair.first }, { seat: pair.second }], role: pair.roles[0] } : { type: decision.noneType };
    }
    case 'recognition': return true;
    case 'information': return decision.information!.value;
    case 'informationPlan': {
      const { plan } = decision.informationPlan!;
      const option = plan.options.find(option => option.id === plan.defaultOptionId) ?? plan.options[0]!;
      const registrationVariantId = plan.defaultVariantByOption[option.id] ?? option.registrationVariantIds[0];
      return { planId: plan.id, revision: plan.revision, optionId: option.id,
        ...(registrationVariantId === undefined ? {} : { registrationVariantId }) };
    }
    case 'informationPlanFilter': {
      const { planId, revision, queryId } = decision.informationPlanFilter!;
      return { planId, revision, queryId, candidateIndex: 0 };
    }
    case 'confirmation': return { confirmed: true };
    case 'grimoire': return { confirmed: true, ...(decision.grimoire!.editable ? { players: decision.grimoire!.players } : {}) };
    case 'bluffs': return decision.roles.slice(0, decision.max);
    case 'registerPlayer': return decision.registration!.allowed[0];
    default: throw new Error('Unhandled human decision: ' + decision.prompt);
  }
}

function modelAnswer(context: PlayerContext, task: PlayerTask) {
  switch (task.kind) {
    case 'speech': return { silent: true };
    case 'choosePlayers': return { kind: task.kind, seats: task.candidates.slice(0, task.min) };
    case 'chooseRole': return { kind: task.kind, roleId: task.candidates[0] };
    case 'chooseAlignment': return { kind: task.kind, alignment: task.candidates[0] };
    case 'nominate': {
      const targetSeat = Math.max(...context.board.filter(player => player.alive).map(player => player.seat));
      return task.candidates.includes(targetSeat) ? { kind: 'nominate', targetSeat } : { kind: 'skip' };
    }
    case 'vote': return { kind: 'vote', raised: task.canRaise, useDeadVote: task.canRaise && task.isDead };
    case 'ability': return { kind: 'skip' };
    case 'confirm': return { kind: 'confirm' };
  }
}

afterEach(() => vi.unstubAllGlobals());

async function runTrajectory({ n, a, hosting, transferBilling = false }: { n: number; a: number; hosting: string; transferBilling?: boolean }) {
  const humanHost = hosting === 'human';
  let at = 100_000;
  const now = () => at;
  const services = await createServices(a > 0 || !humanHost);
  if (transferBilling) await attachModel(services, payer, 'player-only');
  const seatOwners = new Map<number, string>();
  const summaries: RoomGameUsageSummary[] = [];
  const signals: AbortSignal[] = [], aiIds = new Set<string>(), seenPlayers = new Set<string>();
  const offered = new Set<string>(), spySeats = new Set<number>();
  const observedRoles = new Map<number, string | null>();
  const invalid: string[] = [];
  function observe(context: PlayerContext, bindingId: string) {
    offered.add(bindingId);
    observedRoles.set(context.self.seat, context.self.role);
    if (seatOwners.get(context.self.seat) !== bindingId || context.board.some(row => 'role' in row)) invalid.push('Cross-seat provider context');
    if (context.information.some(row => row.text.startsWith('{"type":"grimoire.displayed",'))) spySeats.add(context.self.seat);
  }
  let playerPosts = 0, storytellerPosts = 0, postsAfterTransfer = 0;
  let transferredBack = false;
  vi.stubGlobal('fetch', async (url: string, input: { body: string }) => {
    if (!url.startsWith('https://matrix.invalid/')) { invalid.push('Unexpected destination'); throw new Error('Unexpected destination'); }
    if (playerPosts + storytellerPosts === 0) {
      const archived = await services.gameArchive.list({ kind: 'admin' }, { limit: 1, status: 'running' });
      if (archived.items.length !== 1) invalid.push('No durable archive before first request');
    }
    const body = JSON.parse(input.body);
    const prompt = body.messages[1].content as string;
    let answer: unknown;
    if (prompt.startsWith('{')) {
      const context = JSON.parse(prompt) as PlayerContext & { task: PlayerTask };
      const { task } = context;
      const id = seatOwners.get(context.self.seat);
      if (!id || !aiIds.has(id) || context.board.some(player => 'role' in player)) invalid.push('Cross-seat wire projection');
      if (body.model !== (transferBilling ? 'player-only' : 'matrix')) invalid.push('Player billed to the wrong owner');
      if (transferredBack) postsAfterTransfer++;
      if (id) seenPlayers.add(id); playerPosts++;
      answer = modelAnswer(context, task);
    } else {
      if (body.model !== 'matrix') invalid.push('Storyteller billed to the wrong owner');
      storytellerPosts++;
      // Use only the currently offered answer contract, including its legal menu.
      answer = JSON.parse(prompt.split('示例信封：\n')[1]!.split('\n')[0]!).answer;
    }
    return { ok: true, status: 200, json: async () => ({ usage: { prompt_tokens: 3, completion_tokens: 1 },
      choices: [{ message: { content: JSON.stringify(prompt.startsWith('{') ? { update: {}, answer } : { answer }) } }] }) };
  });
  const warnings: string[] = [];
  const runtime = createApplication(services, 'session', { now, random, manualClock: true, playerContent: content, playerRandom: () => 0, registry,
    logger: { info: () => {}, warn: message => warnings.push(message), error: message => warnings.push(message) },
    onRoomUsage: summary => summaries.push(summary),
    createRoomPlayer: binding => {
      signals.push(binding.signal); aiIds.add(binding.memberId);
      const player = createLlmPlayer({ now, loadCredentials: () => services.aiSettings.credentials(binding.ownerId as AccountId),
        content, scriptRoleIds: binding.scriptRoleIds, scriptRoles: binding.scriptRoles,
        onRequest: binding.onRequest, reserveAttempt: binding.reserveAttempt });
      return {
        decide(ctx, task, opts) { observe(ctx, binding.memberId); return player.decide(ctx, task, opts); },
        speak(ctx, task, opts) { observe(ctx, binding.memberId); return player.speak(ctx, task, opts); },
      };
    },
  });
  const failures: string[] = [];
  runtime.application.subscribeFailures(event => failures.push(event.error.message));
  const records = vi.spyOn(services.gameStats, 'recordGame');

  const humanBySeat = new Map<number, AccountProfileDto>();
  const activities = new Set<string>();
  const votes = new Set<string>();
  let latest: GameDto | null = null;
  try {
    const { roomId, send, read, command, controller } = await createTable(runtime, n, hosting, transferBilling ? 1 : 0);
    const seats = Array.from({ length: n }, (_, i) => i + 1);
    const bots = new Set([...seats.filter(seat => seat % 2 === 1), ...seats.filter(seat => seat % 2 === 0)].slice(0, a));
    for (const seat of seats) {
      if (bots.has(seat)) continue;
      const actor = person('player' + seat); humanBySeat.set(seat, actor);
      await send(actor, 'room.join', { roomKey: 'Matrix' });
      await send(actor, 'room.sit', { seat });
    }
    if (a) await send(controller, 'room.fillAiSeats');
    const filled = await read(owner);
    expect(filled.room.members.filter(member => member.ai).map(member => member.seat)).toEqual(seats.filter(seat => bots.has(seat)));
    expect(filled.room.members.find(member => member.accountId === owner.id)?.seat).toBeNull();
    await send(controller, 'room.setScript', { script });
    await send(controller, 'room.setDeliveryDelay', { minSeconds: 0, maxSeconds: 0 });
    for (const member of (await read(owner)).room.members) if (member.ai && member.seat !== null) seatOwners.set(member.seat, member.accountId);
    if (humanHost) {
      const rolePresets = randomSetupPresets(script, n, registry, random)!;
      await send(controller, 'game.start', { configuration: { seatCount: n, script, times, rolePresets } });
    } else {
      for (const [key, value] of Object.entries(times)) await send(controller, 'room.setTime', { key, value });
      if (transferBilling) {
        await send(payer, 'room.join', { roomKey: 'Matrix' });
        await send(owner, 'room.transferHost', { targetId: payer.id });
      }
      await send(transferBilling ? payer : controller, 'game.start');
    }
    const id = (await read(owner)).game!.id as GameId;
    expect(await services.gameArchive.detail({ kind: 'admin' }, id)).toMatchObject({
      roomId, source: 'room', status: 'running', storytellerType: hosting, roster: !a ? 'human' : a === n ? 'ai' : 'mixed',
    });
    expect(await services.gameArchive.detail({ kind: 'participant', accountId: owner.id as AccountId }, id)).toBeUndefined();
    if (humanHost) expect(await services.gameArchive.detail({ kind: 'participant', accountId: storyteller.id as AccountId }, id))
      .toMatchObject({ status: 'running', revealed: false });
    for (let tick = 0; tick < 420; tick++) {
      await runtime.tick();
      await new Promise<void>(resolve => setImmediate(resolve));
      const view = await read(owner);
      const game = view.game;
      if (!game) throw new Error('Game detached before settlement');
      latest = game;
      if (view.room.status === 'finished') break;
      if (transferBilling && !transferredBack && !game.busy) {
        await send(payer, 'room.transferHost', { targetId: owner.id });
        transferredBack = true;
      }
      expect(game.self).toBeUndefined();
      expect(game.players.every(player => player.role === undefined)).toBe(true);
      expect(failures).toEqual([]);
      activities.add(game.phase); if (game.voting) activities.add('vote');
      if (humanHost) {
        const hostGame = (await read(storyteller)).game!;
        for (const decision of hostGame.decisions.filter(d => d.kind === 'storyteller' && d.canAnswer)) {
          await send(storyteller, 'decision.answer', { decisionId: decision.id, answer: humanAnswer(decision) });
        }
        if (!hostGame.busy && hostGame.lifecycle === 'ready') await command(storyteller, 'enterNight');
        else if (!hostGame.busy && hostGame.phase === 'night') await command(storyteller, 'enterDay');
        else if (!hostGame.busy && hostGame.dayStage === 'execution') await command(storyteller, 'execute');
        else if (!hostGame.busy && hostGame.dayStage === 'complete') await command(storyteller, 'enterNight');
      }
      if (game.phase === 'night' || game.lifecycle === 'ready' || game.busy && !game.voting) {
        for (const [seat, actor] of humanBySeat) {
          const own = (await read(actor)).game!;
          for (const decision of own.decisions.filter(d => d.canAnswer)) {
            expect(decision.ownerSeat).toBe(seat);
            await send(actor, 'decision.answer', { decisionId: decision.id, answer: humanAnswer(decision) });
          }
          if (own.grimoire?.id) await send(actor, 'grimoire.finish', { grantId: own.grimoire.id });
        }
      }
      if (!a && game.phase === 'day' && !game.busy && game.dayStage === 'nominations' && !game.nominations.length) {
        const living = game.players.filter(player => player.alive);
        await command(humanBySeat.get(living[0]!.seat)!, 'nominate', { nominee: living.at(-1)!.seat });
      }
      if (game.voting && !votes.has(game.voting.id)) {
        votes.add(game.voting.id);
        for (const [seat, actor] of humanBySeat) {
          if (!game.voting.order.includes(seat)) continue;
          const alive = game.players.find(row => row.seat === seat)!.alive;
          await send(actor, 'vote.set', { voteId: game.voting.id, raised: true, useDeadVote: !alive });
        }
      }
      // Enter a new clock edge after model continuations can deliver a response.
      at += 2_000;
    }
    expect(latest?.verdict, JSON.stringify({ phase: latest?.phase, stage: latest?.dayStage, operation: latest?.operation, day: latest?.dayNumber, activities: [...activities], failures, warnings })).toBeTruthy();
    if (transferBilling) { expect(postsAfterTransfer).toBeGreaterThan(0); expect(storytellerPosts).toBeGreaterThan(0); }
    expect(invalid).toEqual([]);
    for (const [seat, role] of observedRoles) expect(spySeats.has(seat), 'Spy grimoire at seat ' + seat).toBe(role === 'spy');
    for (const state of ['night', 'day', 'vote']) expect(activities.has(state), state).toBe(true);
    expect(aiIds.size).toBe(a);
    expect(offered).toEqual(aiIds);
    expect(seenPlayers).toEqual(aiIds);
    expect(warnings.filter(message => message.includes('合法默认行动'))).toEqual([]);
    if (a) expect(playerPosts).toBeGreaterThan(0);
    else expect(playerPosts).toBe(0);
    expect(records).toHaveBeenCalledTimes(a ? 0 : 1);
    for (const actorId of [...humanBySeat.values()].map(actor => actor.id).concat([...aiIds], owner.id, storyteller.id)) {
      const expected = !a && actorId !== owner.id && actorId !== storyteller.id ? [latest!.id] : [];
      const history = await services.gameStats.getHistory(actorId as AccountId);
      expect(history.recent.map(entry => entry.gameId)).toEqual(expected);
      expect((await services.gameStats.getStats(actorId as AccountId)).total.games).toBe(expected.length);
    }
    expect(await services.gameArchive.detail({ kind: 'admin' }, id)).toMatchObject({
      status: 'finished', revealed: true, winner: latest!.verdict!.winner, incomplete: false,
    });
    await send(owner, 'room.close');
    await expect(read(owner)).rejects.toMatchObject({ code: 'room-not-found' });
    expect(signals.every(signal => signal.aborted)).toBe(true);
    if (a || !humanHost) {
      const posts = playerPosts + storytellerPosts;
      expect(summaries).toMatchObject([{ roomId, gameId: latest!.id, reason: 'finished', requests: posts, receipts: posts,
        inputTokens: posts * 3, outputTokens: posts, unknownUsageRequests: 0, pendingRequests: 0 }]);
      const ledger = summaries[0]!.buckets;
      expect(ledger.filter(row => row.actorId === 'storyteller').reduce((sum, row) => sum + row.requests, 0)).toBe(storytellerPosts);
      expect(new Set(ledger.filter(row => row.actorId !== 'storyteller').map(row => row.actorId))).toEqual(aiIds);
    } else expect(summaries).toHaveLength(0);
  } finally { await runtime.dispose(); }
}

it.each(cases)('naturally settles N=$n A=$a under $hosting hosting through ordinary room requests', runTrajectory, 45_000);

it('uses independent storyteller and player payers across host transfers before and after start', async () => {
  await runTrajectory({ n: 10, a: 4, hosting: 'ai', transferBilling: true });
}, 45_000);

it('opens the Spy grimoire on the authorized seat and changes its speech strategy after a native Imp succession', async () => {
  const table = await createQualityTable({
    roles: ['soldier', 'slayer', 'monk', 'spy', 'imp'],
    humanSeats: [1, 2, 3],
    answer(input) {
      if (input.self.seat === 5 && input.task.kind === 'choosePlayers') {
        return { update: {}, answer: { kind: 'choosePlayers', seats: [5] } };
      }
      return scriptPlayerTurn(input);
    },
  });
  try {
    await table.until(view => view.lifecycle === 'ready' && !view.busy, 'setup');
    const human = table.humans.get(1)!;
    for (const day of [1, 2]) {
      await table.command('enterNight');
      const night = await table.until(view => view.phase === 'night' && !view.busy, 'night ' + day);
      if (day === 2) {
        expect(night.players.find(player => player.seat === 4)).toMatchObject({ role: 'imp' });
      }
      await table.command('enterDay');
      await table.until(view => view.dayStage === 'chat' && !view.busy, 'day ' + day);
      await table.pump();
      await table.send(human, 'chat.send', { channel: 'direct', peerAccountId: table.seatIds.get(4), body: '只给四号' });
      await table.pump(10);
      if (day === 1) {
        await table.command('nominations');
        await table.pump();
        await table.command('endNominations');
        await table.pump();
        await table.command('execute');
        await table.until(view => view.dayStage === 'complete' && !view.busy, 'first day without an execution target');
      }
    }
    const fromSpy = table.calls.filter(call => call.input.self.seat === 4 && call.input.task.kind === 'speech'
      && call.input.task.channel === 'direct' && call.input.task.trigger === 'reply');
    expect(fromSpy.map(call => call.input.self.role)).toEqual(['spy', 'imp']);
    expect(fromSpy[0]!.binding.playerId).toBe(fromSpy[1]!.binding.playerId);
    expect(fromSpy[0]!.messages[0]!.content).toBe(fromSpy[1]!.messages[0]!.content);
    expect(fromSpy.map(call => JSON.parse(call.messages[1]!.content).roleStrategies.own.roleId)).toEqual(['spy', 'imp']);
    const seenGrimoire = (call: typeof fromSpy[number]) => call.input.information
      .some(group => group.entries.some(entry => (entry as { text: string }).text.startsWith('{"type":"grimoire.displayed",')));
    expect(fromSpy.every(seenGrimoire)).toBe(true);
    const otherSeat = table.calls.filter(call => call.input.self.seat === 5);
    expect(otherSeat.length).toBeGreaterThan(0);
    expect(otherSeat.some(seenGrimoire)).toBe(false);
    expect(otherSeat.every(call => [...(call.input.publicChat ?? []), ...call.input.privateChat]
      .every(group => group.entries.every(entry => entry.text !== '只给四号')))).toBe(true);
    expect(table.failures).toEqual([]);
  } finally { await table.close(); }
}, 30_000);

const otherSizes = [6, 8, 9, 11, 12, 13, 14].flatMap(n => ['human', 'ai'].map(hosting => ({ n, hosting })));

it.each(otherSizes)('admits every mix at N=$n under $hosting hosting at exact capacity', async ({ n, hosting }) => {
  const services = await createServices();
  const runtime = createApplication(services, 'session', { manualClock: true, registry, random,
    createRoomPlayer: () => { throw new Error('Preparation must not bind a player'); } });
  try {
    const { read, send, controller } = await createTable(runtime, n, hosting);
    const actors = Array.from({ length: n }, (_, i) => person('p' + (i + 1)));
    for (const [i, actor] of actors.entries()) {
      await send(actor, 'room.join', { roomKey: 'Matrix' });
      await send(actor, 'room.sit', { seat: i + 1 });
    }
    await send(controller, 'room.setScript', { script });
    const seats = actors.map((_, i) => i + 1);
    const order = [...seats.filter(s => s % 2 === 1), ...seats.filter(s => s % 2 === 0)];
    const bots = new Set<number>();
    for (let a = 0; a <= n; a++) {
      const { room } = await read(owner);
      expect(room.members.length).toBe(room.memberLimit);
      expect(room.members.filter(m => m.seat !== null && !m.ai)).toHaveLength(n - a);
      expect(new Set(room.members.filter(m => m.ai).map(m => m.seat))).toEqual(bots);
      expect(room.members.find(m => m.accountId === owner.id)?.seat).toBeNull();
      if (a === n) break;
      const seat = order[a]!;
      await send(actors[seat - 1]!, 'room.leave');
      await send(controller, 'room.addAiAtSeat', { seat });
      bots.add(seat);
    }
    await send(owner, 'room.close');
  } finally { await runtime.dispose(); }
});

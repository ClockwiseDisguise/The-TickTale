import { randomUUID } from 'node:crypto';
import type { Application, OperationFailure } from '@ticktale/communication';
import type { LlmPlayer, PlayerSpeechTiming } from '@ticktale/llm';
import { troubleBrewingCatalogue } from '@ticktale/characters';
import { PROTOCOL_VERSION, clientRequestSchema, soloGameOperationSchema,
  type AccountProfileDto, type ApiErrorCode, type ChatMessagePayloadDto, type ClientRequest,
  type SoloGameOperation, type SoloGameResponse, type SoloGameState, type SnapshotDto } from '@ticktale/protocol';
import { createRoomAiPlayers } from './room-ai-players.js';
import { createSoloGameUsage, type SoloGameUsage, type SoloGameUsageSummary } from './solo-game-usage.js';

export interface SoloGameRuntime { application: Application; tick(): void; dispose(): void }
export interface SoloGameOptions {
  readonly createRuntime: (now: () => number, usage?: SoloGameUsage) => SoloGameRuntime;
  readonly createPlayer: (owner: AccountProfileDto, now: () => number, usage?: SoloGameUsage) => LlmPlayer;
  readonly onUsage?: (summary: SoloGameUsageSummary) => void;
  readonly now?: () => number;
  readonly manualClock?: boolean;
  readonly random?: () => number;
  readonly timing?: PlayerSpeechTiming;
  readonly onFailure?: (message: string) => void;
}
export class SoloGameError extends Error {
  constructor(readonly status: number, readonly code: ApiErrorCode) { super(code); }
}
interface Game {
  id: string;
  roomId: string;
  roomKey: string;
  owner: AccountProfileDto;
  runtime: SoloGameRuntime;
  profiles: Map<string, AccountProfileDto>;
  chat: ChatMessagePayloadDto[];
  unsubscribe: (() => void)[];
  ai?: ReturnType<typeof createRoomAiPlayers>;
  failure?: OperationFailure;
  closed: boolean;
  usage: SoloGameUsage;
  started: boolean;
}
interface Slot { tail: Promise<void>; game?: Game }
const allowed = new Set<ClientRequest['type']>([
  'session.get', 'session.journal', 'room.get', 'room.getSetup', 'room.setScript', 'room.setTime', 'room.setSeatCount',
  'room.setDeliveryDelay', 'game.start', 'game.command', 'decision.answer', 'decision.abandon', 'vote.set',
  'grimoire.open', 'grimoire.close', 'grimoire.finish', 'storyteller.retry', 'chat.send', 'chat.history',
]);

/** Owns a playable fixed-human game, independently of the multi-actor simulation service. */
export function createSoloGameService(options: SoloGameOptions) {
  const now = options.now ?? Date.now;
  const owners = new Map<string, Slot>();
  const games = new Set<Game>();
  let disposed = false;
  let pumping = false;
  function assertOpen() { if (disposed) throw new SoloGameError(503, 'invalid-game'); }
  function queue<T>(owner: AccountProfileDto, action: (slot: Slot) => Promise<T>): Promise<T> {
    if (!owner?.id) return Promise.reject(new SoloGameError(401, 'unauthenticated'));
    if (disposed) return Promise.reject(new SoloGameError(503, 'invalid-game'));
    const slot = owners.get(owner.id) ?? { tail: Promise.resolve() };
    owners.set(owner.id, slot);
    const task = slot.tail.then(() => { assertOpen(); return action(slot); });
    slot.tail = task.then(() => undefined, () => undefined);
    return task;
  }
  function close(game: Game, reason: 'restart' | 'shutdown' = 'shutdown') {
    if (game.closed) return;
    game.closed = true;
    games.delete(game);
    const errors: unknown[] = [];
    for (const cleanup of [() => game.ai?.dispose(), ...game.unsubscribe, () => game.runtime.dispose()]) {
      try { cleanup(); } catch (error) { errors.push(error); }
    }
    game.chat.length = 0;
    if (game.started) game.usage.finish(reason);
    if (errors.length) throw new AggregateError(errors, 'solo game cleanup failed');
  }
  async function send(game: Game, actor: AccountProfileDto, type: ClientRequest['type'], payload: unknown) {
    assertOpen();
    if (game.closed) throw new SoloGameError(404, 'room-not-found');
    const request = clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type, payload });
    const result = await game.runtime.application.request(actor, request);
    assertOpen();
    if (game.closed) throw new SoloGameError(404, 'room-not-found');
    return result;
  }
  async function read(game: Game): Promise<SnapshotDto> {
    assertOpen();
    if (game.closed) throw new SoloGameError(404, 'room-not-found');
    if (game.failure) {
      const failure = game.failure;
      game.failure = undefined;
      throw new SoloGameError(failure.error.code === 'internal-error' ? 500 : 400, failure.error.code);
    }
    const view = await game.runtime.application.snapshot(game.owner, game.roomId);
    assertOpen();
    if (game.closed) throw new SoloGameError(404, 'room-not-found');
    if (view.game?.lifecycle === 'ended') { game.ai?.dispose(); game.usage.finish('finished'); }
    return view;
  }
  async function state(game: Game, afterChat = 0): Promise<SoloGameState> {
    const snapshot = await read(game);
    if (!Number.isSafeInteger(afterChat) || afterChat < 0 || afterChat > game.chat.length) throw new SoloGameError(400, 'invalid-request');
    const chatEvents = game.chat.slice(afterChat, afterChat + 100);
    return { id: game.id, playerId: game.owner.id, snapshot, clockNow: now(), chatCursor: afterChat + chatEvents.length, chatEvents };
  }
  async function fill(game: Game) {
    const view = await read(game);
    if (view.room.status !== 'lobby') throw new SoloGameError(400, 'game-already-started');
    for (let seat = 2; seat <= view.room.seatCount; seat++) {
      if (view.room.members.some(member => member.seat === seat)) continue;
      const id = randomUUID();
      const bot: AccountProfileDto = { id, username: `ai_${id.replaceAll('-', '').slice(0, 24)}`, displayName: `AI 玩家 ${seat}`,
        email: `${id}@solo.invalid`, avatar: null, createdAt: now(), recordsVisibility: 'private', role: 'user' };
      await send(game, bot, 'room.join', { roomId: game.roomId, roomKey: game.roomKey });
      await send(game, bot, 'room.sit', { roomId: game.roomId, seat });
      game.profiles.set(id, bot);
    }
  }
  async function resize(game: Game, count: number) {
    const view = await read(game);
    const script = view.setup.script;
    if (view.room.status !== 'lobby') throw new SoloGameError(400, 'game-already-started');
    if (count < (script?.minPlayers ?? 5) || count > (script?.maxPlayers ?? 15)) throw new SoloGameError(400, 'invalid-player-count');
    try {
      for (const member of view.room.members.filter(member => member.seat !== null && member.seat > count)) {
        const bot = game.profiles.get(member.accountId)!;
        await send(game, bot, 'room.stand', { roomId: game.roomId });
        await send(game, bot, 'room.leave', { roomId: game.roomId });
        game.profiles.delete(bot.id);
      }
      await send(game, game.owner, 'room.setSeatCount', { roomId: game.roomId, seatCount: count });
    } finally { if (!game.closed && !disposed) await fill(game); }
  }
  async function initialize(owner: AccountProfileDto): Promise<Game> {
    const id = randomUUID();
    const usage = createSoloGameUsage(id, options.onUsage);
    const game: Game = { id, roomId: '', roomKey: randomUUID().slice(0, 16), owner, usage, started: false,
      profiles: new Map([[owner.id, owner]]), runtime: options.createRuntime(now, usage), chat: [], unsubscribe: [], closed: false };
    games.add(game);
    try {
      game.unsubscribe.push(game.runtime.application.subscribeChatEvents(event => {
        if (!game.closed && event.roomId === game.roomId && event.recipients.includes(owner.id))
          game.chat.push({ gameId: event.gameId, channel: event.channel, entry: event.entry });
      }), game.runtime.application.subscribeFailures(failure => {
        if (!game.closed && failure.roomId === game.roomId && failure.actorId === owner.id) game.failure = failure;
      }));
      const room = await send(game, owner, 'room.create', { title: '单人对局', roomKey: game.roomKey, seatCount: 5, memberLimit: 64 }) as SnapshotDto['room'];
      game.roomId = room.id;
      await send(game, owner, 'room.chooseStoryteller', { roomId: room.id, kind: 'ai' });
      await send(game, owner, 'room.sit', { roomId: room.id, seat: 1 });
      const view = await read(game);
      await send(game, owner, 'room.setScript', { roomId: room.id, script: { id: 'trouble-brewing', name: '暗流涌动', minPlayers: 5, maxPlayers: 15,
        roles: view.roles.filter(role => role.enabled && troubleBrewingCatalogue.some(entry => entry.id === role.id)).map(role => role.id) } });
      await fill(game);
      return game;
    } catch (error) {
      try { close(game); } catch (cleanup) { throw new AggregateError([error, cleanup], 'solo game initialization failed'); }
      throw error;
    }
  }
  async function tick() {
    if (disposed || pumping) return;
    pumping = true;
    try {
      await Promise.all([...owners.values()].flatMap(slot => slot.game ? [slot.game] : []).map(async game => {
        if (game.closed) return;
        try {
          game.runtime.tick(); await game.ai?.tick();
          if (game.started && !game.closed) {
            const view = await game.runtime.application.snapshot(game.owner, game.roomId);
            if (view.game?.lifecycle === 'ended') { game.ai?.dispose(); game.usage.finish('finished'); }
          }
        }
        catch { if (!game.closed && !disposed) options.onFailure?.('单人对局推进暂时失败，将在下次时钟重试'); }
      }));
    } finally { pumping = false; }
  }
  const timer = options.manualClock ? undefined : setInterval(() => { void tick(); }, 250);
  timer?.unref();
  return {
    mine(owner: AccountProfileDto): Promise<SoloGameResponse> {
      return queue(owner, async slot => ({ state: slot.game ? await state(slot.game) : null }));
    },
    create(owner: AccountProfileDto): Promise<SoloGameResponse> {
      return queue(owner, async slot => {
        slot.game ??= await initialize(owner);
        return { state: await state(slot.game) };
      });
    },
    operate(owner: AccountProfileDto, id: string, input: SoloGameOperation): Promise<SoloGameResponse> {
      return queue(owner, async slot => {
        const game = slot.game;
        if (!game || game.id !== id) {
          const foreign = [...owners.entries()].some(([key, slot]) => key !== owner.id && slot.game?.id === id);
          throw new SoloGameError(foreign ? 403 : 404, foreign ? 'forbidden' : 'room-not-found');
        }
        const parsed = soloGameOperationSchema.safeParse(input);
        if (!parsed.success) throw new SoloGameError(400, 'invalid-request');
        const operation = parsed.data;
        if (operation.type === 'restart') {
          const replacement = await initialize(owner);
          slot.game = replacement;
          close(game, 'restart');
          return { state: await state(replacement) };
        }
        if (operation.type === 'typing') {
          game.ai?.noteHumanTyping();
          return { state: null, result: { accepted: true } };
        }
        if (operation.type === 'snapshot') return { state: await state(game, operation.afterChat) };
        if (operation.afterChat !== undefined && operation.afterChat > game.chat.length) throw new SoloGameError(400, 'invalid-request');
        const request = operation.request;
        if (!allowed.has(request.type) || !('roomId' in request.payload) || request.payload.roomId !== game.roomId
          || (request.type === 'game.command' && !['nominate', 'publicClaim'].includes(request.payload.command.type)))
          throw new SoloGameError(403, 'forbidden');
        if (request.type === 'room.setSeatCount') {
          await resize(game, request.payload.seatCount);
          return { state: await state(game, operation.afterChat), result: { accepted: true } };
        }
        const result = await game.runtime.application.request(game.owner, request);
        if (request.type === 'game.start') game.started = true;
        assertOpen();
        if (request.type === 'game.start' && !game.ai) game.ai = createRoomAiPlayers({
          application: game.runtime.application, roomId: game.roomId, players: [...game.profiles.values()].filter(profile => profile.id !== owner.id),
          player: options.createPlayer(owner, now, game.usage), now, random: options.random, timing: options.timing, onFailure: options.onFailure,
          onSpeech: event => game.usage.noteSpeech(event),
        });
        return { state: await state(game, operation.afterChat), result };
      });
    },
    tick,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(timer);
      const errors: unknown[] = [];
      for (const game of games) { try { close(game); } catch (error) { errors.push(error); } }
      owners.clear(); games.clear();
      if (errors.length) throw new AggregateError(errors, 'solo game service cleanup failed');
    },
  };
}

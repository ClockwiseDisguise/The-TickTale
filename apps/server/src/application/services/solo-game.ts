import { randomUUID } from 'node:crypto';
import type { Application, OperationFailure } from '@ticktale/communication';
import { troubleBrewingCatalogue } from '@ticktale/characters';
import { PROTOCOL_VERSION, clientRequestSchema, soloGameOperationSchema,
  type AccountProfileDto, type ApiErrorCode, type ChatMessagePayloadDto, type ClientRequest,
  type SoloGameOperation, type SoloGameResponse, type SoloGameState, type SnapshotDto } from '@ticktale/protocol';
import type { RoomGameUsageSummary } from './room-game-usage.js';
import { legacyUsageSummary, type SoloGameUsageSummary } from './solo-game-usage.js';

export interface SoloGameRuntime { application: Application; tick(): void | Promise<void>; dispose(reason?: 'restart' | 'shutdown'): void }
export interface SoloGameOptions {
  readonly createRuntime: (now: () => number, onRoomUsage: (summary: RoomGameUsageSummary) => void) => SoloGameRuntime;
  readonly onUsage?: (summary: SoloGameUsageSummary) => void;
  readonly now?: () => number;
  readonly manualClock?: boolean;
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
  chat: ChatMessagePayloadDto[];
  unsubscribe: (() => void)[];
  failure?: OperationFailure;
  closed: boolean;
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
    for (const cleanup of [...game.unsubscribe, () => game.runtime.dispose(reason)]) {
      try { cleanup(); } catch (error) { errors.push(error); }
    }
    game.chat.length = 0;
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
    return view;
  }
  async function state(game: Game, afterChat = 0): Promise<SoloGameState> {
    const snapshot = await read(game);
    if (!Number.isSafeInteger(afterChat) || afterChat < 0 || afterChat > game.chat.length) throw new SoloGameError(400, 'invalid-request');
    const chatEvents = game.chat.slice(afterChat, afterChat + 100);
    return { id: game.id, playerId: game.owner.id, snapshot, clockNow: now(), chatCursor: afterChat + chatEvents.length, chatEvents };
  }
  async function fill(game: Game) {
    await send(game, game.owner, 'room.fillAiSeats', { roomId: game.roomId });
  }
  async function resize(game: Game, count: number) {
    await send(game, game.owner, 'room.setSeatCount', { roomId: game.roomId, seatCount: count });
    await fill(game);
  }
  async function initialize(owner: AccountProfileDto): Promise<Game> {
    const id = randomUUID();
    const game: Game = { id, roomId: '', roomKey: randomUUID().slice(0, 16), owner,
      runtime: options.createRuntime(now, summary => options.onUsage?.(legacyUsageSummary(id, summary))),
      chat: [], unsubscribe: [], closed: false };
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
          await game.runtime.tick();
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
          await send(game, game.owner, 'chat.typing', { roomId: game.roomId });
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
        assertOpen();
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

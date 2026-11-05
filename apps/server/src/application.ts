import { randomInt, randomUUID } from 'node:crypto';
import { createAccountService, createPasswordHasher, createSessionService, createSessionTokens } from '@ticktale/accounts';
import { createOfficialRegistry } from '@ticktale/characters';
import type { LiveApplication } from '@ticktale/communication';
import type { AccountId, GameId, RandomSource, RoomId, Storyteller } from '@ticktale/core';
import { createInMemoryAccountRepository, createInMemorySessionStore } from '@ticktale/persistence';
import {
  liveAccountProfileSchema as accountProfileSchema, liveSnapshotSchema, liveRoomViewSchema as roomViewSchema, type LiveAccountProfileDto as AccountProfileDto, type LiveClientRequest as ClientRequest, type LiveSnapshotDto,
} from '@ticktale/protocol';
import { createLiveGameSession, createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomCommandQueue, createRoomManager, type LiveGameSession, type Room, type RoomView } from '@ticktale/room';
import { readSessionCookie } from './cookies.js';
import { mapGameSnapshot } from './view-mapper.js';
import { ENABLED_ROLES, LIVE_ROLES } from './roles.js';
import { createRandomSource } from './random.js';
import { seedDemoAccounts } from './demo-accounts.js';
import { createStorytellerBridge } from './application/services/storyteller-bridge.js';
import { liveProfile } from './live-profile.js';

export interface ApplicationOptions {
  readonly now?: () => number;
  readonly random?: RandomSource;
  /** A fresh provider per game; configuration stays on the server. Human mode is the default. */
  readonly storyteller?: (roomId: string) => Storyteller;
}

export function createLiveApplication(options: ApplicationOptions = {}) {
  const now = options.now ?? Date.now;
  const random = options.random ?? createRandomSource();
  const repository = createInMemoryRoomRepository();
  const queue = createRoomCommandQueue();
  const generatedCodes = new Set<string>();
  const createRoomCode = () => {
    let code: string;
    do { code = String(randomInt(100000, 1_000_000)); } while (generatedCodes.has(code));
    generatedCodes.add(code); return code as RoomId;
  };
  const registry = createOfficialRegistry();
  const passwords = createPasswordHasher();
  // This explicit demo entry retains keyless browser entry; formal RoomManager
  // callers still supply and verify their own room keys.
  const demoRoomKey = 'TicktaleDemoRoom';
  const manager = createRoomManager({ repository, queue, roomId: createRoomCode, now,
    keys: passwords, joinThrottle: createInMemoryJoinThrottle(), registry, random, gameId: () => randomUUID() as GameId });
  const accountsRepository = createInMemoryAccountRepository();
  const sessions = createSessionService({ accounts: accountsRepository, store: createInMemorySessionStore(), tokens: createSessionTokens(), now });
  const ready = seedDemoAccounts(accountsRepository, passwords, now);
  const accounts = createAccountService({ repository: accountsRepository, passwords, sessions, now, accountId: () => randomUUID() as AccountId });
  const games = new Map<string, LiveGameSession>();
  const listeners = new Set<(roomId: string) => void>();
  const actorId = (actor: AccountProfileDto) => actor.id as AccountId;
  const roomId = (id: string) => id as RoomId;
  const roomActor = (actor: AccountProfileDto) => ({ accountId: actorId(actor), displayName: actor.displayName });
  let disposed = false;
  const notify = (id: string) => { if (!disposed) for (const listener of listeners) listener(id); };
  const projectedRoom = (room: RoomView): ReturnType<typeof roomViewSchema.parse> => {
    const game = games.get(room.id);
    if (!game) return roomViewSchema.parse(room);
    const lifecycle = game.lifecycle;
    return roomViewSchema.parse({ ...room, status: lifecycle === 'starting' ? 'starting' : lifecycle === 'running' ? 'in-game' : 'finished' });
  };
  const syncStatus = (id: RoomId): void => {
    const game = games.get(id);
    if (!game) return;
    void repository.find(id).then(room => {
      if (!room) return;
      if (game.busy) return;
      void queue.run(id, async () => {
        const current = await repository.find(id);
        if (!current || current.status === 'closed') return;
        if (game.busy) return;
        const status = game.lifecycle === 'starting' || game.lifecycle === 'running' ? 'playing' : 'finished';
        if (current.status === status) return;
        if (await repository.save({ ...current, status, version: current.version + 1, updatedAt: Math.max(now(), current.updatedAt) }, current.version)) notify(id);
      }).catch(() => {});
    }).catch(() => {});
  };
  const application: LiveApplication = {
    async resolveSession(cookieHeader) {
      const token = readSessionCookie(cookieHeader);
      if (!token) return undefined;
      const profile = await sessions.resolve(token);
      return profile ? accountProfileSchema.parse(liveProfile(profile)) : undefined;
    },
    async snapshot(actor, id): Promise<LiveSnapshotDto> {
      const room = await manager.get(roomId(id), actorId(actor));
      const game = games.get(id);
      return liveSnapshotSchema.parse({ room: projectedRoom(room), roles: LIVE_ROLES, game: game ? mapGameSnapshot(game.snapshot(actorId(actor))) : null, serverTime: now() });
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async request(actor, request: ClientRequest) {
      const id = 'roomId' in request.payload ? roomId(request.payload.roomId) : undefined;
      const aid = actorId(actor);
      if (id && games.has(id) && request.type === 'game.start') throw { code: 'room-closed' };
      // A finished game keeps the room in `finished`; the host may still dissolve it.
      if (id && games.has(id) && request.type === 'room.close') {
        const game = games.get(id)!;
        if (game.lifecycle === 'starting' || game.lifecycle === 'running') throw { code: 'room-closed' };
        const closed = await manager.close(id, aid);
        games.delete(id);
        game.dispose();
        notify(id);
        return roomViewSchema.parse(closed);
      }
      if (id && games.has(id) && request.type.startsWith('room.') && request.type !== 'room.get' && request.type !== 'room.list') {
        if (request.type === 'room.join') return projectedRoom(await manager.get(id, aid));
        throw { code: 'room-closed' };
      }
      const session = (): LiveGameSession => {
        if (!id || !games.has(id)) throw { code: 'game-not-started' };
        return games.get(id)!;
      };
      let result: RoomView;
      switch (request.type) {
        case 'session.get': return application.snapshot(actor, request.payload.roomId);
        case 'room.list': return manager.list(aid, request.payload);
        case 'room.get': return projectedRoom(await manager.get(id!, aid));
        case 'room.create': result = await manager.create(roomActor(actor), { seatCount: 5, memberLimit: 12, ...request.payload, roomKey: demoRoomKey }); break;
        case 'room.join': result = await manager.join(id!, roomActor(actor), demoRoomKey); break;
        case 'room.leave': result = await manager.leave(id!, aid); break;
        case 'room.sit': result = await manager.sit(id!, aid, request.payload.seat); break;
        case 'room.stand': result = await manager.stand(id!, aid); break;
        case 'room.assignSeat': result = await manager.assignSeat(id!, aid, request.payload.targetId as AccountId, request.payload.seat); break;
        case 'room.removeFromSeat': result = await manager.removeFromSeat(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.transferHost': result = await manager.transferHost(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.transferStoryteller': result = await manager.transferStoryteller(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.kick': result = await manager.kick(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.ban': result = await manager.ban(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.unban': result = await manager.unban(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.setVisibility': result = await manager.setVisibility(id!, aid, request.payload.visibility); break;
        case 'room.close': result = await manager.close(id!, aid); break;
        case 'game.start': {
          return queue.run(id!, async () => {
            const room = await repository.find(id!);
            if (!room) throw { code: 'room-not-found' };
            if (room.storytellerId !== aid) throw { code: 'forbidden' };
            if (room.status !== 'lobby' || games.has(id!)) throw { code: 'room-closed' };
            const occupied = room.members.flatMap(member => member.seat === null ? [] : [member.seat]).sort((a, b) => a - b);
            if (occupied.length !== 5) throw { code: 'invalid-game' };
            const roles = random.shuffle(ENABLED_ROLES);
            const seats = request.payload.seats ?? occupied.map((seat, index) => ({ seat, role: roles[index]! }));
            if (seats.length !== 5 || new Set(seats.map(seat => seat.seat)).size !== 5 || new Set(seats.map(seat => seat.role)).size !== 5
              || seats.some(seat => !occupied.includes(seat.seat) || !(ENABLED_ROLES as readonly string[]).includes(seat.role))) throw { code: 'invalid-game' };
            const starting: Room = { ...room, status: 'playing', version: room.version + 1, updatedAt: Math.max(now(), room.updatedAt) };
            const provider = options.storyteller?.(id!);
            const game = createLiveGameSession({ room: starting, registry, random, queue, gameId: randomUUID() as GameId, now,
              ...(provider ? { decideStoryteller: createStorytellerBridge(provider) } : {}),
              onChange: () => { notify(id!); syncStatus(id!); } });
            game.start(aid, seats);
            if (!await repository.save(starting, room.version)) { game.dispose(); throw { code: 'version-conflict' }; }
            games.set(id!, game);
            notify(id!);
            return { accepted: true };
          });
        }
        case 'game.command': session().command(aid, request.payload.command); return { accepted: true };
        case 'decision.answer': session().answer(aid, request.payload.decisionId, request.payload.answer); return { accepted: true };
        case 'storyteller.control': session().setStorytellerMode(aid, request.payload.mode); return { accepted: true };
        case 'vote.set': session().setVote(aid, request.payload.voteId, request.payload.raised, request.payload.useDeadVote); return { accepted: true };
        case 'vote.advance': session().advanceVote(aid, request.payload.voteId); return { accepted: true };
      }
      notify(result.id);
      return projectedRoom(result);
    },
  };
  const timer = setInterval(() => { for (const game of games.values()) game.tick(); }, 250);
  timer.unref();
  return {
    application, accounts, sessions, ready,
    dispose() { disposed = true; clearInterval(timer); for (const game of games.values()) game.dispose(); games.clear(); listeners.clear(); },
  };
}

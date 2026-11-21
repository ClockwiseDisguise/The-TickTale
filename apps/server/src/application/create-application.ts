import { randomInt, randomUUID } from 'node:crypto';
import { createPasswordHasher } from '@ticktale/accounts';
import { createOfficialRegistry } from '@ticktale/characters';
import { publicError, type AccountEvent, type Application, type ChatEvent, type OperationFailure } from '@ticktale/communication';
import type { AccountId, CharacterRegistry, DecisionGateway, DecisionId, GameId, RandomSource, RoleId, RoomId, Storyteller } from '@ticktale/core';
import { accountProfileSchema, activeRoomResponseSchema, CHAT_PAGE_SIZE, JOURNAL_PAGE_SIZE, snapshotSchema, roomViewSchema, setupSchema, configurationSchema, type ClientRequest, type SnapshotDto } from '@ticktale/protocol';
import { createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager, type ChatChannelInput, type FinishedGamePlayer, type RoomGameCommand, type RoomView } from '@ticktale/room';
import { readCookie } from '../http/cookies.js';
import { mapChatEntry, mapChatPage, mapGameSnapshot, mapJournalPage } from './view-mapper.js';
import { roleCatalogue } from './roles.js';
import { createRandomSource } from './random.js';
import { createStorytellerBridge } from './services/storyteller-bridge.js';
import { createRoomLlmStoryteller } from './services/room-llm-storyteller.js';
import type { ModelRequestObserver, AbortSignalLike, LlmPlayer } from '@ticktale/llm';
import { createFriendInvitationService } from './services/friend-invitations.js';
import { createRoomAiSeats, type RoomAiSeats } from './services/room-ai-seats.js';
import type { AccountServices } from '../composition/services.js';
import { consoleLogger, type Logger } from '../logger.js';

/** 只有 1 名真人座位的对局等同单人局，不进入战绩；AI 座位不计为真人。 */
export function isRecordedGame(players: readonly FinishedGamePlayer[]): boolean {
  return players.filter(player => !player.ai).length >= 2;
}

export interface ApplicationOptions {
  readonly now?: () => number;
  readonly random?: RandomSource;
  readonly storyteller?: (roomId: string) => Storyteller;
  readonly registry?: CharacterRegistry;
  readonly createGateway?: () => DecisionGateway;
  readonly logger?: Logger;
  /** Isolated simulation hosts own their clock and do not record ranked results. */
  readonly manualClock?: boolean;
  readonly manualProgression?: boolean;
  readonly recordGame?: boolean;
  readonly onModelRequest?: ModelRequestObserver;
  readonly storytellerSignal?: AbortSignalLike;
  /** 共享房间 AI 座位：不传时房间不支持补位，也不会启动 AI 控制器。 */
  readonly aiSeats?: {
    readonly createPlayer: (ownerId: AccountId) => LlmPlayer;
    readonly onFailure?: (message: string) => void;
  };
}
export function createApplication(services: AccountServices, cookieName: string, options: ApplicationOptions = {}) {
  const now = options.now ?? Date.now;
  const registry = options.registry ?? createOfficialRegistry();
  const logger = options.logger ?? consoleLogger;
  const listeners = new Set<(roomId: string) => void>();
  const failures = new Set<(failure: OperationFailure) => void>();
  const accountEvents = new Set<(event: AccountEvent) => void>();
  const chatEvents = new Set<(event: ChatEvent) => void>();
  let disposed = false;
  const notify = (id: string) => { if (!disposed) for (const listener of listeners) { try { listener(id); } catch {} } };
  const publishAccountEvent = (event: AccountEvent): void => {
    if (disposed) return;
    for (const listener of accountEvents) { try { listener(event); } catch {} }
  };
  const publishChat = (event: ChatEvent): void => {
    if (disposed) return;
    for (const listener of chatEvents) { try { listener(event); } catch {} }
  };
  const catalogue = new Map(roleCatalogue(registry).map(role => [role.id, { name: role.name, team: role.team }]));
  const roomRandom = options.random ?? createRandomSource();
  // 开局只在 createApplication 返回后由请求触发，延迟绑定即可让房间钩子看到已赋值的服务。
  let seatsService: RoomAiSeats | undefined;
  const manager = createRoomManager({ repository: createInMemoryRoomRepository(),
    manualProgression: options.manualProgression,
    roomId: () => String(randomInt(100000, 1_000_000)) as RoomId, now,
    keys: createPasswordHasher(), joinThrottle: createInMemoryJoinThrottle(), registry, roleMetadata: id => catalogue.get(id),
    random: roomRandom, gameId: () => randomUUID() as GameId,
    onChange: notify, createGateway: options.createGateway,
    aiMemberId: options.aiSeats ? () => `ai_${randomUUID().replaceAll('-', '').slice(0, 12)}` as AccountId : undefined,
    onGameStarted: room => seatsService?.start(room),
    onRoomEnded: roomId => seatsService?.stop(roomId),
    onRoomDisposed: roomId => seatsService?.stop(roomId),
    deliveryRandom: () => randomInt(0x100000000) / 0x100000000,
    onChat: event => publishChat({
      roomId: event.roomId,
      gameId: event.gameId,
      channel: event.channel,
      recipients: event.recipients,
      entry: mapChatEntry(event.entry),
    }),
    aiAvailable: async ownerId => (await services.aiSettings.credentials(ownerId)).length > 0,
    decideStoryteller: (id, ownerId, getSnapshot) => {
      const provider = options.storyteller?.(id) ?? (ownerId ? createRoomLlmStoryteller({ services, ownerId, getSnapshot,
        onRequest: options.onModelRequest, signal: options.storytellerSignal }) : undefined);
      return provider ? createStorytellerBridge(provider) : undefined;
    },
    // 战绩是终局提交后的副作用：写入失败只留日志，不能让已结束的对局命令报错。
    onGameFinished: options.recordGame === false ? undefined : async result => {
      const humans = result.players.filter(player => !player.ai);
      if (humans.length < 2) {
        logger.info(`game stats skipped (game ${result.gameId}): fewer than 2 human players`);
        return;
      }
      try {
        await services.gameStats.recordGame({
          gameId: result.gameId,
          winner: result.winner,
          endedAt: result.endedAt,
          players: humans.map(({ accountId, seat, displayName, role, alignment, won, alive }) => (
            { accountId, seat, displayName, role, alignment, won, alive }
          )),
          journal: result.journal,
        });
      } catch (error) {
        logger.error(`game stats write failed (game ${result.gameId})`, error);
      }
    },
  });
  const invitations = createFriendInvitationService({
    accounts: services.accounts,
    friends: services.friends,
    rooms: manager,
    now,
    invitationId: () => randomUUID(),
  });
  const application: Application = {
    async resolveSession(cookieHeader) {
      const token = readCookie(cookieHeader, cookieName);
      if (!token) return undefined;
      const profile = await services.sessions.resolve(token);
      if (!profile && services.sessions.wasReplaced(token)) throw { code: 'session-replaced' };
      return profile ? accountProfileSchema.parse(profile) : undefined;
    },
    async snapshot(actor, id): Promise<SnapshotDto> {
      const rid = id as RoomId, aid = actor.id as AccountId;
      const room = await manager.get(rid, aid);
      const setup = setupSchema.parse(await manager.getSetup(rid, aid));
      const configuration = room.storyteller.kind === 'human' && room.storyteller.accountId === aid ? configurationSchema.parse(await manager.getConfiguration(rid, aid)) : undefined;
      let game = null;
      if (room.status === 'playing' || room.status === 'finished') {
        try { game = mapGameSnapshot(await manager.getGameSnapshot(rid, aid)); }
        catch (error) { if (publicError(error).code !== 'game-not-started') throw error; }
      }
      return snapshotSchema.parse({ room, roles: roleCatalogue(registry), game, setup, ...(configuration ? { configuration } : {}), serverTime: now() });
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    subscribeFailures(listener) { failures.add(listener); return () => { failures.delete(listener); }; },
    subscribeAccountEvents(listener) { accountEvents.add(listener); return () => { accountEvents.delete(listener); }; },
    subscribeChatEvents(listener) { chatEvents.add(listener); return () => { chatEvents.delete(listener); }; },
    async request(actor, request: ClientRequest) {
      const id = ('roomId' in request.payload ? request.payload.roomId : undefined) as RoomId;
      const aid = actor.id as AccountId;
      const roomActor = { accountId: aid, displayName: actor.displayName, ...(actor.avatar ? { avatar: actor.avatar } : {}) };
      let result: RoomView;
      switch (request.type) {
        case 'room.chooseStoryteller': return manager.chooseStoryteller(id, aid, request.payload.kind);
        case 'storyteller.retry': await manager.retryStoryteller(id, aid); return { accepted: true };
        case 'session.get': return application.snapshot(actor, request.payload.roomId);
        case 'session.journal': return mapJournalPage(await manager.getGameJournal(id, aid, request.payload.afterOffset, request.payload.epoch, JOURNAL_PAGE_SIZE));
        case 'room.list': return manager.list(aid, request.payload);
        case 'room.mine': return activeRoomResponseSchema.parse({ activeRoom: await manager.active(aid) });
        case 'room.get': return roomViewSchema.parse(await manager.get(id, aid));
        case 'room.getSetup': return setupSchema.parse(await manager.getSetup(id, aid));
        case 'room.getConfiguration': return configurationSchema.parse(await manager.getConfiguration(id, aid));
        case 'room.create': result = await manager.create(roomActor, request.payload); break;
        case 'room.join': result = await manager.join(id, roomActor, request.payload.roomKey); break;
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

        case 'room.setScript': result = await manager.setScript(id, aid, { ...request.payload.script, roles: request.payload.script.roles as RoleId[] }); break;
        case 'room.addSeat': result = await manager.addSeat(id, aid); break;
        case 'room.setSeatCount': result = await manager.setSeatCount(id, aid, request.payload.seatCount); break;
        case 'room.setDeliveryDelay': result = await manager.setDeliveryDelay(id, aid, { minSeconds: request.payload.minSeconds, maxSeconds: request.payload.maxSeconds }); break;
        case 'room.setTime': result = await manager.setTime(id, aid, request.payload.key, request.payload.value); break;
        case 'room.removeSeat': result = await manager.removeSeat(id, aid, request.payload.seat); break;
        case 'room.fillAiSeats': result = await manager.fillAiSeats(id!, aid); break;
        case 'room.clearAiSeats': result = await manager.clearAiSeats(id!, aid); break;
        case 'chat.typing': {
          // 只做成员校验并转发打字信号给 AI 控制器，不进房间命令队列、不写库、不广播。
          const room = await manager.get(id!, aid);
          if (room.status === 'playing') seatsService?.noteTyping(id!, aid);
          return { accepted: true };
        }
        case 'game.start':
        case 'game.command': {
          const receipt = request.type === 'game.start' ? manager.startGame(id, aid, request.payload.configuration) : manager.dispatch(id, aid, request.payload.command as RoomGameCommand);
          await receipt.accepted;
          void receipt.completed.catch(error => {
            if (disposed) return;
            const failure = { actorId: aid, roomId: id, requestId: request.requestId, error: publicError(error) };
            for (const listener of failures) { try { listener(failure); } catch {} }
          });
          return { accepted: true };
        }
        case 'decision.answer': await manager.answerDecision(id, aid, request.payload.decisionId as DecisionId, request.payload.answer); return { accepted: true };
        case 'decision.abandon': await manager.abandonDecision(id, aid, request.payload.decisionId as DecisionId); return { accepted: true };
        case 'storyteller.control': await manager.setStorytellerMode(id, aid, request.payload.mode); return { accepted: true };
        case 'grimoire.open': case 'grimoire.close': case 'grimoire.finish': case 'grimoire.wait':
          await manager.grimoireOperation(id, aid, request.type.slice(9) as 'open' | 'close' | 'finish' | 'wait', request.payload.grantId); return { accepted: true };
        case 'vote.set': await manager.setVote(id, aid, request.payload.voteId, request.payload.raised, request.payload.useDeadVote); return { accepted: true };
        case 'vote.advance': await manager.advanceVote(id, aid, request.payload.voteId); return { accepted: true };
        case 'chat.send': {
          const payload = request.payload;
          const channel: ChatChannelInput = payload.channel === 'public'
            ? { kind: 'public' }
            : { kind: 'direct', peerAccountId: payload.peerAccountId as AccountId };
          await manager.chatSend(id, aid, channel, payload.body);
          return { accepted: true };
        }
        case 'chat.history': {
          const payload = request.payload;
          const channel: ChatChannelInput = payload.channel === 'public'
            ? { kind: 'public' }
            : { kind: 'direct', peerAccountId: payload.peerAccountId as AccountId };
          return mapChatPage(
            await manager.getChatHistory(id, aid, channel, payload.afterOffset, CHAT_PAGE_SIZE),
            payload,
          );
        }
      }
      // RoomManager notifies after committed changes (including invitation joins).
      // Broadcasting here again duplicates every lobby update for every connection.
      return roomViewSchema.parse(result);
    },
  };
  if (options.aiSeats) {
    const seats = options.aiSeats;
    seatsService = createRoomAiSeats({
      application,
      createPlayer: seats.createPlayer,
      now,
      random: () => roomRandom.next(),
      onFailure: seats.onFailure,
    });
  }
  const runTick = () => { manager.tick(); seatsService?.tick(); };
  const timer = options.manualClock ? undefined : setInterval(runTick, 250);
  // 终局回收按分钟级 TTL 设计，不跟随 250ms 的对局 tick。
  const reclaimTimer = options.manualClock ? undefined : setInterval(() => { void manager.reclaimFinishedRooms(); }, 900_000);
  timer?.unref();
  reclaimTimer?.unref();
  return { application, invitations, publishAccountEvent, roomAdministration: manager.administration, tick: runTick, dispose() {
    if (disposed) return;
    disposed = true; clearInterval(timer); clearInterval(reclaimTimer); listeners.clear(); failures.clear(); accountEvents.clear(); chatEvents.clear(); seatsService?.dispose(); manager.dispose();
  } };
}

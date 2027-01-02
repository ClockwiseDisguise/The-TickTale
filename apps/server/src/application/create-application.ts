import { AsyncLocalStorage } from 'node:async_hooks';
import { AI_AVATAR_IDS } from '@ticktale/content/ai-avatars';
import { AI_PLAYER_NICKNAMES } from '@ticktale/content/ai-nicknames';
import { createRoomRecorders } from './records/room-recorders.js';
import { createRoomHistoryRecorder } from './records/room-history.js';
import { createInMemoryRoomHistory, type RoomHistoryRepository } from '@ticktale/persistence';
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { createPasswordHasher } from '@ticktale/accounts';
import { createOfficialRegistry } from '@ticktale/characters';
import { publicError, type AccountEvent, type Application, type AuthorizedSeatEvent, type AuthorizedSeatHistory, type ChatEvent, type OperationFailure } from '@ticktale/communication';
import type { AccountId, CharacterRegistry, DecisionGateway, DecisionId, GameId, RandomSource, RoleId, RoomId, Storyteller } from '@ticktale/core';
import { accountProfileSchema, activeRoomResponseSchema, CHAT_PAGE_SIZE, JOURNAL_PAGE_SIZE, snapshotSchema, roomViewSchema, setupSchema, configurationSchema, type ClientRequest, type GameDto, type SnapshotDto } from '@ticktale/protocol';
import { RoomError, createInMemoryJoinThrottle, createRoomManager, type ChatChannelInput, type PublishedChat, type RoomChatEvent, type RoomGameCommand, type RoomView } from '@ticktale/room';
import { createOwnerAiCredentials } from './ai-player/runtime/owner-ai-credentials.js';
import { createSeatActionBindings } from './ai-player/runtime/room-ai-actions.js';
import { createRoomAiRuntime, type RoomAiRuntimeOptions } from './ai-player/runtime/room-ai-runtime.js';
import { readCookie } from '../interfaces/http/cookies.js';
import { createRateLimiter } from '../interfaces/http/rate-limit.js';
import { mapChatEntry, mapChatPage, mapGameSnapshot, mapJournalPage } from './rooms/view-mapper.js';
import { roleCatalogue } from './rooms/roles.js';
import { createRandomSource } from '../infrastructure/random.js';
import { createStorytellerBridge } from './storyteller/storyteller-bridge.js';
import { createRoomLlmStoryteller } from './storyteller/room-llm-storyteller.js';
import { createInvitationRoomRepository } from './friends/invitation-room-repository.js';
import { createFriendInvitationService } from './friends/friend-invitations.js';
import type { AccountServices } from './accounts/services.js';
import type { RoomGuests } from './rooms/guest-sessions.js';
import type { GuestTracking } from './records/guest-usage.js';
import { isManualRequest, isMove } from './records/activity-labels.js';
import { consoleLogger, safeFailure, type Logger } from '../infrastructure/logger.js';
import { modelFetch } from '../infrastructure/model-fetch.js';

export interface ApplicationOptions {
  readonly roomHistory?: RoomHistoryRepository;
  readonly roomGuests?: RoomGuests;
  readonly guestTracking?: GuestTracking;
  readonly onGuestRoomAction?: (event: 'guestRooms' | 'guestJoins') => void;
  readonly onAccountRoomAction?: (username: string) => void;
  readonly onStoryDeal?: () => void;
  readonly now?: () => number;
  /** Host time for archive lifecycle and model receipts when gameplay uses a simulated clock. */
  readonly recordingNow?: () => number;
  readonly random?: RandomSource;
  readonly storyteller?: (roomId: string) => Storyteller;
  readonly registry?: CharacterRegistry;
  readonly createGateway?: () => DecisionGateway;
  readonly logger?: Logger;
  /** Isolated simulation hosts own their clock and do not record ranked results. */
  readonly manualClock?: boolean;
  readonly manualProgression?: boolean;
  readonly liveStorytelling?: {
    readonly physicalWakes?: boolean;
    memberName(id: string): string | undefined;
  };
  readonly savedSimulation?: { roomId: string; gameId: string; restoring(): boolean };
  readonly recordGame?: boolean;
  readonly simulationOwner?: { readonly id: string; readonly displayName: string };
  readonly releaseBuild?: NonNullable<import('./rooms/room-game-usage.js').RoomGameUsageSummary['build']>;
  readonly releaseGames?: { start(gameId: string): void; stop(gameId: string): void };
  readonly playerContent?: RoomAiRuntimeOptions['content'];
  readonly createRoomPlayer?: RoomAiRuntimeOptions['createPlayer'];
  readonly onDecisionTrace?: RoomAiRuntimeOptions['onDecisionTrace'];
  readonly onSpeechTrace?: RoomAiRuntimeOptions['onSpeechTrace'];
  readonly onRoomUsage?: RoomAiRuntimeOptions['onUsage'];
  readonly playerTiming?: RoomAiRuntimeOptions['timing'];
  readonly playerRandom?: () => number;
  readonly storytellerTimeouts?: Pick<import('./storyteller/room-llm-storyteller.js').RoomLlmStorytellerOptions, 'timeoutMs' | 'thinkingTimeoutMs' | 'totalBudgetMs'>;
  readonly storytellerFetch?: import('@ticktale/llm').ChatFetch;
}

function mapPublishedChat(publication: PublishedChat): AuthorizedSeatEvent {
  return { ...publication, entry: mapChatEntry(publication.entry) };
}

function mapSeatSnapshot(game: GameDto | null): AuthorizedSeatHistory['game'] {
  if (!game?.self) return null;
  const { seat, role, alignment, remaining, dayPolicy } = game.self;
  const { dayNumber, phase, dayStage, pendingNomination, pendingExecution, nominations, butlerVote, voting } = game;
  return { dayNumber, phase, dayStage, pendingNomination, pendingExecution, nominations, butlerVote, tallyConcealed: game.tallyConcealed,
    self: { seat, role, alignment, remaining, dayPolicy }, players: game.players.map(({ seat, alive, deadVoteAvailable }) => ({ seat, alive, deadVoteAvailable })),
    voting: voting ? { nominator: voting.nominator, nominee: voting.nominee, threshold: voting.threshold, visibility: voting.visibility,
      order: voting.order, cursor: voting.cursor,
      ballots: voting.ballots.map(({ seat, raised, counted, votes }) => ({ seat, raised, counted, votes })) } : null };
}

// 两种邀请使用相同格式，避开易混淆的字符与聊天软件可能截断的标点。
const inviteAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
function createInviteToken() {
  return Array.from({ length: 8 }, () => inviteAlphabet[randomInt(inviteAlphabet.length)]).join('');
}

// 线下说书的房间由服务器私有实例创建，随机入座令牌只在实例内使用。
// 用实例独有的密钥校验同一批虚拟玩家，不对每个座位重复计算用户口令哈希。
function createSimulationRoomKeys() {
  const secret = randomBytes(32);
  const digest = (token: string) => createHmac('sha256', secret).update(token).digest();
  return {
    async hash(token: string) { return digest(token).toString('hex'); },
    async verify(token: string, encoded?: string) {
      const stored = Buffer.from(encoded ?? '', 'hex');
      return stored.length === 32 && timingSafeEqual(digest(token), stored);
    },
  };
}

export function createApplication(services: AccountServices, cookieName: string, options: ApplicationOptions = {}) {
  const now = options.now ?? Date.now;
  const inviteJoins = createRateLimiter({ max: 20, windowMs: 60_000 });
  const registry = options.registry ?? createOfficialRegistry({ physicalWakes: options.liveStorytelling?.physicalWakes });
  const logger = options.logger ?? consoleLogger;
  const recordingNow = options.recordingNow ?? now;
  const records = createRoomRecorders(services, recordingNow, logger, options.simulationOwner && {
    ...options.simulationOwner, live: !!options.liveStorytelling,
    guest: !!options.guestTracking, restoring: options.savedSimulation?.restoring,
  }, options.guestTracking?.admitted);
  const { archive, traces } = records;
  const storytellerOrigin = new AsyncLocalStorage<{ requestId: string; trace: ReturnType<typeof traces.bind> }>();
  const listeners = new Set<(roomId: string) => void>();
  const failures = new Set<(failure: OperationFailure) => void>();
  const accountEvents = new Set<(event: AccountEvent) => void>();
  const chatEvents = new Set<(event: ChatEvent) => void>();
  const seatChatEvents = new Set<(event: RoomChatEvent) => void>();
  let disposed = false;
  let closing: Promise<void> | undefined;
  const retirements = new Map<string, Promise<void>>();
  function retire(roomId: string, gameId: GameId, reason: 'finished' | 'shutdown') {
    if (retirements.has(gameId)) return;
    const done = roomAi.stop(roomId, gameId, reason).then(async () => {
      await traces.flush(gameId);
      if (records.isGuest(gameId) && reason === 'shutdown') {
        await archive.flush(gameId);
        records.release(gameId);
      }
      seatActions.retire(gameId);
      options.releaseGames?.stop(gameId);
      retirements.delete(gameId);
    });
    retirements.set(gameId, done);
    void done.catch(error => logger.error('AI game retirement failed', safeFailure(error)));
  }
  const notify = (id: string) => { if (!disposed) for (const listener of listeners) { try { listener(id); } catch {} } };
  const publishAccountEvent = (event: AccountEvent): void => {
    if (disposed) return;
    for (const listener of accountEvents) { try { listener(event); } catch {} }
  };
  const publishChat = (event: ChatEvent): void => {
    if (disposed) return;
    for (const listener of chatEvents) { try { void Promise.resolve(listener(event)).catch(() => {}); } catch {} }
  };
  const catalogue = new Map(roleCatalogue(registry).map(role => [role.id, { name: role.name, team: role.team }]));
  const personas = Object.values(options.playerContent?.personas.cards ?? {}).map(({ id, nickname }) => ({ id, nickname }));
  const saved = options.manualProgression && options.simulationOwner ? options.savedSimulation : undefined;
  const online = options.simulationOwner ? undefined : options.guestTracking;
  const tables = new Map<string, { gameId: GameId; bots: Set<string>; voice: Set<string> }>();
  const history = options.simulationOwner ? undefined : createRoomHistoryRecorder(options.roomHistory ?? createInMemoryRoomHistory(), now, logger);
  const rooms = createInvitationRoomRepository(history);
  const manager = createRoomManager({ repository: rooms,
    inviteToken: createInviteToken,
    manualProgression: options.manualProgression,
    simulation: !!options.simulationOwner,
    restoring: saved?.restoring,
    liveStorytelling: options.manualProgression && options.simulationOwner ? options.liveStorytelling : undefined,
    roomId: () => (saved?.roomId ?? String(randomInt(100000, 1_000_000))) as RoomId, now,
    keys: saved ? createSimulationRoomKeys() : createPasswordHasher(),
    joinThrottle: createInMemoryJoinThrottle(), registry, roleMetadata: id => catalogue.get(id),
    random: options.random ?? createRandomSource(), gameId: () => (saved?.gameId ?? randomUUID()) as GameId,
    onChange: notify, createGateway: options.createGateway,
    aiMemberId: options.createRoomPlayer ? () => randomUUID() as AccountId : undefined,
    personas, aiAvatarIds: AI_AVATAR_IDS, aiNicknames: AI_PLAYER_NICKNAMES,
    archive: archive.observer, flushArchive: archive.flush,
    beforeGameStarted: async (room, gameId, starter) => {
      if (closing || disposed) throw new RoomError('invalid-game', 'application is closing');
      options.releaseGames?.start(gameId);
      await archive.start(room, gameId, starter);
    },
    onGameStarted: (room, gameId, scriptRoleIds, aiSpeech) => {
      if (closing || disposed) throw new RoomError('invalid-game', 'application is closing');
      roomAi.start(room, gameId, scriptRoleIds, aiSpeech);
    },
    onGameDealt: (room, gameId, starter, scriptName, instanceId) => {
      if (saved?.restoring()) return;
      if (!options.simulationOwner) tables.set(room.id, { gameId, bots: new Set(room.members.filter(m => m.ai).map(m => m.accountId)), voice: new Set() });
      history?.dealt(room.id, instanceId, gameId, starter.displayName);
      const guest = options.guestTracking?.deal(room, gameId, starter.accountId, options.simulationOwner?.id);
      void archive.dealt(gameId, { scriptName, seatCount: room.seatCount, ...(guest && { guest }),
        ...(!options.simulationOwner && { voiceMembers: 0 }) });
      if (saved) options.onStoryDeal?.();
    },
    onRoomEnded: (id, gameId) => {
      tables.delete(id);
      retire(id, gameId, 'finished');
    },
    onRoomDisposed: (id, gameId) => {
      if (tables.get(id)?.gameId === gameId) tables.delete(id);
      archive.interrupt(gameId, !options.simulationOwner && closing ? 'server-restart' : undefined);
      const retiring = retirements.get(gameId);
      if (retiring) {
        // 终局回收可能紧跟最后一笔模型请求。
        void retiring.then(() => records.release(gameId), () => {});
      } else retire(id, gameId, 'shutdown');
    },
    deliveryRandom: () => randomInt(0x100000000) / 0x100000000,
    onChat: event => {
      if (disposed) return;
      archive.chat(event);
      for (const listener of seatChatEvents) { try { void Promise.resolve(listener(event)).catch(() => {}); } catch {} }
      publishChat({ roomId: event.roomId, ...(event.gameId ? { gameId: event.gameId } : {}), channel: event.channel, recipients: event.recipients,
        ...(event.position ? { position: event.position } : {}), entry: mapChatEntry(event.entry),
        ...(event.receipt ? { operationId: event.receipt.operationId, receipt: event.receipt } : {}) });
    },
    aiAvailable: async ownerId => (await createOwnerAiCredentials({ services, ownerId }).loadCredentials()).length > 0,
    decideStoryteller: (id, ownerId, getSnapshot, gameId) => {
      const custom = options.storyteller?.(id);
      if (custom) return createStorytellerBridge(custom);
      if (!ownerId) return undefined;
      const actor = { roomId: id, gameId, actorId: 'storyteller', actorKind: 'storyteller' as const, seat: null };
      let bridge: ReturnType<typeof createStorytellerBridge> | undefined;
      return (decision, observeSettlement) => {
        if (!bridge) {
          const binding = roomAi.storytellerBinding(id, gameId);
          if (!binding) throw new Error('主持请求所属对局已结束');
          bridge = createStorytellerBridge(createRoomLlmStoryteller({ services, ownerId, getSnapshot,
            aiSeatCount: binding.aiSeatCount, trackSettlement: binding.trackSettlement, logger,
            ...options.storytellerTimeouts, fetch: options.storytellerFetch ?? modelFetch,
            registeredRoleIds: registry.all().map(role => role.id),
            traceRequestId: () => storytellerOrigin.getStore()?.requestId, onTrace: info => storytellerOrigin.getStore()!.trace.observe(info),
            onRequest: (info, source) => binding.observe('storyteller', source?.day ?? 0)(info), signal: binding.signal,
          }));
        }
        const requestId = decision.id;
        const trace = traces.bind(actor);
        if (observeSettlement) {
          // A transport receipt can precede the gateway decision by several microtasks.
          traces.track(gameId, new Promise<void>(resolve => observeSettlement(status => {
            try { trace.settle(requestId, status, { decisionId: decision.id, status }); }
            finally { resolve(); }
          })));
        }
        return storytellerOrigin.run({ requestId, trace }, bridge, decision);
      };
    },
    // 战绩是终局提交后的副作用：写入失败只留日志，不能让已结束的对局命令报错。
    onGameFinished: async result => {
      await archive.finish(result);
      if (records.isGuest(result.gameId) || options.recordGame === false || options.simulationOwner || result.players.some(member => member.ai)) return;
      try {
        await services.gameStats.recordGame({
          gameId: result.gameId,
          winner: result.winner,
          endedAt: result.endedAt,
          players: result.players.map(({ accountId, seat, displayName, role, alignment, won, alive }) => (
            { accountId, seat, displayName, role, alignment, won, alive }
          )),
          journal: result.journal,
        });
      } catch {
        logger.error(`game stats write failed (game ${result.gameId})`);
      }
    },
  });
  const invitations = createFriendInvitationService({
    accounts: services.accounts,
    friends: services.friends,
    rooms: manager, repository: rooms,
    now,
    invitationId: () => randomUUID(),
  });
  const seatActions = createSeatActionBindings(manager);
  const handlers: Application = {
    async resolveSession(cookieHeader) {
      const token = readCookie(cookieHeader, cookieName);
      if (!token) return options.roomGuests?.resolve(cookieHeader);
      const profile = await services.sessions.resolve(token);
      if (!profile && await services.sessions.wasReplaced(token)) throw { code: 'session-replaced' };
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
      return snapshotSchema.parse({ room, roles: roleCatalogue(registry), personas, game, setup, ...(configuration ? { configuration } : {}), serverTime: now() });
    },
    bindSeatActions(actor, roomId, gameId, seat) {
      return seatActions.bind(actor.id as AccountId, roomId as RoomId, gameId, seat);
    },
    bindSeatChat(actor, roomId, operation, route) {
      const id = roomId as RoomId, aid = actor.id as AccountId;
      const bound = { ...operation };
      const channel: ChatChannelInput = route.channel === 'direct'
        ? { kind: 'direct', peerAccountId: route.peerAccountId as AccountId } : { kind: route.channel };
      return {
        async send(body, canDeliver) {
          const receipt = await manager.chatSend(id, aid, channel, body, bound, snapshot => canDeliver(mapGameSnapshot(snapshot)));
          if (!receipt) throw new Error('Missing internal chat receipt');
          return receipt;
        },
        lookup: () => manager.readChatReceipt(id, aid, channel, bound),
      };
    },
    bindSeatHistory(actor, roomId, gameId, seat) {
      const actorId = actor.id as AccountId;
      return {
        seat,
        async read(knownHead) {
          const result = await manager.getSeatHistory(roomId as RoomId, actorId, gameId as GameId, seat, knownHead);
          return { game: mapSeatSnapshot(mapGameSnapshot(result.snapshot)), names: result.names, head: result.head,
            events: result.events.map(event => event.kind === 'chat' ? mapPublishedChat(event) : event) };
        },
        subscribe(listener) {
          const onChange = (id: string) => { if (id === roomId) listener(); };
          const onChat = (event: RoomChatEvent) => {
            if (event.roomId !== roomId || event.gameId !== gameId || !event.publication) return;
            const delivery = event.seatRecipients.find(recipient => recipient.accountId === actorId && recipient.seat === seat);
            if (delivery?.publishOrder !== undefined) {
              return listener(mapPublishedChat({...event.publication, publishOrder: delivery.publishOrder}));
            }
          };
          listeners.add(onChange);
          seatChatEvents.add(onChat);
          return () => { listeners.delete(onChange); seatChatEvents.delete(onChat); };
        },
      };
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    subscribeFailures(listener) { failures.add(listener); return () => { failures.delete(listener); }; },
    subscribeAccountEvents(listener) { accountEvents.add(listener); return () => { accountEvents.delete(listener); }; },
    subscribeChatEvents(listener) { chatEvents.add(listener); return () => { chatEvents.delete(listener); }; },
    async request(actor, request: ClientRequest) {
      if (closing || disposed) throw new RoomError('invalid-game', 'application is closing');
      const id = ('roomId' in request.payload ? request.payload.roomId : undefined) as RoomId;
      const aid = actor.id as AccountId;
      if (actor.guest && (request.type === 'room.create' || request.type === 'room.join')) {
        options.roomGuests?.guard(aid, request.type);
      }
      const roomActor = {
        accountId: aid,
        ...(actor.guest && { guest: true as const }),
        displayName: actor.displayName,
        ...(actor.avatar ? { avatar: actor.avatar } : {}),
        ...(actor.avatarFrameId ? { avatarFrameId: actor.avatarFrameId } : {}),
        ...(actor.bubbleThemeId ? { bubbleThemeId: actor.bubbleThemeId } : {}),
        ...(actor.cardBackId ? { cardBackId: actor.cardBackId } : {}),
      };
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
        case 'room.join': {
          // HTTP 和 WebSocket 共用同一身份的短码尝试次数，手动输入房号不占用额度。
          if (request.payload.inviteToken) {
            const limit = inviteJoins.consume(aid, now());
            if (!limit.allowed) throw new RoomError('join-cooldown', 'too many invitation attempts', limit.retryAfterMs);
          }
          result = await manager.join(id, roomActor, request.payload.roomKey, request.payload.inviteToken);
          break;
        }
        case 'room.leave': result = await manager.leave(id!, aid); break;
        case 'room.sit': result = await manager.sit(id!, aid, request.payload.seat); break;
        case 'room.stand': result = await manager.stand(id!, aid); break;
        case 'room.tableAction': result = await manager.tableAction(id, aid, request.payload.action); break;
        case 'room.assignSeat': result = await manager.assignSeat(id!, aid, request.payload.targetId as AccountId, request.payload.seat); break;
        case 'room.removeFromSeat': result = await manager.removeFromSeat(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.transferHost': result = await manager.transferHost(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.transferStoryteller': result = await manager.transferStoryteller(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.kick': result = await manager.kick(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.ban': result = await manager.ban(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.unban': result = await manager.unban(id!, aid, request.payload.targetId as AccountId); break;
        case 'room.setVisibility': result = await manager.setVisibility(id!, aid, request.payload.visibility); break;
        case 'room.rename': result = await manager.rename(id!, aid, request.payload.title); break;
        case 'room.setKey': result = await manager.setKey(id!, aid, request.payload.roomKey); break;
        case 'room.close': result = await manager.close(id!, aid); break;
        case 'room.abort': result = await manager.abort(id, aid, request.payload.gameId as GameId); break;

        case 'room.setScript': result = await manager.setScript(id, aid, { ...request.payload.script, roles: request.payload.script.roles as RoleId[] }); break;
        case 'room.addSeat': result = await manager.addSeat(id, aid); break;
        case 'room.setSeatCount': result = await manager.setSeatCount(id, aid, request.payload.seatCount); break;
        case 'room.setDeliveryDelay': result = await manager.setDeliveryDelay(id, aid, { minSeconds: request.payload.minSeconds, maxSeconds: request.payload.maxSeconds }); break;
        case 'room.setRoutineConfirmation': result = await manager.setRoutineConfirmation(id, aid, request.payload.confirmRoutineActions); break;
        case 'room.setAiSpeech': {
          const { preset, publicGap, ambientGap } = request.payload;
          result = await manager.setAiSpeech(id, aid, { preset, publicGap, ambientGap });
          break;
        }
        case 'room.setTime': result = await manager.setTime(id, aid, request.payload.key, request.payload.value); break;
        case 'room.removeSeat': result = await manager.removeSeat(id, aid, request.payload.seat); break;
        case 'room.fillAiSeats': result = await manager.fillAiSeats(id, aid); break;
        case 'room.clearAiSeats': result = await manager.clearAiSeats(id, aid); break;
        case 'room.addAiAtSeat': result = await manager.addAiAtSeat(id, aid, request.payload.seat); break;
        case 'room.setAiPersona': result = await manager.setAiPersona(id, aid, request.payload.memberId as AccountId, request.payload.personaId); break;
        case 'chat.typing': {
          const room = await manager.get(id, aid);
          const member = room.members.find(candidate => candidate.accountId === aid);
          const peer = 'peerAccountId' in request.payload ? request.payload.peerAccountId : undefined;
          if (peer === aid) throw new RoomError('invalid-request', '私聊收件人不能是自己');
          if (peer && !room.members.some(candidate => candidate.accountId === peer)) throw new RoomError('forbidden', '收件人不在房间内');
          if (room.status === 'playing' && member && !member.ai) roomAi.noteTyping(id, aid, peer);
          return { accepted: true };
        }
        case 'game.start':
        case 'game.command': {
          const receipt = request.type === 'game.start' ? manager.startGame(id, aid, request.payload.configuration) : manager.dispatch(id, aid, request.payload.command as RoomGameCommand);
          const { gameId } = await receipt.accepted;
          const table = tables.get(id);
          void receipt.completed.then(() => {
            if (request.type === 'game.command' && table?.gameId === gameId && !table.bots.has(aid)) void archive.action(table.gameId);
            if (actor.guest && request.type === 'game.command') online?.action(aid);
            if (!actor.guest && actor.username && !table?.bots.has(aid)) options.onAccountRoomAction?.(actor.username);
          }, error => {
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
        case 'vote.set': await manager.setVote(id, aid, request.payload.voteId, request.payload.raised ?? ((request.payload.votes ?? 0) > 0), request.payload.useDeadVote ?? false, request.payload.votes); return { accepted: true };
        case 'vote.advance': await manager.advanceVote(id, aid, request.payload.voteId); return { accepted: true };
        case 'chat.send': {
          const payload = request.payload;
          const channel: ChatChannelInput = payload.channel === 'direct'
            ? { kind: 'direct', peerAccountId: payload.peerAccountId as AccountId } : { kind: payload.channel };
          await manager.chatSend(id, aid, channel, payload.body);
          return { accepted: true };
        }
        case 'chat.history': {
          const payload = request.payload;
          const channel: ChatChannelInput = payload.channel === 'direct'
            ? { kind: 'direct', peerAccountId: payload.peerAccountId as AccountId } : { kind: payload.channel };
          return mapChatPage(
            await manager.getChatHistory(id, aid, channel, payload.afterOffset, CHAT_PAGE_SIZE),
            payload,
          );
        }
      }
      // RoomManager notifies after committed changes (including invitation joins).
      // Broadcasting here again duplicates every lobby update for every connection.
      if (actor.guest && request.type === 'room.create') options.onGuestRoomAction?.('guestRooms');
      if (actor.guest && request.type === 'room.join') options.onGuestRoomAction?.('guestJoins');
      if (actor.guest && (request.type === 'room.create' || request.type === 'room.join')) options.guestTracking?.room(aid, result);
      return roomViewSchema.parse(result);
    },
  };
  const application: Application = !options.simulationOwner ? {
    ...handlers,
    async request(actor, request) {
      // 发牌成功由 onGameDealt 记录。游戏命令等待执行完成，不能用 accepted 当作成功。
      const table = 'roomId' in request.payload && request.type !== 'game.command' && isMove(request)
        ? tables.get(request.payload.roomId) : undefined;
      const result = await handlers.request(actor, request);
      if (table && !table.bots.has(actor.id)) void archive.action(table.gameId);
      if (isManualRequest(request) && request.type !== 'game.command' && request.type !== 'game.start') {
        if (actor.guest) online?.action(actor.id);
        else if (actor.username && !table?.bots.has(actor.id)) options.onAccountRoomAction?.(actor.username);
      }
      return result;
    },
  } : handlers;
  const publishUsage = options.onRoomUsage ?? (summary => logger.info(`room game usage ${JSON.stringify(summary)}`));
  const roomAi = createRoomAiRuntime({ application, now, traces,
    onDecisionTrace: options.onDecisionTrace, onSpeechTrace: options.onSpeechTrace, content: options.playerContent, createPlayer: options.createRoomPlayer,
    random: options.playerRandom, timing: options.playerTiming,
    onUsage: summary => publishUsage(options.releaseBuild ? { ...summary, build: options.releaseBuild } : summary),
    onFailure: message => logger.warn(message),
    onAuthFailure: event => {
      logger.warn(`AI 玩家鉴权或余额失败 room=${event.roomId} game=${event.gameId} status=${event.status}`);
      if (disposed) return;
      const failure: OperationFailure = {
        actorId: event.ownerId as AccountId,
        roomId: event.roomId as RoomId,
        requestId: `ai-auth:${event.gameId}:${event.fingerprint}`,
        error: { code: 'ai-model-unavailable', message: event.message },
      };
      for (const listener of failures) { try { listener(failure); } catch {} }
    },
    onTrialBlocked: event => {
      logger.warn(`AI 平台免费体验受限 room=${event.roomId} game=${event.gameId} reason=${event.reason}`);
      if (disposed) return;
      const failure: OperationFailure = {
        actorId: event.ownerId as AccountId,
        roomId: event.roomId as RoomId,
        requestId: `ai-trial:${event.gameId}:${event.reason}`,
        error: { code: 'ai-model-unavailable', message: event.message },
      };
      for (const listener of failures) { try { listener(failure); } catch {} }
    } });
  function tick() { manager.tick(); return roomAi.tick(); }
  const timer = options.manualClock ? undefined : setInterval(() => { void tick(); }, 250);
  // 终局回收按分钟级 TTL 设计，不跟随 250ms 的对局 tick。
  const reclaimTimer = options.manualClock ? undefined : setInterval(() => { void manager.reclaimFinishedRooms(); }, 900_000);
  timer?.unref();
  reclaimTimer?.unref();
  const roomAdministration = { ...manager.administration, history: history?.list };
  return { application, invitations, publishAccountEvent, archive, roomAdministration,
    roomInvites: { access: manager.access, share: manager.share, preview: manager.preview },
    expireRoomGuests: () => options.roomGuests?.expire(isLive => manager.reclaimExpiredGuests(isLive)),
    publicVoiceRoom: (roomId: string) => manager.publicVoiceRoom(roomId as RoomId),
    noteVoice(roomId: string, window: string, actorId: string) {
      const table = tables.get(roomId);
      if (!table || window.split('/')[1] !== table.gameId || table.voice.has(actorId)) return;
      table.voice.add(actorId);
      void archive.voice(table.gameId, table.voice.size);
    },
    voiceRoomInfo: (roomId: string) => manager.peek(roomId as RoomId),
    tick, dispose() {
    return closing ??= (async () => {
      clearInterval(timer);
      clearInterval(reclaimTimer);
      const errors: unknown[] = [];
      try { await roomAi.dispose(); } catch (error) { errors.push(error); }
      try { manager.dispose(); } catch (error) { errors.push(error); }
      await manager.drain();
      await history?.dispose();
      const results = await Promise.allSettled(retirements.values());
      for (const row of results) if (row.status === 'rejected') errors.push(row.reason);
      await traces.flush();
      try { await archive.dispose(); } catch (error) { errors.push(error); }
      storytellerOrigin.disable();
      disposed = true;
      listeners.clear(); failures.clear(); accountEvents.clear(); chatEvents.clear(); seatChatEvents.clear();
      if (errors.length) throw errors.length === 1 ? errors[0] : new AggregateError(errors, 'application cleanup failed');
    })();
  } };
}

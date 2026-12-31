import { canWhisper } from '../table/roster.js';
import type { AccountId, RoomId } from '@ticktale/core';
import { createChatLog, type ChatChannel, type ChatLog } from '../chat-log.js';
import { RoomError } from '../errors.js';
import type { GameSession } from '../game-session.js';
import { isHumanStoryteller, requireMember } from '../lobby.js';
import { assertRoomAction } from '../room-state.js';
import type { Room } from '../room.js';
import { gameViewer, type RoomSessions, type RoomTransactions } from './lifecycle.js';
import type { ChatChannelInput, ChatOperation, ChatReceipt, RoomManager, RoomManagerDeps } from './types.js';

type Chat = Pick<RoomManager, 'chatSend' | 'readChatReceipt' | 'getChatHistory'>;

/** 房间日志贯穿开局前后。座位操作的去重回执按实际会话隔离，不跨局复用。 */
export function createRoomChat(deps: Pick<RoomManagerDeps, 'repository' | 'now' | 'onChat'>,
  rooms: Pick<RoomTransactions, 'find'>, games: Pick<RoomSessions, 'sessions' | 'loadSession' | 'disposed'>,
  chats: Map<RoomId, ChatLog>): Chat {
  const { find } = rooms;
  const { sessions, loadSession } = games;
  const deliveredOperations = new WeakMap<GameSession, Map<string, ChatReceipt>>();

  /** 聊天只要求房间可读且操作者是成员；对局会话可有可无。 */
  const loadChatContext = async (
    id: RoomId,
    actorId: AccountId,
  ): Promise<{ readonly room: Room; readonly member: ReturnType<typeof requireMember>; readonly chat: ChatLog }> => {
    const room = await find(id);
    assertRoomAction(room, 'read');
    const member = requireMember(room, actorId);
    let chat = chats.get(id);
    if (!chat) {
      chat = createChatLog({ now: deps.now });
      chats.set(id, chat);
    }
    // 所有访问都经过同一复核边界，避免并发重试越过首次建日志的请求。
    // 房间解散或管理器释放后不能留下孤儿日志或继续投递。
    const gone = !await deps.repository.find(id);
    if (games.disposed || gone) {
      if (chats.get(id) === chat) chats.delete(id);
      throw games.disposed
        ? new RoomError('invalid-game', 'manager is disposed')
        : new RoomError('room-not-found', 'room does not exist');
    }
    return { room, member, chat };
  };

  /**
   * 把宿主输入解析成会话频道。发送时必须核对对端仍是成员；历史只要求查看者
   * 是成员，对端已离开时仍可回看自己参与的线程。
   */
  const chatChannel = (
    room: Room,
    member: ReturnType<typeof requireMember>,
    input: ChatChannelInput,
    requirePeer: boolean,
  ): ChatChannel => {
    if (input.kind === 'public') return { kind: 'public' };
    if (input.kind === 'evil') {
      const group = sessions.get(room.id)?.evilChatMembers;
      if (!group || (!isHumanStoryteller(room, member.accountId) && !group.some(candidate => candidate.accountId === member.accountId))) {
        throw new RoomError('forbidden', 'evil group is not available to this member');
      }
      return { kind: 'evil' };
    }
    if (input.peerAccountId === member.accountId) {
      throw new RoomError('invalid-request', 'cannot message yourself');
    }
    const peer = room.members.find(candidate => candidate.accountId === input.peerAccountId);
    if (!peer && requirePeer) throw new RoomError('forbidden', 'chat peer is not in this room');
    if (requirePeer && room.status === 'playing' && member.seat && peer?.seat &&
        !canWhisper(sessions.get(room.id), member.seat, peer.seat))
      throw new RoomError('forbidden', '女舍监在场时只能和相邻玩家私聊');
    return {
      kind: 'direct',
      peer: { accountId: input.peerAccountId, displayName: peer?.displayName ?? '' },
    };
  };
  function chatOperationRecord(id: RoomId, actorId: AccountId, channel: ChatChannelInput, operation: ChatOperation,
    { room, member, session }: Pick<Awaited<ReturnType<typeof loadSession>>, 'room' | 'member' | 'session'>) {
    if (games.disposed || sessions.get(id) !== session || session.gameId !== operation.gameId)
      throw new RoomError('game-not-started', 'chat operation game changed');
    if (member.seat === null || member.seat !== operation.seat || isHumanStoryteller(room, actorId))
      throw new RoomError('forbidden', 'chat operation seat changed');
    if (!operation.operationId) throw new RoomError('invalid-request', 'missing chat operation ID');
    const key = JSON.stringify([actorId, operation.seat, operation.operationId]);
    const previous = deliveredOperations.get(session)?.get(key);
    const peer = channel.kind === 'direct' ? channel.peerAccountId : undefined;
    if (previous && (previous.channel !== channel.kind || previous.peerAccountId !== peer))
      throw new RoomError('invalid-request', 'chat operation recipient changed');
    return { key, previous };
  }

  return {
    async readChatReceipt(id, actorId, channel, operation) {
      const current = await loadSession(id, actorId);
      return chatOperationRecord(id, actorId, channel, operation, current).previous;
    },
    async chatSend(id, actorId, channel, body, operation, canDeliver) {
      const expected = sessions.get(id);
      const { room, member, chat } = await loadChatContext(id, actorId);
      const session = sessions.get(id);
      if (games.disposed || expected !== session) throw new RoomError('game-not-started', 'session changed during chat lookup');
      if (session && !session.initialized) throw new RoomError('game-busy', '正在开局，请稍后发送');
      if (session) session.syncMembers(room.members);
      if (operation && !session) throw new RoomError('game-not-started', 'no game session is attached to this room');
      const record = operation && session && chatOperationRecord(id, actorId, channel, operation, { room, member, session });
      if (record?.previous) return record.previous;
      const resolved = chatChannel(room, member, channel, true);
      if (canDeliver) {
        if (!session) throw new RoomError('game-not-started', 'no game session is attached to this room');
        if (!canDeliver(session.snapshot(gameViewer(room, member), actorId)))
          throw new RoomError('game-busy', '发言窗口已改变');
      }
      const position = session?.chatPosition;
      const entry = chat.send(
        { accountId: member.accountId, displayName: member.displayName },
        resolved,
        body,
        session && position ? { id: session.gameId, day: position.day, phase: position.phase } : undefined,
      );
      const recipients = resolved.kind === 'public'
        ? room.members.map(candidate => candidate.accountId)
        : resolved.kind === 'evil'
          ? room.members.filter(candidate => isHumanStoryteller(room, candidate.accountId)
            || session?.evilChatMembers?.some(member => member.accountId === candidate.accountId)).map(candidate => candidate.accountId)
          : [member.accountId, resolved.peer.accountId];
      const publication = session?.recordChat(entry, recipients);
      const receipt = operation && session && publication && Object.freeze({
        gameId: session.gameId, playerId: actorId, operationId: operation.operationId, accepted: true as const,
        channel: resolved.kind, ...(resolved.kind === 'direct' ? { peerAccountId: resolved.peer.accountId } : {}),
        entryId: publication.id, seq: entry.seq,
      });
      if (record && receipt && session) {
        const committed = deliveredOperations.get(session) ?? new Map<string, ChatReceipt>();
        committed.set(record.key, receipt);
        deliveredOperations.set(session, committed);
      }
      const seatRecipients = room.members.flatMap(candidate => candidate.seat !== null && recipients.includes(candidate.accountId)
        && !isHumanStoryteller(room, candidate.accountId) ? [{ accountId: candidate.accountId, seat: candidate.seat,
          ...(session && publication ? {publishOrder: session.seatHistoryHead(candidate.seat, candidate.accountId)} : {}) }] : []);
      try {
        const pushed = deps.onChat?.({ roomId: id, ...(session && publication ? { gameId: session.gameId, position: session.chatPosition, publication } : {}),
          channel: resolved.kind, recipients, entry, seatRecipients, ...(receipt ? { operationId: receipt.operationId, receipt } : {}) });
        void Promise.resolve(pushed).catch(() => {});
      } catch { /* 推送失败不能回滚已写入的内存消息 */ }
      return receipt;
    },
    async getChatHistory(id, actorId, channel, afterOffset, limit) {
      const { room, member, chat } = await loadChatContext(id, actorId);
      const resolved = chatChannel(room, member, channel, false);
      return chat.history(member.accountId, resolved, { afterOffset, limit });
    },
  };
}

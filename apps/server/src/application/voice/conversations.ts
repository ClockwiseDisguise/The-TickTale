import { randomUUID } from 'node:crypto';
import type { Conversations, VoiceRequest } from '@ticktale/protocol/voice';
import type { RoomView } from '@ticktale/room';

export interface Authority { room: RoomView; window: string }
export function permission(room: RoomView | undefined, accountId: string) {
  const member = room?.members.find(m => m.accountId === accountId);
  if (!room || !member || member.ai) return;
  const narrator = room.storyteller.kind === 'human' && room.storyteller.accountId === accountId;
  return { canSpeak: narrator || member.seat !== null, player: !narrator && member.seat !== null,
    binding: [member.joinedAt, member.seat, narrator].join('/') };
}

export interface Watcher {
  roomId: string;
  window: string;
  accountId: string;
  binding: string;
  canSpeak: boolean;
  send(event: Conversations): void;
  close(): void;
}
interface Conversation {
  id: string;
  from: Watcher;
  to: Watcher;
  accepted: boolean;
  listening: Set<string>;
  timeout: NodeJS.Timeout;
}
type Command = Extract<VoiceRequest, { action: 'invite' | 'accept' | 'end' }>;
interface Channels {
  reserve(roomId: string, players: string[]): string | undefined;
  leavePublic(roomId: string, accountId: string): void;
  disconnect(id: string): void;
}

// Watchers receive only seat relationships. Only the two consenting tabs receive a media grant.
export function createConversations(channels: Channels) {
  const watchers = new Map<string, Set<Watcher>>();
  const calls = new Map<string, Conversation>();
  const busy = new Map<string, Conversation>();
  const cooldown = new Map<string, number>();
  function pairs(roomId: string): Conversations['pairs'] {
    const rows: Conversations['pairs'] = [];
    for (const c of calls.values()) {
      if (c.from.roomId === roomId && c.listening.size === 2) rows.push([c.from.accountId, c.to.accountId]);
    }
    return rows;
  }
  function update(w: Watcher, notice?: string) {
    const c = busy.get(w.accountId);
    const call = c && (w === c.from || w === c.to) ? {
      id: c.id, otherId: (c.from === w ? c.to : c.from).accountId,
      stage: !c.accepted ? w === c.from ? 'outgoing' : 'incoming' : c.listening.size === 2 ? 'active' : 'connecting',
    } as const : undefined;
    w.send({ type: 'conversations', pairs: pairs(w.roomId), call, notice });
  }
  function broadcast(roomId: string) {
    for (const w of watchers.get(roomId) ?? []) update(w);
  }
  function finish(c: Conversation, notice: string): undefined {
    if (!calls.delete(c.id)) return;
    clearTimeout(c.timeout);
    busy.delete(c.from.accountId);
    busy.delete(c.to.accountId);
    if (c.accepted) channels.disconnect(c.id);
    update(c.from, notice);
    update(c.to, notice);
    if (c.listening.size === 2) {
      for (const other of watchers.get(c.from.roomId) ?? []) if (other !== c.from && other !== c.to) update(other);
    }
  }
  function remove(w: Watcher) {
    const set = watchers.get(w.roomId);
    if (!set?.delete(w)) return;
    if (!set.size) watchers.delete(w.roomId);
    const c = busy.get(w.accountId);
    if (c && (c.from === w || c.to === w)) finish(c, c.accepted ? '私聊已断开' : '邀请已失效');
  }
  function valid(w: Watcher, current?: Authority) {
    return current?.window === w.window && permission(current.room, w.accountId)?.binding === w.binding;
  }
  function retain(roomId: string, allowed: (w: Watcher) => boolean) {
    for (const w of watchers.get(roomId) ?? []) {
      if (!allowed(w)) { remove(w); w.close(); }
    }
  }
  function command(w: Watcher, cmd: Command, current: Authority): string | undefined {
    if (!watchers.get(w.roomId)?.has(w) || !valid(w, current)) return '房间状态已改变';
    if (cmd.action === 'invite') {
      if (w.accountId === cmd.targetId || !permission(current.room, w.accountId)?.player ||
          !permission(current.room, cmd.targetId)?.player) return '仅同桌已入座的真人玩家可发起语音私聊';
      if (busy.has(w.accountId) || busy.has(cmd.targetId)) return '已有通话或待处理的邀请';
      const to = [...watchers.get(w.roomId)!].find(p => p.accountId === cmd.targetId && valid(p, current));
      if (!to) return '对方暂时无法接听';
      if ((cooldown.get(w.accountId) ?? 0) > Date.now()) return '邀请过于频繁，请稍后再试';
      cooldown.set(w.accountId, Date.now() + 3000);
      const c: Conversation = { id: randomUUID(), from: w, to, accepted: false, listening: new Set(),
        timeout: setTimeout(() => finish(c, '无人接听，邀请已过期'), 30000) };
      calls.set(c.id, c);
      busy.set(w.accountId, c);
      busy.set(to.accountId, c);
      update(w);
      update(to);
      return;
    }
    const c = calls.get(cmd.callId);
    if (!c || (w !== c.to && w !== c.from)) return '邀请已失效';
    if (cmd.action === 'end') {
      finish(c, c.accepted ? '私聊已结束，可自行回到公聊' : w === c.from ? '邀请已取消' : '邀请已拒绝');
      return;
    }
    if (c.to !== w || c.accepted) return '无法接听这份邀请';
    if (!valid(c.from, current) || !permission(current.room, c.from.accountId)?.player ||
        !permission(current.room, c.to.accountId)?.player) return finish(c, '座位已变化，邀请已失效');
    const players = [c.from.accountId, c.to.accountId];
    const error = channels.reserve(w.roomId, players);
    if (error) return finish(c, error);
    c.accepted = true;
    clearTimeout(c.timeout);
    c.timeout = setTimeout(() => finish(c, '私聊连接超时'), 20000);
    for (const player of players) channels.leavePublic(w.roomId, player);
    update(c.from);
    update(c.to);
  }

  return {
    watch(w: Watcher) {
      const set = watchers.get(w.roomId) ?? new Set<Watcher>();
      watchers.set(w.roomId, set);
      set.add(w);
      update(w);
    },
    remove, command, pairs,
    validate(roomId: string, current?: Authority) {
      retain(roomId, w => valid(w, current));
    },
    removeSpectators(roomId: string) { retain(roomId, w => w.canSpeak); },
    has(roomId: string) { return watchers.has(roomId); },
    rooms() { return watchers.keys(); },
    tick() {
      for (const [id, expires] of cooldown) if (expires <= Date.now()) cooldown.delete(id);
    },
    reserved() {
      return [...calls.values()].filter(c => c.accepted).map(c =>
        ({ roomId: c.from.roomId, players: [c.from.accountId, c.to.accountId] }));
    },
    allows(accountId: string, roomId: string, window: string, callId?: string) {
      const c = busy.get(accountId);
      if (!c?.accepted) return callId === undefined;
      return c.id === callId && c.from.roomId === roomId && c.from.window === window;
    },
    listening(id: string, accountId: string) {
      const c = calls.get(id);
      if (!c?.accepted) return;
      c.listening.add(accountId);
      if (c.listening.size === 2) { clearTimeout(c.timeout); broadcast(c.from.roomId); }
    },
    disconnected(id: string) {
      const c = calls.get(id);
      if (c) finish(c, '私聊已断开，可自行回到公聊');
    },
  };
}

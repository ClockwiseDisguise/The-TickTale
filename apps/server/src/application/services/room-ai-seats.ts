import type { Application } from '@ticktale/communication';
import type { AccountId, RoomId } from '@ticktale/core';
import type { LlmPlayer } from '@ticktale/llm';
import type { AccountProfileDto } from '@ticktale/protocol';
import type { Room, RoomMember } from '@ticktale/room';
import { createRoomAiPlayers } from './room-ai-players.js';

export interface RoomAiSeatsOptions {
  readonly application: Application;
  /** 付费者（开局瞬间的房主）的模型；共享房间全体 AI 座位共用它。 */
  readonly createPlayer: (ownerId: AccountId) => LlmPlayer;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly onFailure?: (message: string) => void;
}

export interface RoomAiSeats {
  /** 开局后创建该房间的控制器；没有 AI 成员或已存在时幂等返回。 */
  start(room: Room): void;
  /** 终局、关房、回滚与进程退出共用的清理入口。 */
  stop(roomId: RoomId): void;
  noteTyping(roomId: RoomId, accountId: AccountId): void;
  tick(): void;
  dispose(): void;
}

const TYPING_THROTTLE_MS = 2000;

function aiProfile(member: RoomMember): AccountProfileDto {
  return {
    id: member.accountId,
    username: member.accountId,
    email: `${member.accountId}@ai.invalid`,
    displayName: member.displayName,
    avatar: null,
    createdAt: member.joinedAt,
    recordsVisibility: 'private',
    role: 'user',
  };
}

/** 共享房间的 AI 座位生命周期与发言调度；AI 行动本身由 room-ai-players 负责。 */
export function createRoomAiSeats(options: RoomAiSeatsOptions): RoomAiSeats {
  const now = options.now ?? Date.now;
  const controllers = new Map<RoomId, ReturnType<typeof createRoomAiPlayers>>();
  const lastTyping = new Map<string, number>();
  let disposed = false;
  function report(message: string) { try { options.onFailure?.(message); } catch { /* Observers cannot stop a room. */ } }

  function start(room: Room) {
    if (disposed || controllers.has(room.id)) return;
    const players = room.members.filter(member => member.ai).map(aiProfile);
    if (!players.length) return;
    controllers.set(room.id, createRoomAiPlayers({
      application: options.application,
      roomId: room.id,
      players,
      player: options.createPlayer(room.hostId),
      ...(options.now ? { now: options.now } : {}),
      ...(options.random ? { random: options.random } : {}),
      ...(options.onFailure ? { onFailure: options.onFailure } : {}),
    }));
  }

  function stop(roomId: RoomId) {
    const controller = controllers.get(roomId);
    if (controller) { controllers.delete(roomId); controller.dispose(); }
    const prefix = `${roomId}:`;
    for (const key of lastTyping.keys()) if (key.startsWith(prefix)) lastTyping.delete(key);
  }

  function noteTyping(roomId: RoomId, accountId: AccountId) {
    if (disposed) return;
    const controller = controllers.get(roomId);
    if (!controller) return;
    const key = `${roomId}:${accountId}`;
    const at = now();
    const last = lastTyping.get(key);
    if (last !== undefined && at < last + TYPING_THROTTLE_MS) return;
    lastTyping.set(key, at);
    controller.noteHumanTyping();
  }

  function tick() {
    if (disposed) return;
    for (const controller of controllers.values()) {
      void controller.tick().catch(() => report('AI 座位推进暂时失败'));
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const controller of controllers.values()) controller.dispose();
    controllers.clear();
    lastTyping.clear();
  }

  return { start, stop, noteTyping, tick, dispose };
}
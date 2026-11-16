import type { AccountId, RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import {
  assertRoomAction, roomTransition, transitionRoom,
} from '../src/index.js';
import type { Room, RoomAction, RoomState } from '../src/index.js';

function roomIn(status: RoomState): Room {
  return {
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
    id: '100001' as RoomId,
    title: '状态机',
    status,
    hostId: 'host' as AccountId,
    storyteller: { kind: 'human', accountId: 'host' as AccountId },
    seatCount: 5,
    memberLimit: 32,
    spectatorVisibility: 'public',
    keyHash: 'hash',
    script: null,
    rolePresets: [],
    members: [],
    bannedAccountIds: [],
    version: 0,
    createdAt: 0,
    updatedAt: 0,
  };
}

describe('room state machine', () => {
  it('starts only from the lobby and keeps the normal path one-way', () => {
    expect(roomTransition('lobby', 'start')).toBe('playing');
    expect(() => roomTransition('playing', 'start')).toThrow(expect.objectContaining({ code: 'room-started' }));
    expect(() => roomTransition('finished', 'start')).toThrow(expect.objectContaining({ code: 'game-ended' }));
    expect(() => roomTransition('closed', 'start')).toThrow(expect.objectContaining({ code: 'room-closed' }));
  });

  it('finishes only a running game; repeating it is rejected at the state-machine level', () => {
    expect(roomTransition('playing', 'finish')).toBe('finished');
    expect(() => roomTransition('finished', 'finish')).toThrow(expect.objectContaining({ code: 'game-ended' }));
    expect(() => roomTransition('lobby', 'finish')).toThrow(expect.objectContaining({ code: 'game-not-started' }));
    expect(() => roomTransition('closed', 'finish')).toThrow(expect.objectContaining({ code: 'room-closed' }));
  });

  it('closes only from the lobby or a finished game', () => {
    expect(roomTransition('lobby', 'close')).toBe('closed');
    expect(roomTransition('finished', 'close')).toBe('closed');
    expect(() => roomTransition('playing', 'close')).toThrow(expect.objectContaining({ code: 'room-started' }));
    expect(() => roomTransition('closed', 'close')).toThrow(expect.objectContaining({ code: 'room-closed' }));
  });

  it('reclaims a playing room only when its session is gone', () => {
    expect(roomTransition('playing', 'reclaim')).toBe('closed');
    for (const state of ['lobby', 'finished', 'closed'] as const) {
      expect(() => roomTransition(state, 'reclaim'))
        .toThrow(expect.objectContaining({ code: 'invalid-configuration' }));
    }
  });

  it('rejects unknown states instead of writing through them', () => {
    const corrupted = roomIn('scene' as RoomState);
    const failed = expect.objectContaining({ code: 'invalid-configuration' });
    expect(() => roomTransition(corrupted.status, 'start')).toThrow(failed);
    expect(() => transitionRoom(corrupted, 'start')).toThrow(failed);
    expect(() => assertRoomAction(corrupted, 'read')).toThrow(failed);
  });

  it('rolls back only a failed start', () => {
    expect(roomTransition('playing', 'rollback')).toBe('lobby');
    for (const state of ['lobby', 'finished', 'closed'] as const) {
      expect(() => roomTransition(state, 'rollback'))
        .toThrow(expect.objectContaining({ code: 'invalid-configuration' }));
    }
  });

  it('mutates the room draft and returns the next status', () => {
    const room = roomIn('lobby');
    expect(transitionRoom(room, 'start')).toBe('playing');
    expect(room.status).toBe('playing');
    expect(transitionRoom(room, 'finish')).toBe('finished');
    expect(room.status).toBe('finished');
    expect(transitionRoom(room, 'close')).toBe('closed');
    expect(room.status).toBe('closed');
  });

  it('gates lobby, game, read and close actions by status', () => {
    const expected: Readonly<Record<RoomAction, Readonly<Record<RoomState, string | null>>>> = {
      lobby: { lobby: null, playing: 'room-started', finished: 'game-ended', closed: 'room-closed' },
      game: { lobby: 'game-not-started', playing: null, finished: 'game-ended', closed: 'room-closed' },
      read: { lobby: null, playing: null, finished: null, closed: 'room-closed' },
      close: { lobby: null, playing: 'room-started', finished: null, closed: 'room-closed' },
    };
    for (const action of Object.keys(expected) as RoomAction[]) {
      for (const state of ['lobby', 'playing', 'finished', 'closed'] as const) {
        const code = expected[action][state];
        const call = () => assertRoomAction(roomIn(state), action);
        if (code === null) expect(call).not.toThrow();
        else expect(call).toThrow(expect.objectContaining({ code }));
      }
    }
  });
});

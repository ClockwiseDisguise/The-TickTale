import type { AccountProfile } from '@ticktale/accounts';
import type { AccountId, RoomId } from '@ticktale/core';
import { createInMemoryJoinThrottle, createRoomManager } from '@ticktale/room';
import { expect, it } from 'vitest';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher } from '../../../../packages/room/test/test-kit.js';
import { createFriendInvitationService, INVITATION_TTL_MS } from '../../src/application/friends/friend-invitations.js';
import { createInvitationRoomRepository } from '../../src/application/friends/invitation-room-repository.js';

function profile(name: string): AccountProfile {
  return {
    id: name as AccountId, username: name, email: name + '@example.com', displayName: name,
    avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book',
    createdAt: 1, recordsVisibility: 'public', tutorialSeen: true, role: 'user',
  };
}

it.each(['rejoin', 'replace', 'expired', 'conflict', 'member'] as const)(
  '邀请最终提交检查 %s', async kind => {
    const repository = createInvitationRoomRepository();
    const roomId = '123456' as RoomId;
    const host = profile('host'), a = profile('alice'), b = profile('bob');
    let at = 1000, seq = 0;
    const rooms = createRoomManager({
      repository, registry: createTestRegistry(), joinThrottle: createInMemoryJoinThrottle(),
      random: createTestRandom(), keys: createTestRoomKeyHasher(), manualProgression: true,
      roomId: () => roomId, gameId: createTestGameIds(), now: () => at,
    });
    const invites = createFriendInvitationService({
      rooms, repository, accounts: { getProfile: async () => a }, friends: { areFriends: async () => true },
      invitationId: () => String(++seq), now: () => at,
    });
    const actor = (p: AccountProfile) => ({ accountId: p.id, displayName: p.displayName });
    const create = () => rooms.create(actor(host), { title: 'lobby', roomKey: 'Night-26' });
    const join = () => rooms.join(roomId, actor(a), 'Night-26');
    try {
      await create();
      await join();
      const { invitation } = await invites.invite(a, b.id);
      if (kind === 'rejoin' || kind === 'replace') {
        await rooms.leave(roomId, a.id);
        if (kind === 'replace') {
          await rooms.leave(roomId, host.id);
          await create();
        }
        await join();
        expect(await invites.countIncoming(b.id)).toBe(0);
        expect((await invites.invite(a, b.id)).invitation.id).not.toBe(invitation.id);
      } else if (kind === 'member') {
        await rooms.join(roomId, actor(b), 'Night-26');
      } else {
        const save = repository.save;
        repository.save = async (...args) => {
          repository.save = save;
          if (kind === 'conflict') return false;
          at += INVITATION_TTL_MS;
          return save(...args);
        };
      }
      await expect(invites.accept(b, invitation.id)).rejects.toThrow();
      if (kind !== 'member') expect(await rooms.active(b.id)).toBeNull();
      if (kind === 'conflict') {
        expect(await invites.countIncoming(b.id)).toBe(1);
        expect((await invites.accept(b, invitation.id)).room.id).toBe(roomId);
      }
    } finally {
      await rooms.dispose();
    }
  },
);

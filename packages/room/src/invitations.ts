import type { RoomId } from '@ticktale/core';
import { RoomError } from './errors.js';
import type { Room } from './room.js';

export type InvitationKind = 'normal' | 'bypass';

export function unavailableInvitation(): RoomError {
  return new RoomError('invitation-not-available', 'room invitation is unavailable');
}

/** 每间房最多保留两条链接。凭证仅在当前进程内查询，不随房间快照存储或广播。 */
export function createRoomInvitations(generate?: () => string) {
  const byRoom = new Map<RoomId, Partial<Record<InvitationKind, string>>>();
  const byToken = new Map<string, { readonly id: RoomId; readonly instanceId?: number; readonly bypass: boolean }>();

  function revoke(id: RoomId, bypassOnly = false) {
    const links = byRoom.get(id);
    if (!links) return;
    if (links.bypass) byToken.delete(links.bypass);
    delete links.bypass;
    if (bypassOnly && links.normal) return;
    if (links.normal) byToken.delete(links.normal);
    byRoom.delete(id);
  }

  return {
    revoke,
    clear() {
      byRoom.clear();
      byToken.clear();
    },
    share(room: Room, kind: InvitationKind): string {
      if ((kind !== 'normal' && kind !== 'bypass') || room.linksEnabled === false
        || (kind === 'bypass' && room.keyHash === undefined)) throw unavailableInvitation();
      const links = byRoom.get(room.id) ?? {};
      const current = links[kind];
      if (current) return current;
      for (let attempt = 0; attempt < 8; attempt++) {
        const token = generate?.();
        if (!token) break;
        if (byToken.has(token)) continue;
        links[kind] = token;
        byRoom.set(room.id, links);
        byToken.set(token, { id: room.id, instanceId: room.instanceId, bypass: kind === 'bypass' });
        return token;
      }
      throw new RoomError('invalid-configuration', 'invalid invitation token generator');
    },
    resolve(token: string, room?: Room) {
      const invitation = byToken.get(token);
      if (!invitation || (room && (room.id !== invitation.id || room.instanceId !== invitation.instanceId
        || room.linksEnabled === false))) throw unavailableInvitation();
      return invitation;
    },
  };
}

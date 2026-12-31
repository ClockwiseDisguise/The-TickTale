import type { TableUpdate } from '@ticktale/core';
import type { RoomManager, RoomManagerDeps } from '../manager/types.js';
import type { RoomSessions, RoomTransactions } from '../manager/lifecycle.js';
import { RoomError } from '../errors.js';
import { roomView, type Room } from '../room.js';
import { requireMember } from '../lobby.js';
import { requestSeat, changeTable } from './changes.js';
import { supportsTable } from './roster.js';

export function tableOperations(deps: RoomManagerDeps, rooms: RoomTransactions, games: RoomSessions): Pick<RoomManager, 'tableAction'> {
  return {
    async tableAction(id, actor, action) {
      let update: TableUpdate | undefined;
      let saved: Room | undefined;
      const request = action.kind === 'request' || action.kind === 'withdraw';
      await rooms.changeIn(rooms.loadReadable, id, (room, now) => {
        requireMember(room, actor);
        if (!supportsTable(deps.registry) || room.storyteller.kind !== 'human' || room.status === 'finished')
          throw new RoomError('command-not-allowed', '当前房间无法调整旅行者或传奇');
        saved = room;
        if (action.kind === 'request' || action.kind === 'withdraw') return requestSeat(room, actor, action.kind === 'request');
        update = changeTable(room, games.sessions.get(id), actor, action, deps, now);
        return true;
      }, () => {
        const game = games.sessions.get(id);
        if (game && saved && update) {
          if (action.kind === 'admit' && !deps.manualProgression) {
            const member = saved.members.find(person => person.accountId === action.accountId);
            if (member?.seat) deps.archive?.admitted?.(game.gameId, {
              seat: member.seat, accountId: member.accountId, displayName: member.displayName, guest: member.guest,
            });
          }
          game.syncMembers(saved.members);
          game.updateTable(update);
        }
      }, request);
      return roomView(saved!, actor, games.sessions.get(id));
    },
  };
}

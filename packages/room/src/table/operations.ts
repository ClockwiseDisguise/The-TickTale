import type { AccountId, TableAction, TableUpdate } from '@ticktale/core';
import type { GameSession } from '../game-session.js';
import type { RoomManager, RoomManagerDeps } from '../manager/types.js';
import type { RoomSessions, RoomTransactions } from '../manager/lifecycle.js';
import { RoomError } from '../errors.js';
import { cloneRoom, roomView, type Room } from '../room.js';
import { requireMember, requireStoryteller } from '../lobby.js';
import { requestSeat, changeTable } from './changes.js';
import { nextTravelerSeat, supportsTable } from './roster.js';

type Admission = Extract<TableAction, { kind: 'admit' }>;

export function tableOperations(deps: RoomManagerDeps, rooms: RoomTransactions, games: RoomSessions): Pick<RoomManager, 'tableAction'> {
  function publish(game: GameSession, room: Room, update: TableUpdate, apply = game.updateTable) {
    if (update.fact?.key === 'table.arrive' && !deps.manualProgression) {
      const member = room.members.find(person => person.seat === update.fact?.seat);
      if (member?.seat) deps.archive?.admitted?.(game.gameId, {
        seat: member.seat, accountId: member.accountId, displayName: member.displayName, guest: member.guest,
      });
    }
    game.syncMembers(room.members);
    apply(update);
  }

  function reserve(room: Room, actor: AccountId, action: Admission, now: number) {
    requireStoryteller(room, actor);
    const { id, instanceId } = room;
    const game = games.sessions.get(id);
    if (!game?.nightReservations.available) throw new RoomError('game-busy', '当前无法预约入座');
    const pending = game.nightReservations.list;
    if (pending.some(r => r.role === action.role)) throw new RoomError('invalid-role-assignment', '该角色已有预约');
    const seat = nextTravelerSeat(room, pending);
    if (!seat) throw new RoomError('room-full', '旅行者座位已满');

    // 在副本上检查角色、成员和位置，当前行动的候选名单保持不变。
    const preview = cloneRoom(room);
    changeTable(preview, game, actor, action, deps, now, seat);
    const { accountId, displayName: name } = preview.members.find(member => member.seat === seat)!;
    const { alignment, after, role } = action;
    game.nightReservations.reserve({ seat, accountId, name, alignment, role, after }, async admit => {
      let latest: Room;
      let arrival: TableUpdate;
      let committed = false;
      try {
        await rooms.changeIn(rooms.loadReadable, id, (draft, time) => {
          if (games.sessions.get(id) !== game || game.closed || draft.instanceId !== instanceId) return false;
          if (!deps.manualProgression && !draft.table?.requests.includes(accountId)) return false;
          latest = draft;
          arrival = changeTable(draft, game, actor, action, deps, time, seat);
          return true;
        }, () => {
          committed = true;
          publish(game, latest, arrival, admit);
        }, true);
      } catch (error) {
        // 保存前失败可以单独放弃这笔预约，保存后则必须按引擎错误处理。
        if (committed) throw error;
        game.recordError(actor);
      }
    });
  }

  return {
    async tableAction(id, actor, action) {
      let saved: Room;
      let update: TableUpdate | undefined;
      const request = action.kind === 'request' || action.kind === 'withdraw';
      const booking = action.kind === 'admit' && action.afterAction;
      await rooms.changeIn(rooms.loadReadable, id, (room, now) => {
        requireMember(room, actor);
        if (!supportsTable(deps.registry) || room.storyteller.kind !== 'human' || room.status === 'finished')
          throw new RoomError('command-not-allowed', '当前房间无法调整旅行者或传奇');
        saved = room;
        if (request) return requestSeat(room, actor, action.kind === 'request');
        if (booking) {
          reserve(room, actor, { ...action }, now);
          return false;
        }
        update = changeTable(room, games.sessions.get(id), actor, action, deps, now);
        return true;
      }, () => {
        const game = games.sessions.get(id);
        if (action.kind === 'withdraw') game?.nightReservations.cancel(actor);
        if (game && update) publish(game, saved, update);
      }, request || booking);
      return roomView(saved!, actor, games.sessions.get(id));
    },
  };
}

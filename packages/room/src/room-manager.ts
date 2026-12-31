import { tableOperations } from './table/operations.js';
import type { RoomAdministration } from './administration.js';
import { createRoomAccess } from './manager/access.js';
import { createRoomChat } from './manager/chat.js';
import { createGameOperations } from './manager/game.js';
import { createRoomLifecycle } from './manager/lifecycle.js';
import { createRoomPreparation } from './manager/preparation.js';
import type { RoomManager, RoomManagerDeps } from './manager/types.js';

export type {
  ChatChannelInput, ChatOperation, ChatReceipt, CreateRoomInput, ListRoomsInput, RoomAccessPatch, RoomChatEvent,
  RoomManager, RoomManagerDeps, RoomOperation, RoomSeatHistory, StartGameResult,
} from './manager/types.js';

/**
 * 大厅与房间事务用例层。所有操作者身份来自已认证宿主；本包执行房间权限，
 * 不解析 Cookie。每次修改先复制快照，完整通过规则后才 CAS 提交；宿主仅在
 * 成功返回后广播投影。
 *
 * RoomManager 持有唯一写队列与会话，负责账号→座位映射、决策权限与生命周期持久化。
 * GameSession 只编排核心引擎、投票时钟和已交付信息，不另建写队列。
 */
export function createRoomManager(deps: RoomManagerDeps): RoomManager & { readonly administration: RoomAdministration } {
  const { rooms, games, invitations, chats, administration, maintenance } = createRoomLifecycle(deps);
  const access = createRoomAccess(deps, rooms, invitations, games);
  const preparation = createRoomPreparation(deps, rooms, games);
  const chat = createRoomChat(deps, rooms, games, chats);
  const game = createGameOperations(deps, rooms, games);
  return Object.assign(game, access, preparation, chat, tableOperations(deps, rooms, games), maintenance, { administration });
}

import { canJoinRunningRoom, supportsTable } from '../table/roster.js';
import type { AccountId, RoomId } from '@ticktale/core';
import { aiSeatProfiles } from '../ai-profiles.js';
import { assertAiSpeechConfig, copyAiSpeechConfig, DEFAULT_AI_SPEECH_CONFIG, sameAiSpeechConfig } from '../ai-speech.js';
import { assertDeliveryDelay } from '../delivery-clock.js';
import { RoomError } from '../errors.js';
import {
  addAiMembers, assertIdentifier, isHumanStoryteller, leaveSeat, requireAiAccess, requireHost, requireHumanMember,
  requireMember, requirePreparationController, requireRemovable, requireStoryteller, takeSeat, uniqueMemberName, vacantAiSeats,
} from '../lobby.js';
import { normalizeScript, roomConfigurationView, roomSetupView, sameScript } from '../preparation.js';
import { assertRoomAction, transitionRoom } from '../room-state.js';
import { roomSeatIds, roomView, type Room } from '../room.js';
import { assertTime, DEFAULT_TIMES } from '../timing.js';
import type { RoomSessions, RoomTransactions } from './lifecycle.js';
import type { RoomManager, RoomManagerDeps } from './types.js';

type Preparation = Pick<RoomManager,
  'leave' | 'sit' | 'stand' | 'assignSeat' | 'removeFromSeat' | 'transferHost' | 'transferStoryteller' | 'chooseStoryteller' |
  'kick' | 'ban' | 'unban' | 'setVisibility' | 'getSetup' | 'getConfiguration' | 'setDeliveryDelay' | 'setAiSpeech' |
  'setTime' | 'setRoutineConfirmation' | 'setScript' | 'fillAiSeats' | 'addAiAtSeat' | 'setAiPersona' | 'clearAiSeats' |
  'addSeat' | 'removeSeat' | 'setSeatCount'>;
type PreparationDeps = Pick<RoomManagerDeps,
  'aiMemberId' | 'aiAvailable' | 'personas' | 'aiAvatarIds' | 'random' | 'aiNicknames' | 'liveStorytelling' | 'simulation' | 'registry'>;

/** 准备期座位数的合法区间：未选剧本时沿用 5–15，选了剧本取剧本范围并封顶 20。 */
function seatRange(room: Room): { readonly min: number; readonly max: number } {
  return {
    min: room.script ? room.script.minPlayers : 5,
    max: room.script ? Math.min(room.script.maxPlayers, 20) : 15,
  };
}

function resizeSeats(room: Room, seatCount: number) {
  const occupied = room.members.flatMap(member =>
    !member.ai && member.seat !== null && member.seat <= room.seatCount && member.seat > seatCount ? [member.seat] : []).sort((a, b) => a - b);
  if (occupied.length) {
    throw new RoomError('invalid-player-count', `seats ${occupied.join(', ')} are occupied; move those players before reducing seats`);
  }
  room.members = room.members.filter(member => !(member.ai && member.seat !== null && member.seat > seatCount));
  const previousIds = roomSeatIds(room);
  room.seatIds = Array.from({ length: seatCount }, (_, i) => previousIds[i] ?? `seat-${room.version + 1}-${i + 1}`);
  room.seatCount = seatCount;
}

/** 房主重复提交同一说书人选择时保持幂等；换人/换模式则继续提交变更。 */
function sameStoryteller(room: Room, kind: 'human' | 'ai', actorId: AccountId): boolean {
  if (room.storyteller.kind === 'ai') return kind === 'ai';
  return kind === 'human' && room.storyteller.accountId === actorId;
}

/** 成员、座位与主持权限决定准备快照。开局后仍可修改的设置由当前会话核对阶段。 */
export function createRoomPreparation(deps: PreparationDeps, rooms: RoomTransactions,
  games: Pick<RoomSessions, 'loadSession' | 'sessions'>): Preparation {
  const { find, change, changeIn, loadLobby, loadReadable } = rooms;
  const { loadSession, sessions } = games;
  const fillVacancies = (id: RoomId, actorId: AccountId, seat?: number) => change(id, async (room, now) => {
    requirePreparationController(room, actorId);
    requireAiAccess(room, actorId);
    const newId = deps.aiMemberId;
    if (!newId) throw new RoomError('forbidden', 'AI player seats are unavailable');
    const seats = vacantAiSeats(room, seat);
    if (!seats.length) return false;
    if (!await deps.aiAvailable?.(room.hostId)) throw new RoomError('ai-model-unavailable', '房主尚未配置可用的玩家模型');
    addAiMembers(room, seats, now, newId, aiSeatProfiles(room.members, seats.length, deps.personas ?? [], deps.aiAvatarIds ?? [], deps.random, deps.aiNicknames));
    return true;
  });

  return {
    leave: (id, actorId) => changeIn(loadReadable, id, (room) => {
      if (!canJoinRunningRoom(room) || !supportsTable(deps.registry) ||
          !room.members.some(m => m.accountId === actorId && m.seat === null)) assertRoomAction(room, 'lobby');
      requireHumanMember(room, actorId);
      if (room.members.every(member => member.accountId === actorId || member.ai)) {
        transitionRoom(room, 'close');
        room.members = [];
        return 'discard';
      }
      if (room.hostId === actorId) throw new RoomError('must-transfer-host', 'transfer host authority before leaving');
      if (isHumanStoryteller(room, actorId)) throw new RoomError('must-transfer-storyteller', 'transfer storyteller authority before leaving');
      room.members = room.members.filter((member) => member.accountId !== actorId);
      if (room.table) room.table.requests = room.table.requests.filter(id => id !== actorId);
      return true;
    }, () => sessions.get(id)?.nightReservations.cancel(actorId), true),
    sit: (id, actorId, seat) => change(id, (room) => takeSeat(room, actorId, seat)),
    stand: (id, actorId) => change(id, (room) => leaveSeat(room, actorId)),
    assignSeat: (id, actorId, targetId, seat) => change(id, (room) => {
      requireStoryteller(room, actorId);
      const member = requireHumanMember(room, targetId);
      if (deps.liveStorytelling && member.seat !== seat) {
        const displaced = room.members.find(candidate => candidate.seat === seat);
        if (displaced) displaced.seat = member.seat;
      }
      return takeSeat(room, targetId, seat);
    }),
    removeFromSeat: (id, actorId, targetId) => change(id, (room) => {
      requireStoryteller(room, actorId);
      requireHumanMember(room, targetId);
      return leaveSeat(room, targetId);
    }),
    transferHost: (id, actorId, targetId) => changeIn(loadReadable, id, (room) => {
      requireHost(room, actorId);
      requireHumanMember(room, targetId);
      if (room.hostId === targetId) return false;
      room.hostId = targetId;
      return true;
    }),
    async chooseStoryteller(id, actorId, kind) {
      if (kind !== 'human' && kind !== 'ai') throw new RoomError('invalid-configuration', 'invalid storyteller kind');
      const current = await loadLobby(id);
      requireHost(current, actorId);
      if (kind === 'ai') requireAiAccess(current, actorId);
      if (sameStoryteller(current, kind, actorId)) return roomView(current);
      if (kind === 'ai' && !await deps.aiAvailable?.(actorId)) throw new RoomError('ai-model-unavailable', '请先在账号设置中配置可用模型');
      return change(id, room => {
        requireHost(room, actorId);
        if (kind === 'ai') requireAiAccess(room, actorId);
        if (sameStoryteller(room, kind, actorId)) return false;
        if (kind === 'ai') {
          room.storyteller = { kind: 'ai' };
          // AI 主持使用选择 AI 时的账号模型配置，不随后续房主转让变化。
          room.aiOwnerId = actorId;
        } else {
          room.storyteller = { kind: 'human', accountId: actorId };
          delete room.aiOwnerId;
          // 接任人类说书人时让出玩家座位。
          requireMember(room, actorId).seat = null;
        }
        return true;
      });
    },
    transferStoryteller: (id, actorId, targetId) => change(id, (room) => {
      requireMember(room, actorId);
      // 房主可以在准备期随时收回或转交；现任人类说书人仍可把身份让给别人。
      if (room.hostId !== actorId) requireStoryteller(room, actorId);
      const target = requireHumanMember(room, targetId);
      if (isHumanStoryteller(room, targetId)) return false;
      // 玩家可以直接被设为说书人，原座位让出给其他玩家。
      target.seat = null;
      room.storyteller = { kind: 'human', accountId: targetId };
      delete room.aiOwnerId;
      return true;
    }),
    kick: (id, actorId, targetId) => change(id, (room) => {
      // AI 座位等价于“移除这个 AI 座位”：真人主持房里说书人也要能单独移除。
      if (room.members.some(member => member.accountId === targetId && member.ai)) requirePreparationController(room, actorId);
      else requireHost(room, actorId);
      requireRemovable(room, targetId);
      room.members = room.members.filter((member) => member.accountId !== targetId);
      return true;
    }),
    ban: (id, actorId, targetId) => change(id, (room) => {
      requireHost(room, actorId);
      assertIdentifier(targetId);
      requireRemovable(room, targetId);
      if (room.members.some(member => member.accountId === targetId && member.ai)) throw new RoomError('forbidden', 'cannot ban a virtual player');
      if (room.bannedAccountIds.includes(targetId)) return false;
      room.bannedAccountIds.push(targetId);
      room.members = room.members.filter((member) => member.accountId !== targetId);
      return true;
    }),
    unban: (id, actorId, targetId) => change(id, (room) => {
      requireHost(room, actorId);
      assertIdentifier(targetId);
      if (!room.bannedAccountIds.includes(targetId)) return false;
      room.bannedAccountIds = room.bannedAccountIds.filter((accountId) => accountId !== targetId);
      return true;
    }),
    setVisibility: (id, actorId, visibility) => change(id, (room) => {
      requireStoryteller(room, actorId);
      if (visibility !== 'public' && visibility !== 'storyteller') throw new RoomError('invalid-room', 'invalid spectator visibility');
      if (room.spectatorVisibility === visibility) return false;
      room.spectatorVisibility = visibility;
      return true;
    }),

    async getSetup(id, actorId) {
      const room = await find(id);
      assertRoomAction(room, 'read');
      requireMember(room, actorId);
      return roomSetupView({ ...room, times: sessions.get(id)?.times ?? room.times }, deps.registry);
    },
    async getConfiguration(id, actorId) {
      const room = await find(id);
      assertRoomAction(room, 'read');
      requireStoryteller(room, actorId);
      return roomConfigurationView({ ...room, times: sessions.get(id)?.times ?? room.times }, deps.registry);
    },
    setDeliveryDelay: (id, actorId, delay) => change(id, room => {
      requirePreparationController(room, actorId);
      assertDeliveryDelay(delay);
      if (room.deliveryDelay.minSeconds === delay.minSeconds && room.deliveryDelay.maxSeconds === delay.maxSeconds) return false;
      room.deliveryDelay = { ...delay };
      return true;
    }),
    setAiSpeech: (id, actorId, config) => change(id, room => {
      requireHost(room, actorId);
      requireAiAccess(room, actorId);
      assertAiSpeechConfig(config);
      if (sameAiSpeechConfig(room.aiSpeech ?? DEFAULT_AI_SPEECH_CONFIG, config)) return false;
      room.aiSpeech = copyAiSpeechConfig(config);
      return true;
    }),
    async setTime(id, actorId, key, value) {
      assertTime(key, value);
      const room = await find(id);
      requirePreparationController(room, actorId);
      if (room.status === 'lobby') return change(id, draft => {
        requirePreparationController(draft, actorId);
        draft.times = { ...DEFAULT_TIMES, ...draft.times, [key]: value };
        return true;
      });
      const { session, room: current } = await loadSession(id, actorId);
      requireStoryteller(current, actorId);
      session.setTime(key, value);
      return roomView(current);
    },
    async setRoutineConfirmation(id, actorId, confirmRoutineActions) {
      if (typeof confirmRoutineActions !== 'boolean') throw new RoomError('invalid-configuration', '常规行动确认设置无效');
      const room = await find(id);
      if (room.status === 'lobby') return change(id, draft => {
        requirePreparationController(draft, actorId);
        draft.confirmRoutineActions = confirmRoutineActions;
        return true;
      });
      const { room: current, session } = await loadSession(id, actorId);
      requireStoryteller(current, actorId);
      session.setRoutineConfirmation(confirmRoutineActions);
      return roomView(current);
    },
    setScript: (id, actorId, script) => change(id, (room) => {
      requirePreparationController(room, actorId);
      const next = normalizeScript(script, deps.registry);
      if (sameScript(room.script, next)) return false;
      if (room.seatCount > next.maxPlayers) resizeSeats(room, next.maxPlayers);
      room.script = next;
      room.rolePresets = [];
      delete room.reservedMinion;
      return true;
    }),
    fillAiSeats: (id, actorId) => fillVacancies(id, actorId),
    addAiAtSeat: (id, actorId, seat) => fillVacancies(id, actorId, seat),
    setAiPersona: (id, actorId, targetId, personaId) => change(id, room => {
      requirePreparationController(room, actorId);
      requireAiAccess(room, actorId);
      const persona = deps.personas?.find(candidate => candidate.id === personaId);
      if (!persona) throw new RoomError('invalid-configuration', 'unknown AI persona');
      const index = room.members.findIndex(member => member.accountId === targetId);
      if (index < 0 || room.members[index]!.ai !== true) {
        throw new RoomError('invalid-configuration', 'target is not an AI player');
      }
      if (room.members[index]!.personaId === personaId) return false;
      const others = room.members.filter((_, candidate) => candidate !== index);
      room.members[index] = {
        ...room.members[index]!,
        personaId,
        displayName: deps.aiNicknames?.length ? room.members[index]!.displayName : uniqueMemberName(others, persona.nickname),
      };
      return true;
    }),
    clearAiSeats: (id, actorId) => change(id, room => {
      requirePreparationController(room, actorId);
      // 隔离运行时没有 AI 生成器，但读取到的 AI 座位仍需可清理。
      if (!room.members.some(member => member.ai)) return false;
      room.members = room.members.filter(member => !member.ai);
      return true;
    }),
    addSeat: (id, actorId) => change(id, (room) => {
      requirePreparationController(room, actorId);
      const { max } = seatRange(room);
      if (room.seatCount >= max) {
        throw new RoomError('invalid-player-count', `seat count cannot exceed ${max}`);
      }
      room.seatIds = [...roomSeatIds(room), `seat-${room.version + 1}-${room.seatCount + 1}`];
      room.seatCount += 1;
      return true;
    }),
    removeSeat: (id, actorId, seat) => change(id, (room) => {
      requirePreparationController(room, actorId);
      if (!Number.isInteger(seat) || seat < 1 || seat > room.seatCount) {
        throw new RoomError('invalid-seat', 'seat is outside this room');
      }
      const { min } = seatRange(room);
      if (room.seatCount <= min) {
        throw new RoomError('invalid-player-count', `seat count cannot go below ${min}`);
      }
      room.seatIds = roomSeatIds(room).filter((_, i) => i !== seat - 1);
      room.seatCount -= 1;
      // AI 必须占座：删除座位时移除该 AI 成员，不能退回旁观。
      room.members = room.members.filter(member => !(member.ai && member.seat === seat));
      for (const member of room.members) {
        if (member.seat === null) continue;
        if (member.seat === seat) member.seat = null;
        else if (member.seat > seat) member.seat -= 1;
      }
      return true;
    }),
    setSeatCount: (id, actorId, seatCount) => change(id, (room) => {
      requirePreparationController(room, actorId);
      const { min, max } = seatRange(room);
      if (!Number.isInteger(seatCount) || seatCount < min || seatCount > max) {
        throw new RoomError('invalid-player-count', `seat count must be between ${min} and ${max}`);
      }
      if (seatCount === room.seatCount) return false;
      if (deps.simulation || deps.liveStorytelling) {
        for (const member of room.members) {
          if (!member.ai && member.seat !== null && member.seat <= room.seatCount && member.seat > seatCount) member.seat = null;
        }
      }
      resizeSeats(room, seatCount);
      return true;
    }),
  };
}

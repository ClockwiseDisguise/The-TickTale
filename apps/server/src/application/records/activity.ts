import { randomUUID } from 'node:crypto';
import type { AdminActivity } from '@ticktale/persistence';
import type { ClientRequest, SimulationOperation, SimulationState } from '@ticktale/protocol';
import type { Room, RoomJournalObservation, RoomRepository, RoomView } from '@ticktale/room';
import type { StoryProgress } from '../simulator/story-progress.js';
import { phaseLabel, requestLabel, roundLabel, storyLabel } from './activity-labels.js';

type Instance = Omit<AdminActivity, 'at' | 'actor' | 'kind' | 'label'>;
type Guest = (id: string) => string | undefined;
type RecordAction = (actor: string, label: string) => void;
type Journal = readonly RoomJournalObservation[];
type Story = StoryProgress['data'];
const closedLabels = { expired: '游客编号已过期', exit: '结束游客体验', restart: '服务重启' };

export function createActivityLog(now: () => number, append: (row: AdminActivity) => void, code: Guest, action: RecordAction) {
  const rooms = new Map<string, Instance>();
  const games = new Map<string, Instance>();
  const temporary = new Map<string, Instance>();

  function log(item: Instance, kind: AdminActivity['kind'], label: string, actorId?: string) {
    const actor = actorId && code(actorId) || null;
    const codes = actor && !item.codes.includes(actor) ? [...item.codes, actor] : item.codes;
    append({ ...item, codes, actor, at: now(), kind, label });
    if (actorId && kind === 'action') action(actorId, label);
  }
  function storyInstance(id: string, data: Story, state?: SimulationState): Instance {
    const actor = code(id);
    const old = temporary.get(id);
    const game = state?.snapshot.game;
    const gameId = game?.id ?? (old?.spaceId === data.gameId ? old.gameId
      : data.steps.some(step => 'request' in step.operation && step.operation.request.type === 'game.start') ? data.gameId : null);
    const item: Instance = {
      mode: 'live-storytelling', spaceId: data.gameId, roomId: null, gameId, codes: actor ? [actor] : [],
      seatCount: data.seatCount, title: data.scriptName ?? '线下说书',
      phase: state ? phaseLabel(state, data.phase) : old?.phase ?? data.phase,
    };
    if (actor) temporary.set(id, item);
    return item;
  }
  function participants(room: Room | RoomView) {
    return room.members.flatMap(member => member.guest ? code(member.accountId) ?? [] : []);
  }

  return {
    openStory(id: string, data: Story, state: SimulationState) {
      const item = storyInstance(id, data, state);
      log(item, 'open', '打开线下说书', id);
    },
    story(id: string, data: Story, operation: SimulationOperation, state?: SimulationState, failure?: string, progress?: string) {
      const label = progress ?? storyLabel(operation);
      if (!label) return;
      const item = storyInstance(id, data, state);
      if (failure) {
        log(item, 'failed', (label === '发牌成功' ? '开局' : label) + '失败 · ' + failure, id);
        return;
      }
      log(item, 'action', label, id);
      if (operation.type === 'restart') log(item, 'closed', '重新准备，原桌已关闭');
    },
    closeStory(id: string, reason: keyof typeof closedLabels) {
      const item = temporary.get(id);
      if (item) log(item, 'closed', closedLabels[reason]);
      temporary.delete(id);
    },
    // 只包装联机大厅仓库。按成功写入的实例分配编号，房号重用不会串局。
    observe(repository: RoomRepository): RoomRepository {
      return {
        find: id => repository.find(id),
        list: () => repository.list(),
        async insert(room) {
          if (!await repository.insert(room)) return false;
          rooms.set(room.id, { mode: 'room', spaceId: randomUUID(), title: room.title, roomId: room.id,
            gameId: null, codes: participants(room), seatCount: room.seatCount, phase: '准备中' });
          return true;
        },
        async save(room, version) {
          if (!await repository.save(room, version)) return false;
          const item = rooms.get(room.id);
          if (item) {
            item.title = room.title;
            item.seatCount = room.seatCount;
            item.codes = participants(room);
            if (room.status === 'lobby') {
              item.gameId = null;
              item.phase = '准备中';
            }
          }
          return true;
        },
        async delete(id, version) {
          if (!await repository.delete(id, version)) return false;
          const item = rooms.get(id);
          if (item) log(item, 'closed', '房间已关闭');
          rooms.delete(id);
          return true;
        },
      };
    },
    roomAction(roomId: string, actorId: string, request: ClientRequest, failure?: string) {
      const item = rooms.get(roomId);
      const label = requestLabel(request);
      if (!label) return;
      if (failure) {
        if (item) log(item, 'failed', (request.type === 'game.start' ? '开局' : label) + '失败 · ' + failure, actorId);
      } else if (item) log(item, 'action', label, actorId);
      else if (request.type === 'room.close' || request.type === 'room.leave') action(actorId, label);
    },
    dealt(room: RoomView, gameId: string, starterId: string, scriptName: string) {
      const item = rooms.get(room.id);
      if (!item) return;
      item.gameId = gameId;
      item.phase = '已发牌';
      item.codes = participants(room);
      games.set(gameId, item);
      log(item, 'action', '发牌成功 · ' + scriptName, starterId);
    },
    journal(gameId: string, entries: Journal) {
      const item = games.get(gameId);
      // 只更新房间的阶段标签，游戏内容由统一的对局归档保存。
      if (item) for (const { entry, deliveries } of entries) {
        if (deliveries) item.phase = roundLabel(entry.day, entry.phase);
      }
    },
    end(gameId: string, winner?: 'good' | 'evil') {
      const item = games.get(gameId);
      if (!item) return;
      log(item, 'event', winner ? (winner === 'good' ? '善良' : '邪恶') + '获胜' : '对局中断');
      games.delete(gameId);
    },
    shutdown() {
      for (const room of rooms.values()) log(room, 'closed', '服务关闭');
      rooms.clear();
      games.clear();
    },
  };
}
export type ActivityLog = ReturnType<typeof createActivityLog>;

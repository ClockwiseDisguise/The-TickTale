import type { DrawProgress } from './live-storytelling/draw.js';
import { maskTable } from './live-storytelling/handoff.js';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { RandomSource } from '@ticktale/core';
import { createOfficialRegistry } from '@ticktale/characters';
import type { StorySave, StorySaveRepository } from '@ticktale/persistence';
import {
  liveDraftSchema, type LiveDraft, type LiveSaveSummary, type SimulationOperation, type SimulationState,
  type LiveUndoStep, type StoredSimulationOperation,
} from '@ticktale/protocol';
import { SinglePlayerError } from './error.js';
import { gameRound } from '../records/activity-labels.js';
import { isTableActor, tableActorId } from './table-actors.js';

interface Step { at: number; operation: StoredSimulationOperation }
interface StoryData {
  /** 2：步骤中不再保存线上信封 version；旧 format 1 由数据库迁移转换。 */
  format: 2;
  seed: string;
  gameId: string;
  roomId: string;
  players: string[];
  steps: Step[];
  draft?: LiveDraft;
  draw?: DrawProgress;
  /** 旧局的步骤含有额外的爪牙互认确认，回放时沿用旧队列。 */
  physicalWakes?: boolean;
  locked: boolean;
  customName: boolean;
  phase: string;
  seatCount: number;
  scriptName: string | null;
  clock: number;
}

const registry = createOfficialRegistry();
const transient = new Set(['session.get', 'session.journal', 'room.get', 'room.getSetup', 'room.getConfiguration',
  'chat.history', 'chat.typing', 'chat.send', 'grimoire.wait', 'grimoire.open', 'grimoire.close']);

export function requiresSave(operation: SimulationOperation) {
  if (operation.type === 'draw') return !['turn', 'face'].includes(operation.action.kind);
  if (operation.type === 'snapshot' || operation.type === 'reveal' || operation.type === 'nightEyes') return false;
  return !('request' in operation && transient.has(operation.request.type));
}

/** 去掉内嵌请求的线上协议版本；回放 schema 会补上当前版本。 */
function storedOperation(operation: unknown): StoredSimulationOperation {
  if (!operation || typeof operation !== 'object') return operation as StoredSimulationOperation;
  const request = (operation as { request?: unknown }).request;
  if (!request || typeof request !== 'object' || Array.isArray(request) || !('version' in request)) {
    return operation as StoredSimulationOperation;
  }
  const { version: _version, ...rest } = request as Record<string, unknown>;
  return { ...operation, request: rest } as StoredSimulationOperation;
}

function readData(row: StorySave): StoryData {
  const data = row.data as StoryData;
  if (data?.format !== 2 || !Array.isArray(data.steps) || !Array.isArray(data.players)) {
    throw new SinglePlayerError(409, 'invalid-game');
  }
  return data;
}

export function summary(row: StorySave): LiveSaveSummary {
  const { data: _, ...meta } = row;
  const { phase, seatCount, scriptName } = readData(row);
  return { ...meta, phase, seatCount, scriptName };
}

// 操作只在服务端重放。固定随机流及虚拟玩家标识，避免重开时重新抽取结果或错配座位。
export function storyRandom(seed: string): RandomSource {
  let index = 0;
  const next = () => createHash('sha256').update(seed + ':' + index++).digest().readUIntBE(0, 6) / 2 ** 48;
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min));
  return {
    next, int,
    pick<T>(items: readonly T[]) {
      if (!items.length) throw new Error('Empty choice');
      return items[int(0, items.length)]!;
    },
    shuffle<T>(items: readonly T[]) {
      const result = [...items];
      for (let i = result.length - 1; i > 0; i--) {
        const j = int(0, i + 1);
        [result[i], result[j]] = [result[j]!, result[i]!];
      }
      return result;
    },
  };
}

function mapSeats(draft: LiveDraft, state: SimulationState): LiveDraft {
  const room = state.snapshot.room;
  const seatIds = Array.from({ length: room.seatCount }, (_, i) =>
    room.members.find(m => m.seat === i + 1)?.accountId ?? room.seatIds?.[i] ?? `seat-${i + 1}`);
  const remap = (seat: number) => draft.seatIds ? seatIds.indexOf(draft.seatIds[seat - 1]!) + 1 : seat;
  const rolePresets = draft.rolePresets.flatMap(preset => {
    const seat = remap(preset.seat);
    if (!seat || seat > room.seatCount) return [];
    const choices = { ...preset.choices };
    for (const req of registry.get(preset.role)?.setup?.requirements ?? []) {
      if (req.kind !== 'seat' || !choices[req.id]) continue;
      const target = remap(Number(choices[req.id]));
      if (target) choices[req.id] = String(target);
      else delete choices[req.id];
    }
    return [{ ...preset, seat, ...(preset.choices ? { choices } : {}) }];
  });
  return { ...draft, seatCount: room.seatCount, seatIds, rolePresets };
}

export async function writeStory(repository: Pick<StorySaveRepository, 'put'>, owner: string, row: StorySave) {
  const result = await repository.put(owner, row, row.version - 1);
  if (result === 'limit') throw new SinglePlayerError(409, 'room-full');
  if (result !== 'saved') throw new SinglePlayerError(409, 'version-conflict');
}

export class StoryProgress {
  readonly undo: LiveUndoStep[] = [];
  readonly data: StoryData;
  private playerIndex = 0;
  replayAt?: number;
  readonly random: RandomSource;
  constructor(public row: StorySave) {
    this.data = readData(row);
    this.random = storyRandom(this.data.seed);
  }
  static fresh(now: number, from?: StorySave) {
    const data: StoryData = {
      format: 2, gameId: randomUUID(), roomId: String(randomInt(100000, 1000000)), seed: randomUUID(),
      players: [], steps: [], locked: false, customName: false, phase: '准备中', seatCount: 5, scriptName: null, clock: now,
      physicalWakes: true,
    };
    if (from) {
      const source = readData(from);
      data.players = [...source.players];
      // 仅重建排座和昵称。独立的剧本配置不携带旧局的身份或开局选择。
      for (const { operation } of source.steps) {
        if (operation.type === 'rename' && !isTableActor(operation.memberId)) data.steps.push({ at: now, operation });
        if (operation.type !== 'request') continue;
        const { request } = operation;
        // 副本只复用普通排座和公开传奇，不继承旅行者身份、阵营或流放。
        if (request.type === 'room.tableAction' && request.payload.action.kind !== 'fabled') continue;
        if (request.type === 'game.start') {
          const config = request.payload.configuration;
          if (config) data.draft = { ...config, rolePresets: [] };
        }
        if (request.type.startsWith('room.') && 'roomId' in request.payload) {
          const copy = structuredClone(operation);
          if ('roomId' in copy.request.payload) copy.request.payload.roomId = data.roomId;
          data.steps.push({ at: now, operation: copy });
        }
      }
      if (!data.draft && source.draft) data.draft = { ...source.draft, rolePresets: [] };
      if (data.draft) delete data.draft.reservedMinion;
      data.customName = true;
    }
    return new StoryProgress({
      id: randomUUID(), version: 0, createdAt: now, updatedAt: now, finished: false,
      name: from ? [...from.name].slice(0, 12).join('') + ' 副本' : '未命名对局', data,
    });
  }
  playerId() {
    return this.data.players[this.playerIndex++] ??= randomUUID();
  }
  project(state: SimulationState): SimulationState {
    if (state.liveLocked) return state;
    const draw = this.data.draw;
    if (draw?.passing) return {
      ...maskTable(state.hostId, state.snapshot, state.id, state.clockNow),
      liveGrantId: 'pass', liveDraw: {version: this.row.version},
    };
    const game = state.snapshot.game;
    const liveUndo = state.mode === 'live-storytelling' && game && !this.row.finished
      && (game.lifecycle === 'running' || game.lifecycle === 'ready') ? [...this.undo] : undefined;
    const plan = draw?.choice === undefined ? undefined : draw.review?.options[draw.choice];
    const review = plan && draw?.review ? { ...draw.review, options: [plan] } : draw?.review;
    const informed = plan && liveUndo?.some(step => step.label === '进入首夜')
      ? plan.assignments.filter(p => p.role !== 'marionette').map(p => p.seat).sort((a, b) => a - b)
      : draw?.informed;
    return { ...state, liveSave: summary(this.row),
      ...(draw && { liveDraw: { version: this.row.version, review, choice: draw.choice, informed } }),
      ...(liveUndo && { liveUndo }), ...(!game && this.data.draft ? { liveDraft: this.data.draft } : {}) };
  }
  rewind(step: number) {
    if (this.row.finished || !this.undo.some(item => item.step === step)) throw new SinglePlayerError(400, 'invalid-game');
    const branch = new StoryProgress(structuredClone(this.row));
    const removed = branch.data.steps.splice(step);
    const at = removed[0]!.at;
    branch.data.clock = at;
    // 昵称不参与结算，沿用说书人最后修改的名字。入场已经撤销的虚拟身份除外。
    const admitted = new Set(branch.data.steps.flatMap(({ operation }) => {
      if (operation.type !== 'request' || operation.request.type !== 'room.tableAction') return [];
      const { action } = operation.request.payload;
      return action.kind === 'admit' && !action.accountId ? [tableActorId(operation.request.requestId)] : [];
    }));
    for (const { operation } of removed) {
      if (operation.type === 'rename' && (!isTableActor(operation.memberId) || admitted.has(operation.memberId))) {
        branch.data.steps.push({ at, operation });
      }
    }
    return branch;
  }
  checkDraft(draft: LiveDraft, state: SimulationState) {
    if (state.snapshot.game) throw new SinglePlayerError(409, 'game-already-started');
    const mapped = mapSeats(draft, state);
    if (draft.seatCount !== mapped.seatCount || (draft.seatIds && draft.seatIds.some((id, i) => id !== mapped.seatIds?.[i]))) {
      throw new SinglePlayerError(409, 'version-conflict');
    }
    if ((draft.reservedMinion && !draft.script?.roles.includes(draft.reservedMinion)) ||
      new Set(draft.rolePresets.map(p => p.seat)).size !== draft.rolePresets.length ||
      draft.rolePresets.some(p => p.seat > draft.seatCount || !draft.script?.roles.includes(p.role))) {
      throw new SinglePlayerError(400, 'invalid-game-setup');
    }
    this.data.draft = mapped;
  }
  append(operation: SimulationOperation, at: number) {
    this.data.steps.push({ at, operation: storedOperation(operation) });
  }
  record(state: SimulationState, operation: SimulationOperation | undefined, now: number): StorySave {
    const data = this.data;
    if (operation && !['lock', 'unlock', 'prepare', 'draw'].includes(operation.type)) {
      // 展示授权仅对当前运行实例有效，存档只记录说书人已结束展示。
      if ('request' in operation && operation.request.type === 'grimoire.finish') {
        operation = structuredClone(operation);
        if (operation.request.type === 'grimoire.finish') operation.request.payload.grantId = 'current';
      }
      this.append(operation, state.clockNow);
    }
    data.locked = !!state.liveLocked;
    data.clock = state.clockNow;
    const { room, game, setup } = state.snapshot;
    let name = this.row.name;
    let finished = this.row.finished;
    if (!data.locked) {
      if (data.draft && !game) data.draft = mapSeats(liveDraftSchema.parse(data.draft), state);
      if (game) delete data.draft;
      data.seatCount = room.seatCount;
      data.scriptName = (data.draft?.script ?? setup.script)?.name ?? null;
      finished = room.status === 'finished' || game?.lifecycle === 'ended';
      data.phase = finished ? '已结束' : !game ? '准备中' : gameRound(game);
      if (!data.customName && data.scriptName) name = [...data.scriptName.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()].slice(0, 16).join('') || name;
    }
    return { ...this.row, data, name, finished, version: this.row.version + 1, updatedAt: Math.max(now, this.row.updatedAt + 1) };
  }
}

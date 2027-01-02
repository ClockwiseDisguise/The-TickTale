import { applyDraw } from './live-storytelling/draw.js';
import type { StorySaveRepository } from '@ticktale/persistence';
import type { GameInterruptionReason } from '@ticktale/accounts';
import {
  simulationReplayOperationSchema, type AccountProfileDto, type LiveSaveCommand,
  type SimulationMode, type SimulationOperation, type SimulationResponse, type SimulationState, type SnapshotDto,
  type StoredSimulationOperation,
} from '@ticktale/protocol';
import type { Simulation } from './single-player.js';
import { PartialVoteError, SinglePlayerError } from './error.js';
import { requiresSave, StoryProgress, summary, writeStory } from './story-progress.js';
import { canResume, describeStep, isGameStep } from './live-storytelling/history.js';

interface Runtime {
  initialize(owner: AccountProfileDto, mode: SimulationMode, story?: StoryProgress): Promise<Simulation>;
  destroy(sim: Simulation, reason: GameInterruptionReason | 'preserve'): Promise<void>;
  settle(sim: Simulation): Promise<SnapshotDto>;
  snapshot(sim: Simulation): Promise<SimulationState>;
  apply(sim: Simulation, operation: SimulationOperation): Promise<SimulationResponse>;
}
type Slot = { simulations: Map<SimulationMode, Simulation> };
const conflict = () => new SinglePlayerError(409, 'version-conflict');

/** 存档步骤不携带线上信封版本；回放 schema 校验结构并补上当前版本。 */
function parseReplayOperation(operation: StoredSimulationOperation): SimulationOperation {
  try {
    return simulationReplayOperationSchema.parse(operation);
  } catch {
    throw new SinglePlayerError(409, 'invalid-game');
  }
}

/** 调用方按账号排队。先恢复目标并确认写入，再替换原来的运行实例。 */
export function createStoryLibrary(repository: Pick<StorySaveRepository, 'list' | 'put' | 'remove'>, runtime: Runtime, now: () => number, mode: SimulationMode = 'live-storytelling') {
  async function retire(slot: Slot, sim: Simulation, reason: GameInterruptionReason | 'preserve') {
    if (slot.simulations.get(mode) === sim) slot.simulations.delete(mode);
    await runtime.destroy(sim, reason);
  }

  async function applyStep(sim: Simulation, operation: SimulationOperation, index: number, view?: SnapshotDto) {
    const before = mode === 'live-storytelling' && isGameStep(operation) ? view ?? await runtime.settle(sim) : undefined;
    const duplicate = 'request' in operation && sim.receipts.has('request:' + operation.request.requestId);
    const receipts = sim.receipts.size;
    const response = await runtime.apply(sim, operation);
    const repeated = duplicate || (operation.type === 'group' && receipts === sim.receipts.size);
    if (!repeated && before && response.state) {
      const item = describeStep(index, operation, before, response.state.snapshot.game);
      if (item) sim.story!.undo.push(item);
    }
    return { response, repeated };
  }

  async function activate(owner: AccountProfileDto, slot: Slot, story: StoryProgress, touch: boolean, rewind?: SimulationOperation, resetDraw = false) {
    const old = slot.simulations.get(mode);
    story.replayAt = story.row.createdAt;
    const sim = await runtime.initialize(owner, mode, story);
    try {
      if (resetDraw && old) sim.id = old.id;
      if (rewind && old) {
        sim.id = old.id;
        sim.handoff = old.handoff;
        sim.runtime.archive?.beginRewind?.();
      }
      for (const [index, step] of story.data.steps.entries()) {
        story.replayAt = step.at;
        const operation = parseReplayOperation(step.operation);
        if (!requiresSave(operation) || ['lock', 'unlock', 'prepare', 'restart', 'undo', 'draw'].includes(operation.type)) {
          throw new SinglePlayerError(409, 'invalid-game');
        }
        // 恢复期间不会等真实的展示时间。用存档时钟释放前一步的计时结算。
        await sim.runtime.tick();
        const view = await runtime.settle(sim);
        if ('request' in operation && operation.request.type === 'grimoire.finish') {
          const grantId = view.game?.grimoire?.id;
          if (!grantId) throw new SinglePlayerError(409, 'invalid-game');
          operation.request.payload.grantId = grantId;
        }
        await applyStep(sim, operation, index, view);
      }
      // 存档离线期间游戏时钟不走。跨进程不恢复临时展示权限。
      sim.clockNow = story.data.clock;
      sim.startedAt = now();
      if (rewind) {
        story.replayAt = story.data.clock;
        await sim.runtime.tick();
      } else story.replayAt = undefined;
      if (story.data.locked) sim.handoff!.restoreLock();
      const state = await runtime.snapshot(sim);
      const game = state.snapshot.game;
      if (rewind && (!game || game.id !== story.data.gameId || !['ready', 'running'].includes(game.lifecycle) || !canResume(rewind, game))) {
        throw new SinglePlayerError(409, 'invalid-game');
      }
      if (touch) {
        const row = story.record(state, undefined, Math.max(now(), (old?.story?.row.updatedAt ?? 0) + 1));
        await writeStory(repository, owner.id, row);
        story.row = row;
      }
      // 写入成功前保留原实例，写入成功后只允许沿新进度继续。
      slot.simulations.set(mode, sim);
      if (old) await retire(slot, old, rewind ? 'preserve' : old.story!.row.id === story.row.id ? 'restart' : 'save-switch');
      if (rewind) {
        await sim.runtime.archive?.commitRewind?.(story.data.gameId);
        sim.startedAt = now();
        story.replayAt = undefined;
      }
      return story.project(state);
    } catch (error) {
      if (slot.simulations.get(mode) !== sim) await retire(slot, sim, 'preserve');
      else story.replayAt = undefined;
      throw error;
    }
  }

  async function current(owner: AccountProfileDto, slot: Slot, create = false) {
    const active = slot.simulations.get(mode);
    if (active) return active.story!.project(await runtime.snapshot(active));
    const [last] = await repository.list(owner.id, 1);
    if (last) return activate(owner, slot, new StoryProgress(last), false);
    return create ? activate(owner, slot, StoryProgress.fresh(now()), true) : null;
  }

  async function rows(owner: AccountProfileDto, slot: Slot) {
    if (slot.simulations.get(mode)?.story?.data.draw?.passing || slot.simulations.get(mode)?.handoff?.locked) throw new SinglePlayerError(403, 'forbidden');
    const saves = await repository.list(owner.id);
    if (!slot.simulations.has(mode) && saves[0] && (new StoryProgress(saves[0]).data.locked || new StoryProgress(saves[0]).data.draw?.passing)) {
      throw new SinglePlayerError(403, 'forbidden');
    }
    return saves;
  }

  async function manage(owner: AccountProfileDto, slot: Slot, command: LiveSaveCommand) {
    const saves = await rows(owner, slot);
    if (command.type === 'new') return activate(owner, slot, StoryProgress.fresh(now()), true);
    const row = saves.find(save => save.id === command.id);
    if (!row) throw new SinglePlayerError(404, 'room-not-found');
    if (row.version !== command.version) throw conflict();
    const active = slot.simulations.get(mode);
    const selected = active?.story?.row.id === row.id;
    if (command.type === 'copy') return activate(owner, slot, StoryProgress.fresh(now(), row), true);
    if (command.type === 'open') {
      if (selected && active.story?.row.version === row.version) return current(owner, slot);
      return activate(owner, slot, new StoryProgress(row), true);
    }
    if (command.type === 'rename') {
      const story = new StoryProgress(row);
      story.data.customName = true;
      const updated = { ...row, name: command.name, version: row.version + 1 };
      await writeStory(repository, owner.id, updated);
      if (selected && active.story) {
        active.story.data.customName = true;
        active.story.row = { ...updated, data: active.story.data };
      }
    } else {
      if (!await repository.remove(owner.id, row.id, row.version)) throw conflict();
      if (selected) await retire(slot, active, 'save-delete');
    }
    return current(owner, slot);
  }

  async function operate(owner: AccountProfileDto, slot: Slot, sim: Simulation, operation: SimulationOperation) {
    const story = sim.story!;
    let write = requiresSave(operation);
    if ('expectedVersion' in operation && operation.expectedVersion !== undefined && operation.expectedVersion !== story.row.version) {
      throw conflict();
    }
    const draw = story.data.draw;
    if (draw && (draw.passing || (draw.review && draw.choice === undefined))
      && operation.type !== 'snapshot' && operation.type !== 'draw'
      && (draw.passing || !['restart','rename'].includes(operation.type))) throw new SinglePlayerError(403, 'forbidden');
    if (operation.type === 'draw' && operation.action.kind === 'rewind') {
      const game = (await runtime.settle(sim)).game;
      if (!draw?.review || draw.choice === undefined || !game || !['ready','running'].includes(game.lifecycle)
        || story.row.finished) throw new SinglePlayerError(400, 'invalid-game');
      const reset = StoryProgress.fresh(now(), story.row);
      reset.data.draw = {...draw, choice:undefined, informed:[]};
      reset.data.draft = draw.draft;
      reset.row = {...reset.row, id:story.row.id, version:story.row.version, name:story.row.name};
      return {state:await activate(owner,slot,reset,true,undefined,true)};
    }
    if (operation.type === 'restart') {
      const reset = StoryProgress.fresh(now(), operation.keepTable && mode === 'live-storytelling' ? story.row : undefined);
      reset.row = { ...reset.row, id: story.row.id, version: story.row.version };
      return { state: await activate(owner, slot, reset, true) };
    }
    if (operation.type === 'undo') {
      const game = (await runtime.settle(sim)).game;
      // 首夜行动尚在结算时，生命周期仍是 ready。
      if (!game || !['ready', 'running'].includes(game.lifecycle)) throw new SinglePlayerError(400, 'invalid-game');
      const branch = story.rewind(operation.step);
      const target = parseReplayOperation(story.data.steps[operation.step]!.operation);
      return { state: await activate(owner, slot, branch, true, target) };
    }
    const stepCount = story.data.steps.length;
    let response: SimulationResponse;
    try {
      const result = operation.type === 'draw'
        ? {response:await applyDraw(sim, operation.action, runtime), repeated:false}
        : await applyStep(sim, operation, story.data.steps.length);
      response = result.response;
      if (result.repeated) write = false;
    } catch (error) {
      if (operation.type === 'draw') {
        // 发牌可能已改名或启动引擎。写盘前失败时丢弃未提交的运行状态。
        if (story.data.steps.length !== stepCount) await retire(slot, sim, 'preserve');
        throw error;
      }
      if (!(error instanceof PartialVoteError)) throw error;
      // 失败批次不进入回放日志。恢复同一局、同一交接状态，让说书人能原地改票重试。
      sim.recoveringVote = true;
      await retire(slot, sim, 'preserve');
      await activate(owner, slot, new StoryProgress(structuredClone(story.row)), false);
      const restored = slot.simulations.get(mode)!;
      restored.id = sim.id;
      restored.handoff = sim.handoff;
      throw error.cause;
    }
    const state = response.state!;
    if (write) {
      try {
        const next = story.record(state, operation, now());
        await writeStory(repository, owner.id, next);
        story.row = next;
      } catch (error) {
        // 不能继续在未落盘的分支上接受写入。重连会从上一次成功存档恢复。
        await retire(slot, sim, 'error');
        throw error;
      }
    }
    return { ...response, state: story.project(state) };
  }
  return { current, manage, operate, list: async (owner: AccountProfileDto, slot: Slot) => (await rows(owner, slot)).map(summary) };
}

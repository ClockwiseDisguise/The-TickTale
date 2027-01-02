import { randomBytes, randomUUID } from 'node:crypto';
import type { GameInterruptionReason } from '@ticktale/accounts';
import type { Application, OperationFailure } from '@ticktale/communication';
import {
  PROTOCOL_VERSION, clientRequestSchema, simulationCreateSchema, simulationOperationSchema,
  type AccountProfileDto, type ClientRequest, type SimulationOperation,
  type SimulationMode, type SimulationResponse, type SimulationState, type SnapshotDto,
} from '@ticktale/protocol';
import { SinglePlayerError } from './error.js';
import { createInMemoryStorySaveRepository, type StorySaveRepository } from '@ticktale/persistence';
import type { RandomSource } from '@ticktale/core';
import type { LiveSaveCommand } from '@ticktale/protocol';
import type { StoryProgress } from './story-progress.js';
import { isManualOperation, isMoveOperation, phaseLabel } from '../records/activity-labels.js';
import { createStoryLibrary } from './story-library.js';
import { createNightObservation } from './night-observation.js';
import { createLiveActions } from './live-storytelling/index.js';
import { createHandoff, type Handoff } from './live-storytelling/handoff.js';
import { applyTableAction, isTableActor } from './table-actors.js';

export interface SinglePlayerRuntime {
  application: Application;
  archive?: {
    beginRewind?(): void;
    commitRewind?(id: string): void | Promise<void>;
    progress(id: string, phase: string, manual?: boolean): Promise<void> | undefined;
    setDisposalReason?(reason: GameInterruptionReason | 'preserve'): void;
  };
  tick(): void | Promise<void>;
  dispose(): void | Promise<void>;
}
export { SinglePlayerError } from './error.js';
export interface Simulation {
  id: string;
  mode: SimulationMode;
  hostId: string;
  roomId: string;
  roomKey: string;
  clockNow: number;
  startedAt: number;
  profiles: Map<string, AccountProfileDto>;
  names: Map<string, string>;
  receipts: Map<string, string>;
  handoff?: Handoff;
  story?: StoryProgress;
  recoveringVote?: boolean;
  runtime: SinglePlayerRuntime;
  observation: ReturnType<typeof createNightObservation>;
  seenSeats: Set<string>;
  reusable: Set<string>;
  unsubscribeFailure: () => void;
  failure?: OperationFailure;
}
interface OwnerSlot {
  tail: Promise<void>;
  simulations: Map<SimulationMode, Simulation>;
}

const blockedRequests = new Set<ClientRequest['type']>([
  'room.create', 'room.list', 'room.mine', 'room.join', 'room.leave', 'room.close', 'room.abort', 'room.rename', 'room.setKey',
  'room.kick', 'room.ban', 'room.unban', 'room.transferHost', 'room.transferStoryteller',
  'room.chooseStoryteller',
]);

export function createSinglePlayerService(options: {
  createRuntime: (now: () => number, options: { manualProgression: true; recordingNow: () => number; simulationOwner: Pick<AccountProfileDto, 'id' | 'displayName'>;
    random?: RandomSource;
    savedSimulation?: { roomId: string; gameId: string; restoring(): boolean };
    liveStorytelling?: { physicalWakes?: boolean; memberName(id: string): string | undefined } }) => SinglePlayerRuntime;
  storySaves?: Pick<StorySaveRepository, 'list' | 'put' | 'remove'> & Partial<Pick<StorySaveRepository, 'claimDemoHint'>>;
  guestMode?: SimulationMode;
  guestSession?(gameId: string): { id: string; handoff?: Handoff };
  onAction?(id: string, username: string): void;
  /** Omit for a deterministic manual clock; live runtimes must also enable their tick interval. */
  now?: () => number;
  verifyOwner?: (id: string, password: string) => Promise<boolean>;
}) {
  const liveActions = createLiveActions({ read, settle, send, actor, clock, snapshot });
  const owners = new Map<string, OwnerSlot>();
  const runtimes = new Set<SinglePlayerRuntime>();
  let disposed = false;
  let closing: Promise<void> | undefined;
  const retiring = new Map<SinglePlayerRuntime, Promise<void>>();
  function clock(sim: Simulation) {
    return sim.story?.replayAt ?? sim.clockNow + (options.now ? options.now() - sim.startedAt : 0);
  }
  function assertOpen() {
    if (disposed) throw new SinglePlayerError(503, 'invalid-game');
  }
  function queue<T>(owner: AccountProfileDto, action: (slot: OwnerSlot) => Promise<T>): Promise<T> {
    if (!owner?.id) return Promise.reject(new SinglePlayerError(401, 'unauthenticated'));
    if (disposed) return Promise.reject(new SinglePlayerError(503, 'invalid-game'));
    let slot = owners.get(owner.id);
    if (!slot) {
      slot = { tail: Promise.resolve(), simulations: new Map() };
      owners.set(owner.id, slot);
    }
    const current = slot;
    const task = current.tail.then(() => {
      assertOpen();
      return action(current);
    });
    current.tail = task.then(() => undefined, () => undefined);
    return task;
  }
  function profile(sim: Simulation, name: string, id = sim.story?.playerId() ?? randomUUID()): AccountProfileDto {
    const actor: AccountProfileDto = {
      id, username: `sim_${id.replaceAll('-', '').slice(0, 24)}`, displayName: name,
      email: `${id}@simulation.invalid`, avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, createdAt: clock(sim), recordsVisibility: 'private', tutorialSeen: true, role: 'user',
    };
    sim.profiles.set(id, actor);
    return actor;
  }
  async function send(sim: Simulation, actor: AccountProfileDto, type: ClientRequest['type'], payload: unknown) {
    assertOpen();
    const command = clientRequestSchema.parse({
      version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type, payload,
    });
    const result = await sim.runtime.application.request(actor, command).catch(error => {
      assertOpen();
      throw error;
    });
    assertOpen();
    return result;
  }
  function release(runtime: SinglePlayerRuntime) {
    const existing = retiring.get(runtime);
    if (existing) return existing;
    if (!runtimes.has(runtime)) return Promise.resolve();
    const done = Promise.resolve().then(() => runtime.dispose()).then(() => {
      runtimes.delete(runtime);
      retiring.delete(runtime);
    });
    retiring.set(runtime, done);
    return done;
  }
  function destroy(sim: Simulation, reason: GameInterruptionReason | 'preserve' = 'error') {
    sim.runtime.archive?.setDisposalReason?.(reason);
    sim.unsubscribeFailure();
    return release(sim.runtime);
  }
  function checkFailure(sim: Simulation) {
    if (!sim.failure) return;
    const failure = sim.failure;
    sim.failure = undefined;
    sim.receipts.delete(`request:${failure.requestId}`);
    throw new SinglePlayerError(failure.error.code === 'internal-error' ? 500 : 400, failure.error.code);
  }
  function actor(sim: Simulation, id = sim.hostId): AccountProfileDto {
    const found = sim.profiles.get(id);
    if (!found) throw new SinglePlayerError(403, 'forbidden');
    return found;
  }
  async function read(sim: Simulation, actorId = sim.hostId): Promise<SnapshotDto> {
    assertOpen();
    checkFailure(sim);
    const view = await sim.runtime.application.snapshot(actor(sim, actorId), sim.roomId);
    assertOpen();
    checkFailure(sim);
    return view;
  }
  function progression(sim: Simulation, view: SnapshotDto) {
    const game = view.game;
    if (!game?.manualProgression || game.lifecycle === 'ended' || game.lifecycle === 'failed' || game.storytellerControl?.status === 'failed'
      || game.pendingDeclarationReview || game.pendingDeclaration) return;
    const vote = game.voting;
    if (vote && vote.cursor < vote.order.length && !(sim.mode === 'live-storytelling' && game.decisions.length)) return {
      task: { id: `progress:${vote.id}:${vote.cursor}`, actorId: sim.hostId, label: `确认 ${vote.order[vote.cursor]} 号投票并推进`, panel: 'vote' as const, action: 'progress' as const },
      type: 'vote.advance' as const, payload: { roomId: sim.roomId, voteId: vote.id },
    };
    if (game.busy || game.decisions.length || game.grimoire) return;
    const next = game.lifecycle === 'ready' ? { type: 'enterNight', label: '进入首夜' } as const
      : game.phase === 'night' ? { type: 'enterDay', label: '确认结算，进入白天' } as const
      : ({
        chat: { type: 'nominations', label: '结束公聊，进入提名' },
        nominations: { type: 'endNominations', label: '结束提名，进入处决裁定' },
        debate: { type: 'startVote', label: '结束对话，进入投票' },
        execution: { type: 'execute', label: '结算今日处决' },
        complete: { type: 'enterNight', label: '进入夜晚' },
      } as const)[game.dayStage as 'chat' | 'nominations' | 'debate' | 'execution' | 'complete'];
    if (!next) return;
    return {
      task: { id: `progress:${game.id}:${game.dayNumber}:${game.phase}:${game.lifecycle}:${game.dayStage}:${game.nominations.length}:${game.pendingNomination?.nominator ?? ''}:${game.pendingNomination?.nominee ?? ''}`, actorId: sim.hostId, label: next.label, panel: 'decisions' as const, action: 'progress' as const },
      type: 'game.command' as const, payload: { roomId: sim.roomId, command: { type: next.type } },
    };
  }
  async function settle(sim: Simulation, actorId = sim.hostId): Promise<SnapshotDto> {
    let view = await read(sim, actorId);
    // Writers may finish in microtasks after the application acknowledges admission.
    // Stop at an interaction so manual decisions never hold the owner's queue open.
    for (let attempt = 0; attempt < 32; attempt++) {
      const game = view.game;
      if (!game?.busy || game.decisions.some(decision => sim.mode !== 'live-storytelling' || decision.canAnswer)
        || game.pendingDeclarationReview || game.grimoire
        || (game.voting && !(sim.mode === 'live-storytelling' && game.declarationReviewDetails)
          && game.voting.cursor < game.voting.order.length && (game.manualProgression || game.voting.deadline > clock(sim)))) return view;
      await new Promise<void>(resolve => setImmediate(resolve));
      view = await read(sim, actorId);
    }
    return view;
  }
  async function snapshot(sim: Simulation, actorId = sim.hostId, eyes?: { night: number; open: boolean }): Promise<SimulationState> {
    actor(sim, actorId);
    const hostView = await settle(sim);
    if (sim.handoff?.locked) return sim.handoff.mask(hostView, sim.id, clock(sim));
    const view = actorId === sim.hostId ? hostView : await read(sim, actorId);
    const memberAt = (seat: number) => hostView.room.members.find(member => member.seat === seat);
    const label = (id: string, text: string) => `${sim.names.get(id) ?? actor(sim, id).displayName} · ${text}`.slice(0, 200);
    const live = sim.mode === 'live-storytelling';
    const liveDay = live ? await liveActions.day(sim, view) : undefined;
    const decisions = hostView.game?.decisions ?? [];
    const tasks: SimulationState['tasks'] = decisions.map(decision => {
      const actorSeat = decision.actorSeat ?? decision.ownerSeat;
      const role = hostView.game?.players.find(player => player.seat === actorSeat)?.role;
      const identity = role === 'drunk' ? '酒鬼' : role === 'marionette' ? '提线木偶' : undefined;
      const ownerId = decision.ownerSeat === undefined || decision.delegated ? sim.hostId
        : memberAt(decision.ownerSeat)?.accountId ?? sim.hostId;
      return {
        id: decision.id,
        actorId: live ? sim.hostId : ownerId,
        label: label(ownerId, identity && actorSeat && ownerId === sim.hostId && actorId === sim.hostId
          ? `${actorSeat}号${identity} · ${decision.prompt}` : decision.prompt),
        panel: live || ownerId === sim.hostId ? 'decisions' : 'role',
      };
    });
    const review = hostView.game?.pendingDeclarationReview;
    if (review) tasks.unshift({
      id: `declaration-review-${review.actor}-${review.id}`,
      actorId: sim.hostId,
      label: label(sim.hostId, '审核公开声明'),
      panel: 'decisions',
    });
    const voting = hostView.game?.voting;
    const votingSeat = voting?.order[voting.cursor];
    const voter = votingSeat === undefined ? undefined : memberAt(votingSeat);
    if (voting && voter && !live) tasks.push({
      id: `vote-${voting.id}-${voting.cursor}`,
      actorId: voter.accountId,
      label: label(voter.accountId, '确认本次投票选择'),
      panel: 'vote',
    });
    const grimoire = hostView.game?.grimoire;
    const grimoireOwner = grimoire?.id ? memberAt(grimoire.actorSeat) : undefined;
    if (grimoire?.id && grimoireOwner) tasks.push({
      id: `grimoire-${grimoire.id}`,
      actorId: live ? sim.hostId : grimoireOwner.accountId,
      label: label(grimoireOwner.accountId, grimoire.state === 'viewing' ? '完成本次魔典查看' : '查看已授权魔典'),
      panel: live ? 'decisions' : 'role',
    });
    const progress = progression(sim, hostView);
    if (progress) tasks.push(progress.task);
    const observation = sim.observation.update(hostView.game, live, view.game?.self?.seat, eyes);
    // The simulator still needs a way to switch actors, even with the observer's eyes shut.
    const night = view.game?.operation === 'enterNight' || view.game?.phase === 'night';
    if (observation.nightObservation || (!live && night && view.game?.self?.role === 'wraith')) {
      for (const task of tasks) {
        if (task.action || task.actorId === actorId) continue;
        task.label = '切换到当前行动';
        task.hideActor = true;
      }
    }
    return {
      id: sim.id, mode: sim.mode, hostId: sim.hostId, clockNow: clock(sim),
      ...observation,
      actors: view.room.members.map(member => ({
        id: member.accountId, name: member.displayName, seat: member.seat,
        storyteller: view.room.storyteller.kind === 'human' && member.accountId === view.room.storyteller.accountId,
      })),
      snapshot: view, tasks, ...(liveDay ? { liveDay } : {}),
      ...(sim.handoff ? { liveLocked: false, livePinSet: sim.handoff.pinSet } : {}),
    };
  }
  async function fillNewSeats(sim: Simulation, before?: SnapshotDto['room']) {
    const view = await settle(sim);
    if (view.room.status !== 'lobby') return;
    if (before) for (const member of view.room.members) {
      if (member.seat === null && before.members.find(old => old.accountId === member.accountId)?.seat != null) {
        sim.reusable.add(member.accountId);
      }
    }
    const seatIds = view.room.seatIds ?? Array.from({ length: view.room.seatCount }, (_, index) => `seat-${index + 1}`);
    for (const [index, seatId] of seatIds.entries()) {
      if (sim.seenSeats.has(seatId)) continue;
      const seat = index + 1;
      if (!view.room.members.some(member => member.seat === seat)) {
        const reusableId = [...sim.reusable].find(id => view.room.members.some(member => member.accountId === id && member.seat === null));
        const player = reusableId ? actor(sim, reusableId)
          : profile(sim, `玩家 ${[...sim.profiles.keys()].filter(id => !isTableActor(id)).length}`);
        if (reusableId) sim.reusable.delete(reusableId);
        else await send(sim, player, 'room.join', { roomId: sim.roomId, roomKey: sim.roomKey });
        await send(sim, player, 'room.sit', { roomId: sim.roomId, seat });
      }
      sim.seenSeats.add(seatId);
    }
  }
  async function initialize(owner: AccountProfileDto, mode: SimulationMode, story?: StoryProgress): Promise<Simulation> {
    const recordingNow = options.now ?? Date.now;
    const startedAt = recordingNow();
    const sim: Simulation = {
      observation: createNightObservation(),
      id: randomUUID(), mode, story, hostId: '', roomId: '', roomKey: randomBytes(12).toString('base64url'), clockNow: startedAt, startedAt,
      profiles: new Map(), names: new Map(), receipts: new Map(), seenSeats: new Set(), reusable: new Set(), runtime: undefined!, unsubscribeFailure: () => undefined,
    };
    if (story && options.guestSession) Object.assign(sim, options.guestSession(story.data.gameId));
    else if (mode === 'live-storytelling') sim.handoff = createHandoff(owner.id, recordingNow, options.verifyOwner);
    sim.runtime = options.createRuntime(() => clock(sim), { recordingNow, manualProgression: true, simulationOwner: { id: owner.id, displayName: owner.displayName },
      ...(story && {
        random: story.random,
        savedSimulation: { roomId: story.data.roomId, gameId: story.data.gameId,
          restoring: () => sim.recoveringVote === true || story.replayAt !== undefined },
        ...(mode === 'live-storytelling' && { liveStorytelling: {
          physicalWakes: story.data.physicalWakes,
          memberName: (id: string) => sim.names.get(id) ?? sim.profiles.get(id)?.displayName,
        } }),
      }) });
    runtimes.add(sim.runtime);
    try {
      sim.unsubscribeFailure = sim.runtime.application.subscribeFailures(failure => {
        if (!disposed && failure.roomId === sim.roomId && sim.profiles.has(failure.actorId)) sim.failure = failure;
      });
      const host = { ...owner, displayName: '说书人' };
      sim.profiles.set(host.id, host);
      sim.hostId = host.id;
      const room = await send(sim, host, 'room.create', { title: mode === 'live-storytelling' ? '线下说书' : '单人模拟', roomKey: sim.roomKey, seatCount: 5, memberLimit: 64 }) as SnapshotDto['room'];
      sim.roomId = room.id;
      await send(sim, host, 'room.chooseStoryteller', { roomId: room.id, kind: 'human' });
      if (mode === 'live-storytelling') await send(sim, host, 'room.setRoutineConfirmation', { roomId: room.id, confirmRoutineActions: false });
      await fillNewSeats(sim);
      return sim;
    } catch (error) {
      await destroy(sim);
      throw error;
    }
  }
  async function apply(sim: Simulation, operation: SimulationOperation): Promise<SimulationResponse> {
    const live = sim.mode === 'live-storytelling';
    liveActions.authorize(sim, operation);
    if (operation.type === 'lock' || operation.type === 'unlock') {
      if (!sim.handoff) throw new SinglePlayerError(403, 'forbidden');
      await sim.handoff.change(operation);
      return { state: await snapshot(sim) };
    }
    if (operation.type === 'rename' || operation.type === 'group' || operation.type === 'reveal' || operation.type === 'finishVote') {
      return liveActions.record(sim, operation);
    }
    if (operation.type === 'restart' || operation.type === 'draw' || operation.type === 'undo') throw new SinglePlayerError(400, 'invalid-request');
    if (operation.type === 'prepare') {
      if (!sim.story) throw new SinglePlayerError(403, 'forbidden');
      const state = await snapshot(sim);
      sim.story.checkDraft(operation.draft, state);
      return { state };
    }
    if (operation.type === 'snapshot') return { state: await snapshot(sim, operation.actorId) };
    if (operation.type === 'nightEyes') {
      if (live) throw new SinglePlayerError(403, 'forbidden');
      return { state: await snapshot(sim, operation.actorId, operation) };
    }
    if (operation.type === 'progress') {
      actor(sim, operation.actorId);
      const progress = progression(sim, await settle(sim));
      if (!progress || progress.task.id !== operation.taskId) throw new SinglePlayerError(400, 'invalid-game');
      await send(sim, actor(sim), progress.type, progress.payload);
      return { state: await snapshot(sim, operation.actorId) };
    }
    if (operation.type === 'advance') {
      if ((live || options.guestMode) && options.now) throw new SinglePlayerError(403, 'forbidden');
      actor(sim, operation.actorId);
      for (let second = 0; second < operation.seconds; second++) {
        assertOpen();
        sim.clockNow += 1000;
        await sim.runtime.tick();
        await settle(sim);
      }
      return { state: await snapshot(sim, operation.actorId) };
    }
    const actorId = operation.type === 'act' ? sim.hostId : operation.actorId;
    const command = operation.request;
    if (blockedRequests.has(command.type) || !('roomId' in command.payload) || command.payload.roomId !== sim.roomId) {
      throw new SinglePlayerError(403, 'forbidden');
    }
    const access = live ? await liveActions.admit(sim, operation) : undefined;
    if (access?.replay) return { state: await snapshot(sim), result: { accepted: true } };
    const requester = access?.requester ?? actor(sim, actorId);
    const targets = command.payload as Record<string, unknown>;
    for (const key of ['targetId', 'peerAccountId']) if (key in targets) actor(sim, targets[key] as string);
    const before = command.type === 'room.removeSeat' || command.type === 'room.setSeatCount' ? (await read(sim)).room : undefined;
    const result = command.type === 'room.tableAction'
      ? await applyTableAction(sim, requester, command, (name, id) => profile(sim, name, id))
      : await sim.runtime.application.request(requester, command);
    assertOpen();
    if (live && operation.type === 'act' && operation.recordBluff) await liveActions.recordBluff(sim, operation);
    access?.accept();
    if (command.type === 'room.sit' || command.type === 'room.stand') sim.reusable.delete(requester.id);
    if (command.type === 'room.assignSeat' || command.type === 'room.removeFromSeat') sim.reusable.delete(command.payload.targetId);
    if (command.type === 'room.addSeat' || command.type === 'room.removeSeat' || command.type === 'room.setSeatCount') await fillNewSeats(sim, before);
    return { state: await snapshot(sim, actorId), result };
  }

  const storySaves = options.storySaves ?? createInMemoryStorySaveRepository();
  const library = createStoryLibrary(storySaves,
    { initialize, destroy, snapshot, settle, apply }, options.now ?? Date.now, options.guestMode);
  return {
    async claimDemoHint(owner: AccountProfileDto) {
      return storySaves.claimDemoHint?.(owner.id) ?? false;
    },
    listSaves(owner: AccountProfileDto) {
      return queue(owner, slot => library.list(owner, slot));
    },
    manageSave(owner: AccountProfileDto, command: LiveSaveCommand): Promise<SimulationResponse> {
      return queue(owner, async slot => {
        const state = await library.manage(owner, slot, command);
        return { state };
      });
    },
    mine(owner: AccountProfileDto, mode: SimulationMode = 'manual'): Promise<SimulationResponse> {
      return queue(owner, async slot => {
        if (mode === 'live-storytelling') return { state: await library.current(owner, slot) };
        const sim = slot.simulations.get(mode);
        return { state: sim ? await snapshot(sim) : null };
      });
    },
    create(owner: AccountProfileDto, input: { mode?: SimulationMode } = {}): Promise<SimulationResponse> {
      return queue(owner, async slot => {
        const parsed = simulationCreateSchema.safeParse(input);
        if (!parsed.success) throw new SinglePlayerError(400, 'invalid-request');
        const mode = parsed.data.mode;
        if (options.guestMode && mode !== options.guestMode) throw new SinglePlayerError(403, 'forbidden');
        if (mode === 'live-storytelling' || options.guestMode) {
          const state = await library.current(owner, slot, true);
          return { state };
        }
        const sim = slot.simulations.get(mode) ?? await initialize(owner, mode);
        slot.simulations.set(mode, sim);
        return { state: await snapshot(sim) };
      });
    },
    operate(owner: AccountProfileDto, id: string, input: SimulationOperation): Promise<SimulationResponse> { return queue(owner, async slot => {
      const sim = [...slot.simulations.values()].find(sim => sim.id === id);
      if (!sim || sim.id !== id) {
        const foreign = [...owners.entries()].some(([ownerId, entry]) => ownerId !== owner.id && [...entry.simulations.values()].some(sim => sim.id === id));
        throw new SinglePlayerError(foreign ? 403 : 404, foreign ? 'forbidden' : 'room-not-found');
      }
      const parsed = simulationOperationSchema.safeParse(input);
      if (!parsed.success) throw new SinglePlayerError(400, 'invalid-request');
      const operation = parsed.data;
      liveActions.authorize(sim, operation);
      if (sim.story) {
        if (!isManualOperation(operation)) return library.operate(owner, slot, sim, operation);
        const replay = 'request' in operation && sim.receipts.has('request:' + operation.request.requestId);
        const previousReceipts = sim.receipts.size;
        const response = await library.operate(owner, slot, sim, operation);
        const repeated = replay || (operation.type === 'group' && previousReceipts === sim.receipts.size);
        if (!repeated && response.state) {
          const game = response.state.snapshot.game;
          const active = slot.simulations.get(sim.mode)!;
          if (game) await active.runtime.archive?.progress(game.id, phaseLabel(response.state, active.story!.data.phase),
            isMoveOperation(operation) && !active.failure);
          if (!active.failure) options.onAction?.(owner.id, owner.username);
        }
        return response;
      }
      if (operation.type === 'restart') {
        const replacement = await initialize(owner, sim.mode);
        slot.simulations.set(sim.mode, replacement);
        await destroy(sim, 'restart');
        return { state: await snapshot(replacement) };
      }
      const response = await apply(sim, operation);
      const game = response.state?.snapshot.game;
      if (game && response.state && isMoveOperation(operation) && !sim.failure) {
        await sim.runtime.archive?.progress(game.id, phaseLabel(response.state, ''), true);
      }
      return response;
    }); },
    dispose(reason: GameInterruptionReason | 'preserve' = 'server-restart') {
      disposed = true;
      return closing ??= (async () => {
        for (const runtime of runtimes) runtime.archive?.setDisposalReason?.(reason);
        const results = await Promise.allSettled([...runtimes].map(release));
        await Promise.all([...owners.values()].map(slot => slot.tail));
        owners.clear();
        const errors = results.flatMap(row => row.status === 'rejected' ? [row.reason] : []);
        if (errors.length) throw new AggregateError(errors, 'single player cleanup failed');
      })();
    },
  };
}

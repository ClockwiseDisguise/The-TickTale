import { randomUUID } from 'node:crypto';
import type { Application, OperationFailure } from '@ticktale/communication';
import {
  PROTOCOL_VERSION, clientRequestSchema, simulationOperationSchema,
  type AccountProfileDto, type ApiErrorCode, type ClientRequest, type SimulationOperation,
  type SimulationResponse, type SimulationState, type SnapshotDto,
} from '@ticktale/protocol';

export interface SinglePlayerRuntime {
  application: Application;
  tick(): void;
  dispose(): void;
}
export class SinglePlayerError extends Error {
  constructor(readonly status: number, readonly code: ApiErrorCode) {
    super(code);
  }
}
interface Simulation {
  id: string;
  hostId: string;
  roomId: string;
  roomKey: string;
  clockNow: number;
  startedAt: number;
  profiles: Map<string, AccountProfileDto>;
  runtime: SinglePlayerRuntime;
  seenSeats: Set<string>;
  reusable: Set<string>;
  unsubscribeFailure: () => void;
  failure?: OperationFailure;
}
interface OwnerSlot {
  tail: Promise<void>;
  simulation?: Simulation;
}

const blockedRequests = new Set<ClientRequest['type']>([
  'room.create', 'room.list', 'room.mine', 'room.join', 'room.leave', 'room.close',
  'room.kick', 'room.ban', 'room.unban', 'room.transferHost', 'room.transferStoryteller',
]);

export function createSinglePlayerService(options: {
  createRuntime: (now: () => number) => SinglePlayerRuntime;
  /** Omit for a deterministic manual clock; live runtimes must also enable their tick interval. */
  now?: () => number;
}) {
  const owners = new Map<string, OwnerSlot>();
  const runtimes = new Set<SinglePlayerRuntime>();
  let disposed = false;
  function clock(sim: Simulation) {
    return sim.clockNow + (options.now ? options.now() - sim.startedAt : 0);
  }
  function assertOpen() {
    if (disposed) throw new SinglePlayerError(503, 'invalid-game');
  }
  function queue<T>(owner: AccountProfileDto, action: (slot: OwnerSlot) => Promise<T>): Promise<T> {
    if (!owner?.id) return Promise.reject(new SinglePlayerError(401, 'unauthenticated'));
    if (disposed) return Promise.reject(new SinglePlayerError(503, 'invalid-game'));
    let slot = owners.get(owner.id);
    if (!slot) {
      slot = { tail: Promise.resolve() };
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
  function profile(sim: Simulation, name: string): AccountProfileDto {
    const id = randomUUID();
    const actor: AccountProfileDto = {
      id, username: `sim_${id.replaceAll('-', '').slice(0, 24)}`, displayName: name,
      email: `${id}@simulation.invalid`, avatar: null, createdAt: clock(sim), recordsVisibility: 'private', role: 'user',
    };
    sim.profiles.set(id, actor);
    return actor;
  }
  async function send(sim: Simulation, actor: AccountProfileDto, type: ClientRequest['type'], payload: unknown) {
    assertOpen();
    const command = clientRequestSchema.parse({
      version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type, payload,
    });
    const result = await sim.runtime.application.request(actor, command);
    assertOpen();
    return result;
  }
  function destroy(sim: Simulation) {
    sim.unsubscribeFailure();
    if (runtimes.delete(sim.runtime)) sim.runtime.dispose();
  }
  function checkFailure(sim: Simulation) {
    if (!sim.failure) return;
    const failure = sim.failure;
    sim.failure = undefined;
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
  async function settle(sim: Simulation, actorId = sim.hostId): Promise<SnapshotDto> {
    let view = await read(sim, actorId);
    // Writers may finish in microtasks after the application acknowledges admission.
    // Stop at an interaction so manual decisions never hold the owner's queue open.
    for (let attempt = 0; attempt < 32; attempt++) {
      const game = view.game;
      if (!game?.busy || game.decisions.length > 0 || game.pendingDeclarationReview || game.grimoire || (game.voting && game.voting.deadline > clock(sim))) return view;
      await new Promise<void>(resolve => setImmediate(resolve));
      view = await read(sim, actorId);
    }
    return view;
  }
  async function snapshot(sim: Simulation, actorId = sim.hostId): Promise<SimulationState> {
    actor(sim, actorId);
    const hostView = await settle(sim);
    const view = actorId === sim.hostId ? hostView : await read(sim, actorId);
    const memberAt = (seat: number) => hostView.room.members.find(member => member.seat === seat);
    const label = (id: string, text: string) => `${actor(sim, id).displayName} · ${text}`.slice(0, 200);
    const tasks: SimulationState['tasks'] = (hostView.game?.decisions ?? []).map(decision => {
      const ownerId = decision.ownerSeat === undefined || decision.delegated ? sim.hostId
        : memberAt(decision.ownerSeat)?.accountId ?? sim.hostId;
      return {
        id: decision.id,
        actorId: ownerId,
        label: label(ownerId, decision.prompt),
        panel: ownerId === sim.hostId ? 'decisions' : 'role',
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
    if (voting && voter) tasks.push({
      id: `vote-${voting.id}-${voting.cursor}`,
      actorId: voter.accountId,
      label: label(voter.accountId, '确认本次投票选择'),
      panel: 'vote',
    });
    const grimoire = hostView.game?.grimoire;
    const grimoireOwner = grimoire?.id ? memberAt(grimoire.actorSeat) : undefined;
    if (grimoire?.id && grimoireOwner) tasks.push({
      id: `grimoire-${grimoire.id}`,
      actorId: grimoireOwner.accountId,
      label: label(grimoireOwner.accountId, grimoire.state === 'viewing' ? '完成本次魔典查看' : '查看已授权魔典'),
      panel: 'role',
    });
    return {
      id: sim.id, hostId: sim.hostId, clockNow: clock(sim),
      actors: view.room.members.map(member => ({
        id: member.accountId, name: member.displayName, seat: member.seat,
        storyteller: view.room.storyteller.kind === 'human' && member.accountId === view.room.storyteller.accountId,
      })),
      snapshot: view, tasks,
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
        const player = reusableId ? actor(sim, reusableId) : profile(sim, `玩家 ${sim.profiles.size}`);
        if (reusableId) sim.reusable.delete(reusableId);
        else await send(sim, player, 'room.join', { roomId: sim.roomId, roomKey: sim.roomKey });
        await send(sim, player, 'room.sit', { roomId: sim.roomId, seat });
      }
      sim.seenSeats.add(seatId);
    }
  }
  async function initialize(): Promise<Simulation> {
    const startedAt = options.now?.() ?? Date.now();
    const sim: Simulation = {
      id: randomUUID(), hostId: '', roomId: '', roomKey: randomUUID().slice(0, 16), clockNow: startedAt, startedAt,
      profiles: new Map(), seenSeats: new Set(), reusable: new Set(), runtime: undefined!, unsubscribeFailure: () => undefined,
    };
    sim.runtime = options.createRuntime(() => clock(sim));
    runtimes.add(sim.runtime);
    try {
      sim.unsubscribeFailure = sim.runtime.application.subscribeFailures(failure => {
        if (!disposed && failure.roomId === sim.roomId && sim.profiles.has(failure.actorId)) sim.failure = failure;
      });
      const host = profile(sim, '说书人');
      sim.hostId = host.id;
      const room = await send(sim, host, 'room.create', { title: '单人模拟', roomKey: sim.roomKey, seatCount: 5, memberLimit: 64 }) as SnapshotDto['room'];
      sim.roomId = room.id;
      await send(sim, host, 'room.chooseStoryteller', { roomId: room.id, kind: 'human' });
      await fillNewSeats(sim);
      return sim;
    } catch (error) {
      destroy(sim);
      throw error;
    }
  }
  return {
    mine(owner: AccountProfileDto): Promise<SimulationResponse> {
      return queue(owner, async slot => ({ state: slot.simulation ? await snapshot(slot.simulation) : null }));
    },
    create(owner: AccountProfileDto): Promise<SimulationResponse> {
      return queue(owner, async slot => {
        slot.simulation ??= await initialize();
        return { state: await snapshot(slot.simulation) };
      });
    },
    operate(owner: AccountProfileDto, id: string, input: SimulationOperation): Promise<SimulationResponse> { return queue(owner, async slot => {
      const sim = slot.simulation;
      if (!sim || sim.id !== id) {
        const foreign = [...owners.entries()].some(([ownerId, entry]) => ownerId !== owner.id && entry.simulation?.id === id);
        throw new SinglePlayerError(foreign ? 403 : 404, foreign ? 'forbidden' : 'room-not-found');
      }
      const parsed = simulationOperationSchema.safeParse(input);
      if (!parsed.success) throw new SinglePlayerError(400, 'invalid-request');
      const operation = parsed.data;
      if (operation.type === 'restart') {
        slot.simulation = undefined;
        destroy(sim);
        slot.simulation = await initialize();
        return { state: await snapshot(slot.simulation) };
      }
      if (operation.type === 'snapshot') return { state: await snapshot(sim, operation.actorId) };
      if (operation.type === 'advance') {
        actor(sim, operation.actorId);
        for (let second = 0; second < operation.seconds; second++) {
          assertOpen();
          sim.clockNow += 1000;
          sim.runtime.tick();
          await settle(sim);
        }
        return { state: await snapshot(sim, operation.actorId) };
      }
      const requester = actor(sim, operation.actorId);
      const command = operation.request;
      if (blockedRequests.has(command.type) || !('roomId' in command.payload) || command.payload.roomId !== sim.roomId) {
        throw new SinglePlayerError(403, 'forbidden');
      }
      const targets = command.payload as Record<string, unknown>;
      for (const key of ['targetId', 'peerAccountId']) if (key in targets) actor(sim, targets[key] as string);
      const before = command.type === 'room.removeSeat' || command.type === 'room.setSeatCount' ? (await read(sim)).room : undefined;
      const result = await sim.runtime.application.request(requester, command);
      assertOpen();
      if (command.type === 'room.sit' || command.type === 'room.stand') sim.reusable.delete(requester.id);
      if (command.type === 'room.assignSeat' || command.type === 'room.removeFromSeat') sim.reusable.delete(command.payload.targetId);
      if (command.type === 'room.addSeat' || command.type === 'room.removeSeat' || command.type === 'room.setSeatCount') await fillNewSeats(sim, before);
      return { state: await snapshot(sim, operation.actorId), result };
    }); },
    dispose() {
      if (disposed) return;
      disposed = true;
      const errors: unknown[] = [];
      for (const runtime of runtimes) {
        try { runtime.dispose(); }
        catch (error) { errors.push(error); }
      }
      runtimes.clear();
      owners.clear();
      if (errors.length) throw new AggregateError(errors, 'single player cleanup failed');
    },
  };
}

import { createHash } from 'node:crypto';
import type { AccountProfileDto, ClientRequest, DecisionDto, SimulationOperation, SimulationState, SnapshotDto } from '@ticktale/protocol';
import { SinglePlayerError } from '../error.js';
import type { Simulation } from '../single-player.js';

const blockedLiveRequests = new Set<ClientRequest['type']>([
  'room.sit', 'room.stand', 'room.addAiAtSeat', 'room.setAiPersona', 'room.fillAiSeats', 'room.clearAiSeats',
  'storyteller.control', 'storyteller.retry', 'decision.abandon',
]);

function canRecord(command: ClientRequest) {
  return command.type === 'game.command' ? ['nominate', 'publicClaim', 'privateVisit'].includes(command.payload.command.type)
    : ['vote.set', 'grimoire.open', 'grimoire.close', 'grimoire.finish'].includes(command.type);
}

function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

interface Runtime {
  read(sim: Simulation, actorId?: string): Promise<SnapshotDto>;
  settle(sim: Simulation): Promise<SnapshotDto>;
  snapshot(sim: Simulation): Promise<SimulationState>;
  actor(sim: Simulation, actorId?: string): AccountProfileDto;
  send(sim: Simulation, actor: AccountProfileDto, type: ClientRequest['type'], payload: unknown): Promise<unknown>;
  clock(sim: Simulation): number;
}

/** Runs inside the simulator's owner queue. Virtual accounts never become the viewing identity. */
export function createLiveActions({ read, settle, send, actor, clock, snapshot }: Runtime) {
  function player(sim: Simulation, view: SnapshotDto, seat: number) {
    const member = view.room.members.find(member => member.seat === seat);
    if (!member || member.accountId === sim.hostId) throw new SinglePlayerError(403, 'forbidden');
    return actor(sim, member.accountId);
  }
  function respondent(sim: Simulation, view: SnapshotDto, decision: DecisionDto) {
    if (!decision.canAnswer) throw new SinglePlayerError(403, 'forbidden');
    return decision.ownerSeat && !decision.delegated ? player(sim, view, decision.ownerSeat) : actor(sim);
  }

  async function day(sim: Simulation, view: SnapshotDto) {
    return view.game?.phase === 'day' && view.game.lifecycle === 'running'
      ? (await Promise.all(view.room.members.filter(member => member.seat !== null).map(async member => {
        const game = (await read(sim, member.accountId)).game;
        return game?.self ? [{ self: game.self, butlerVote: game.butlerVote }] : [];
      }))).flat() : undefined;
  }

  async function recordGroup(sim: Simulation, operation: Extract<SimulationOperation, { type: 'group' }>) {
    const view = await settle(sim);
    const entries = new Map(operation.answers.map(row => [row.decisionId, row.answer]));
    if (entries.size !== operation.answers.length) throw new SinglePlayerError(400, 'invalid-decision-answer');
    const pending = view.game?.decisions ?? [];
    const group = pending.find(decision => entries.has(decision.id))?.group;
    const receipt = `group:${fingerprint([...entries].sort(([a], [b]) => a.localeCompare(b)))}`;
    if (sim.receipts.has(receipt)) return;
    if (!group || group.mode !== 'parallel') throw new SinglePlayerError(400, 'invalid-decision');
    if (group.mutableUntilDeadline && (group.deadlineAt === undefined || clock(sim) < group.deadlineAt)) {
      throw new SinglePlayerError(400, 'invalid-game');
    }
    // Preflight every owner and candidate before the first seat writes. If dispatch is
    // interrupted, a replay may include receipts for this group, never unrelated ids.
    const decisions = pending.filter(decision => decision.group?.id === group.id);
    for (const [id, answer] of entries) {
      if (!decisions.some(decision => decision.id === id) && sim.receipts.get(`seat:${id}`) !== fingerprint([group.id, answer])) {
        throw new SinglePlayerError(400, 'invalid-decision');
      }
    }
    const rows = decisions.map(decision => {
      const answer = entries.get(decision.id);
      const target = Array.isArray(answer) && answer.length === 1 ? answer[0] : answer;
      const valid = answer === null ? group.visibility === 'public'
        : decision.type === 'choosePlayer' ? typeof target === 'number' && decision.candidates.includes(target)
        : decision.type === 'chooseOption' && decision.options?.some(option => option.id === answer);
      if (!valid || answer === undefined) throw new SinglePlayerError(400, 'invalid-decision-answer');
      return { owner: respondent(sim, view, decision), decisionId: decision.id, answer };
    });
    // Keep sealed player answers hidden if a later write fails while the host also participates.
    rows.sort((a, b) => Number(a.owner.id === sim.hostId) - Number(b.owner.id === sim.hostId));
    for (const { owner, decisionId, answer } of rows) {
      const payload = { roomId: sim.roomId, decisionId };
      if (answer === null) await send(sim, owner, 'decision.abandon', payload);
      else await send(sim, owner, 'decision.answer', { ...payload, answer });
      sim.receipts.set(`seat:${decisionId}`, fingerprint([group.id, answer]));
    }
    if (group.mutableUntilDeadline && rows.some(row => row.answer !== null)) {
      await send(sim, actor(sim), 'game.command', { roomId: sim.roomId, command: { type: 'groupChoiceClock', groupId: group.id, freeze: true } });
    }
    sim.receipts.set(receipt, group.id);
  }

  function authorize(sim: Simulation, operation: SimulationOperation) {
    const live = sim.mode === 'live-storytelling';
    if (sim.handoff?.locked && operation.type !== 'snapshot' && operation.type !== 'unlock') {
      throw new SinglePlayerError(403, 'forbidden');
    }
    if (live && 'actorId' in operation && operation.actorId !== undefined && operation.actorId !== sim.hostId) {
      throw new SinglePlayerError(403, 'forbidden');
    }
    if (!live && ['rename', 'act', 'group', 'reveal'].includes(operation.type)) throw new SinglePlayerError(403, 'forbidden');
  }

  async function record(sim: Simulation, operation: Extract<SimulationOperation, { type: 'rename' | 'group' | 'reveal' }>) {
    if (operation.type === 'rename') {
      const member = actor(sim, operation.memberId);
      if (member.id === sim.hostId || !(await read(sim)).room.members.some(row => row.accountId === member.id)) {
        throw new SinglePlayerError(403, 'forbidden');
      }
      if (operation.name) sim.names.set(member.id, operation.name);
      else sim.names.delete(member.id);
      return { state: await snapshot(sim) };
    }
    if (operation.type === 'group') {
      await recordGroup(sim, operation);
      return { state: await snapshot(sim), result: { accepted: true } };
    }
    if (operation.type === 'reveal') {
      const state = await snapshot(sim);
      const member = player(sim, state.snapshot, operation.seat);
      const game = (await read(sim, member.id)).game;
      if (!game?.self || game.lifecycle === 'ended' || game.lifecycle === 'failed') throw new SinglePlayerError(403, 'forbidden');
      const { seat, role, alignment } = game.self;
      return { state, result: { seat, identity: { role, alignment }, grimoire: game.grimoire,
        actionCards: game.actionCards?.filter(card => card.viewer === 'player' && card.stage === 'delivered' && card.content.type === 'information') ?? [],
      } };
    }
    throw new SinglePlayerError(400, 'invalid-request');
  }

  async function admit(sim: Simulation, operation: Extract<SimulationOperation, { type: 'request' | 'act' }>) {
    const command = operation.request;
    let requester = actor(sim);
    const receipt = ['game.start', 'game.command', 'decision.answer', 'vote.set', 'vote.advance', 'grimoire.open', 'grimoire.close', 'grimoire.finish', 'grimoire.wait'].includes(command.type)
      ? `request:${command.requestId}` : undefined;
    if (receipt && sim.receipts.has(receipt)) {
      if (sim.receipts.get(receipt) !== fingerprint(operation)) throw new SinglePlayerError(400, 'invalid-request');
      return { replay: true as const };
    }
    if (operation.type === 'act') {
      if (!canRecord(command)) throw new SinglePlayerError(403, 'forbidden');
      const view = await settle(sim);
      const expected = operation.expectedStage;
      const game = view.game;
      if (expected && (game?.phase !== 'day' || game.dayNumber !== expected.day || game.dayStage !== expected.stage
        || game.voting?.id !== expected.voteId || game.voting?.cursor !== expected.cursor)) {
        throw new SinglePlayerError(400, command.type === 'vote.set' ? 'stale-vote' : 'invalid-game');
      }
      requester = player(sim, view, operation.seat);
    } else {
      if (blockedLiveRequests.has(command.type) || (command.type === 'game.command'
        && command.payload.command.type === 'groupChoiceClock' && command.payload.command.freeze)) {
        throw new SinglePlayerError(403, 'forbidden');
      }
      if (command.type === 'decision.answer') {
        const view = await settle(sim);
        const decision = view.game?.decisions.find(decision => decision.id === command.payload.decisionId);
        if (!decision || decision.group?.mode === 'parallel') throw new SinglePlayerError(400, 'invalid-decision');
        requester = respondent(sim, view, decision);
      }
      if (command.type === 'vote.advance' && operation.expectedCursor !== (await settle(sim)).game?.voting?.cursor) {
        throw new SinglePlayerError(400, 'stale-vote');
      }
    }
    return {
      replay: false as const, requester,
      accept() { if (receipt) sim.receipts.set(receipt, fingerprint(operation)); },
    };
  }
  return { authorize, admit, day, record };
}

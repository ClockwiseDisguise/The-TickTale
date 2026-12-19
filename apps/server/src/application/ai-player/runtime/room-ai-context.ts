import { renderJournalEntry } from '@ticktale/characters/journal-text';
import type { AuthorizedSeatEvent, AuthorizedSeatHistory, SeatBinding } from '@ticktale/communication';
import type { PlayerActionRecord, PlayerChatSpeaker, PlayerInformation, PlayerLogEntry, PlayerSelf } from '@ticktale/llm';
import { acceptedRoleActionText, acceptedVoteText, ownPublicAction, publicJournalKind } from './room-ai-player-reference.js';

export type { AuthorizedSeatEvent, SeatBinding } from '@ticktale/communication';

export interface SeatFacts {
  readonly revision: string;
  readonly self: PlayerSelf;
  readonly information: readonly PlayerInformation[];
  readonly actions: readonly PlayerActionRecord[];
  readonly log: readonly PlayerLogEntry[];
}

function projectSelf({ game, names }: AuthorizedSeatHistory): PlayerSelf | undefined {
  if (!game) return undefined;
  const own = game.players.find(player => player.seat === game.self.seat);
  if (!own) return undefined;
  const bySeat = new Map(names.map(({ seat, name }) => [seat, name]));
  const seatName = (seat: number) => bySeat.get(seat) ?? `${seat}号`;
  const { seat, role, alignment, remaining } = game.self;
  const { pendingNomination, voting, butlerVote } = game;
  const votingView = voting ? (() => {
    const pendingExecution = game.pendingExecution ?? null;
    const leaderRecord = pendingExecution !== null && game.nominations
      ? game.nominations.find(n => n.nominee === pendingExecution && n.result === 'passed' && typeof n.votes === 'number')
      : undefined;
    const highestVotes = leaderRecord && typeof leaderRecord.votes === 'number' && leaderRecord.votes >= 0
      ? leaderRecord.votes
      : null;
    const votesToLead = highestVotes !== null ? highestVotes + 1 : voting.threshold;
    const myOrderIndex = voting.order ? voting.order.indexOf(seat) : -1;
    const confirmedYesVotes = voting.ballots.reduce(
      (sum, ballot) => sum + (ballot.counted && ballot.raised ? (ballot.votes ?? 1) : 0),
      0,
    );
    const remainingVotersAfterMe = voting.order && myOrderIndex >= 0
      ? Math.max(0, voting.order.length - 1 - myOrderIndex)
      : undefined;
    return {
      nominator: voting.nominator,
      nominee: voting.nominee,
      ...(voting.visibility ? { visibility: voting.visibility } : {}),
      ...(voting.threshold !== undefined ? { threshold: voting.threshold } : {}),
      pendingExecution,
      highestVotes,
      ...(votesToLead !== undefined ? { votesToLead } : {}),
      ...(voting.order ? { order: voting.order } : {}),
      ...(voting.cursor !== undefined ? { cursor: voting.cursor } : {}),
      ...(myOrderIndex >= 0 ? { myOrderIndex } : {}),
      confirmedYesVotes,
      ...(remainingVotersAfterMe !== undefined ? { remainingVotersAfterMe } : {}),
      ballots: voting.ballots.map(({ seat, raised, counted, votes }) => ({
        seat, raised, ...(votes === undefined ? {} : { votes }), ...(counted !== undefined ? { counted } : {}),
      })),
    };
  })() : undefined;
  return { seat, name: seatName(seat), role, alignment, alive: own.alive, day: game.dayNumber, phase: game.phase,
    ...(game.dayStage !== undefined ? { dayStage: game.dayStage } : {}),
    ...(game.tallyConcealed ? {tallyConcealed: true} : {}),
    ...(game.self.dayPolicy ? {dayPolicy: {...game.self.dayPolicy}} : {}),
    table: game.players.map(({ seat, alive }) => ({ seat, name: seatName(seat), alive })),
    ...(pendingNomination ? { pendingNomination: { nominator: pendingNomination.nominator, nominee: pendingNomination.nominee } } : {}),
    ...(votingView ? { voting: votingView } : {}),
    ...(butlerVote ? { butlerVote: { master: butlerVote.master, unlocked: butlerVote.unlocked } } : {}),
    ...(own.deadVoteAvailable !== undefined ? { deadVoteAvailable: own.deadVoteAvailable } : {}),
    ...(remaining === 0 || remaining === 1 ? { remaining } : {}),
  };
}

interface ProjectedEvent {
  readonly ownDeathDay?: number;
  readonly information?: PlayerInformation;
  readonly action?: PlayerActionRecord;
  readonly log?: PlayerLogEntry;
}

function projectSpeaker(speaker: PlayerChatSpeaker): PlayerChatSpeaker {
  return typeof speaker === 'number' ? speaker : { kind: speaker.kind, id: speaker.id, name: speaker.name };
}

function projectEvent(event: AuthorizedSeatEvent, seat: number): ProjectedEvent | undefined {
  if (event.kind === 'chat') {
    const { id, day, phase, from, to } = event;
    return { log: { id, day, phase, kind: 'chat', from: projectSpeaker(from),
      ...(event.channel ? { channel: event.channel } : {}),
      ...(to === undefined ? {} : { to: projectSpeaker(to) }), text: event.entry.body } };
  }
  if (event.kind === 'vote') {
    return { action: { id: event.id, day: event.day, phase: 'day', text: acceptedVoteText(event) } };
  }
  if (event.kind === 'role-action') {
    return { action: { id: event.id, day: event.night - 1, phase: 'night', text: acceptedRoleActionText(event) } };
  }
  const { entry } = event;
  const { id, day, phase, audience } = entry;
  if (audience.kind === 'truth' || (audience.kind === 'seat' && audience.seat !== seat)) return undefined;
  const record = { id, day, phase, text: renderJournalEntry(entry) };
  if (audience.kind === 'public') {
    const text = ownPublicAction(entry, seat);
    return { ...(entry.event.type === 'life.announced' && !entry.event.alive && entry.event.seat === seat ? { ownDeathDay: day } : {}),
      log: { ...record, kind: publicJournalKind(entry) }, ...(text === undefined ? {} : { action: { ...record, text } }) };
  }
  switch (entry.event.type) {
    case 'choice.made': return { action: { ...record,
      ...(entry.event.chooserSeat === seat && entry.event.choiceKind === 'player' && 'seats' in entry.event.selection
        ? { targetSeats: [...entry.event.selection.seats], abilityRole: entry.event.displayRole } : {}),
    } };
    case 'choice.passed': return { action: record };
    case 'group-choice.resolved': return { action: record };
    case 'information.received': return { information: { ...record,
      ...(entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'teamRecognition' ? { recognition: {
        audience: entry.event.actualMessage.audience,
        demons: entry.event.actualMessage.demons.map(player => player.seat),
        minions: entry.event.actualMessage.minions.map(player => player.seat),
      } } : {}),
      ...(entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'evilRecognition' ? { recognition: {
        demon: entry.event.actualMessage.demon.seat, minions: entry.event.actualMessage.minions.map(player => player.seat),
      } } : {}),
      ...(entry.event.recipientSeat === seat && entry.event.actualMessage.type === 'roleInPlay'
        && entry.event.displayRole?.toLowerCase() !== 'alchemist'
        ? { roleInPlay: entry.event.actualMessage.role } : {}),
    } };
    case 'grimoire.display':
      return { action: record, ...(entry.event.state === 'opened' && event.grimoire
        ? { information: { ...record, text: JSON.stringify({ type: 'grimoire.displayed', players: event.grimoire }) } } : {}) };
    default: return undefined;
  }
}

export function createSeatFactsStore(binding: SeatBinding) {
  let self: PlayerSelf | undefined;
  let selfKey: string | undefined;
  let selfVersion = 0;
  let initialized = false;
  let disposed = false;
  let dirty = true;
  let head: number | undefined;
  let forceRead = false;
  let deathDay: number | undefined;
  let lastPublic: { order: number; id: string } | undefined;
  let unsubscribe: (() => void) | undefined;
  let inFlight: Promise<void> | undefined;
  const events = new Map<string, ProjectedEvent & { readonly publishOrder: number }>();

  function accept(event: AuthorizedSeatEvent): void {
    if (disposed) return;
    const id = event.kind === 'journal' ? event.entry.id : event.id;
    if (events.has(id)) return;
    const projected = projectEvent(event, binding.seat);
    if (!projected) return;
    events.set(id, { ...structuredClone(projected), publishOrder: event.publishOrder });
    if (projected.ownDeathDay !== undefined) deathDay = Math.max(deathDay ?? -Infinity, projected.ownDeathDay);
    if (projected.log && (projected.log.kind !== 'chat' || (projected.log.to === undefined && !projected.log.channel))
      && (!lastPublic || event.publishOrder > lastPublic.order)) lastPublic = { order: event.publishOrder, id };
  }

  function readHistory(): Promise<void> {
    if (inFlight) return inFlight;
    if (disposed || !dirty) return Promise.resolve();
    const drain = async () => {
      try {
        while (!disposed && dirty) {
          dirty = false;
          const knownHead = forceRead ? undefined : head;
          forceRead = false;
          const history = await binding.read(knownHead);
          if (disposed) return;
          self = projectSelf(history);
          if (self && self.seat !== binding.seat) throw new Error('Seat history is bound to a different seat');
          const nextSelfKey = self && JSON.stringify(self);
          if (nextSelfKey !== selfKey) { selfKey = nextSelfKey; selfVersion++; }
          for (const event of history.events) accept(event);
          head = history.head;
          initialized = true;
        }
      } catch (error) {
        if (disposed) return;
        initialized = false;
        forceRead = true;
        dirty = true;
        // Yield so a synchronous failure can clear the same in-flight slot as an asynchronous failure.
        await Promise.resolve();
        throw error;
      } finally {
        inFlight = undefined;
      }
    };
    inFlight = drain();
    return inFlight;
  }

  function bind(): void {
    unsubscribe ??= binding.subscribe(event => {
      if (event) { accept(event); return; }
      dirty = true;
      void readHistory().catch(() => { /* The next notification or explicit refresh retries. */ });
    });
  }

  function poll(): Promise<void> {
    if (disposed) return Promise.reject(new Error('Seat facts store is disposed'));
    bind();
    dirty = true;
    return readHistory();
  }

  function revision(): string {
    if (!initialized || !self || disposed) throw new Error('Seat facts are unavailable');
    return `${selfVersion}:${events.size}`;
  }

  return {
    initialize(): Promise<void> {
      if (disposed) return Promise.reject(new Error('Seat facts store is disposed'));
      bind();
      return readHistory();
    },
    poll,
    refresh() { forceRead = true; return poll(); },
    revision,
    publicCursor: () => lastPublic?.id,
    diedToday: (expectedDay = self?.day) => expectedDay !== undefined && deathDay === expectedDay,
    read(): SeatFacts {
      if (!initialized || !self || disposed) throw new Error('Seat facts are unavailable');
      const information: PlayerInformation[] = [], actions: PlayerActionRecord[] = [], log: PlayerLogEntry[] = [];
      for (const event of [...events.values()].sort((a, b) => a.publishOrder - b.publishOrder)) {
        if (event.information) information.push(event.information);
        if (event.action) actions.push(event.action);
        if (event.log) log.push(event.log);
      }
      return structuredClone({ revision: revision(), self, information, actions, log });
    },
    accept,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      unsubscribe?.();
      events.clear();
      self = undefined;
    },
  };
}

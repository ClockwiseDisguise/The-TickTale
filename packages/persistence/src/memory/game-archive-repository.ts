import type {
  AccountRepository, GameArchiveEvent, GameArchiveEventInput, GameArchiveRepository, GameArchiveSummary,
  GameArchiveViewer,
} from '@ticktale/accounts';
import type { AccountId, GameId } from '@ticktale/core';
import {
  archiveAdmission, validateSimulationActors, archiveCursor, archiveEventGrants, archiveParticipant, archiveParticipantUpdate, archiveUpdate,
  projectArchiveParticipant, projectArchiveSummary, visibleArchiveEvent, type StoredArchiveParticipant,
} from '../game-archive.js';
import { compareRecordIds, recordPageSize, recordsPage } from '../records-page.js';

interface VisibleStream {
  readonly seen: Set<string>;
  readonly events: GameArchiveEvent[];
}

interface StoredArchive {
  guestArchive: boolean;
  summary: GameArchiveSummary;
  readonly participants: Map<string, StoredArchiveParticipant>;
  events: Map<string, GameArchiveEvent>;
  readonly streams: Map<AccountId, VisibleStream>;
}

function canView(game: StoredArchive, viewer: GameArchiveViewer): boolean {
  return viewer.kind === 'admin' || (!game.guestArchive && game.streams.has(viewer.accountId));
}

function appendEvents(game: StoredArchive, events: readonly GameArchiveEventInput[]) {
  const orders = new Set([...game.events.values()].map(event => event.order));
  const updated = new Map(game.events);
  const inputs = structuredClone(events);
  for (const event of inputs) {
    if (!Number.isSafeInteger(event.order) || event.order < 1) throw new Error('invalid archive event order');
    const first = updated.get(event.id);
    if (!first && orders.has(event.order)) throw new Error('archive event order must be unique');
    if (!first) updated.set(event.id, { id: event.id, order: event.order, payload: event.payload });
    orders.add(first?.order ?? event.order);
  }
  game.events = updated;
  const grants = archiveEventGrants(inputs, new Set(game.streams.keys()));
  for (const grant of grants) {
    const stream = game.streams.get(grant.accountId)!;
    if (stream.seen.has(grant.eventId)) continue;
    stream.events.push(visibleArchiveEvent(stream.events.length + 1, grant.payload));
    stream.seen.add(grant.eventId);
  }
}

export function createInMemoryGameArchiveRepository(accounts?: Pick<AccountRepository, 'findById'>): GameArchiveRepository {
  const games = new Map<GameId, StoredArchive>();

  return {
    async analysisActors(ids) {
      return ids.flatMap(gameId => [...(games.get(gameId)?.participants.values() ?? [])]
        .map(({ accountId, kind, role, actorType }) => ({ gameId, accountId, kind, role, actorType })));
    },
    async start(input) {
      validateSimulationActors(input);
      if (games.has(input.gameId)) return;
      const { participants, starter, guestArchive = false, ...game } = structuredClone(input);
      const actors = new Map(participants.map(actor => [actor.actorId, archiveParticipant(actor)]));
      const seats = participants.flatMap(actor => actor.seat === null ? [] : [actor.seat]);
      if (actors.size !== participants.length || new Set(seats).size !== seats.length
        || participants.some(actor => (actor.actorType === 'human') !== (actor.accountId !== null)
          || (actor.seat !== null && (actor.kind !== 'player' || !Number.isSafeInteger(actor.seat) || actor.seat <= 0)))) {
        throw new Error('invalid archive participants');
      }
      const starterUsername = starter && accounts ? (await accounts.findById(starter.accountId))?.username : null;
      if (games.has(game.gameId)) return;
      games.set(game.gameId, {
        guestArchive,
        summary: { ...game, starterDisplayName: starter?.displayName ?? null, starterUsername: starterUsername ?? null,
          status: 'running', endedAt: null, winner: null, revealed: false, incomplete: false },
        participants: actors,
        events: new Map(),
        streams: new Map(participants.flatMap(actor => guestArchive || actor.accountId === null ? []
          : [[actor.accountId, { seen: new Set(), events: [] }]])),
      });
    },
    async update(gameId, changes) {
      const game = games.get(gameId);
      if (!game) throw new Error('game archive does not exist');
      const arrival = archiveAdmission(game.summary, changes);
      if (arrival) {
        const previous = game.participants.get(arrival.actorId);
        for (const [id, actor] of game.participants) {
          if (actor.seat === arrival.seat && id !== arrival.actorId) game.participants.set(id, { ...actor, seat: null });
        }
        game.participants.set(arrival.actorId, previous ? { ...previous, ...arrival } : archiveParticipant(arrival));
        game.guestArchive ||= !!changes.admission?.guest;
        if (game.guestArchive) game.streams.clear();
        else if (arrival.accountId && !game.streams.has(arrival.accountId))
          game.streams.set(arrival.accountId, { seen: new Set(), events: [] });
      }
      const finished = game.summary.status === 'finished';
      game.summary = { ...game.summary, ...archiveUpdate(game.summary, changes) };
      const confirm = changes.status === 'finished';
      if (finished && !confirm) return;
      for (const update of changes.participants ?? []) {
        const actor = game.participants.get(update.actorId);
        if (actor) game.participants.set(update.actorId, { ...actor, ...archiveParticipantUpdate(actor, update, confirm) });
      }
    },
    async upsertEvents(gameId, events) {
      if (events.length === 0) return;
      const game = games.get(gameId);
      if (!game) throw new Error('game archive does not exist');
      appendEvents(game, events);
    },
    async rewindLiveGame(gameId, events, players) {
      const game = games.get(gameId);
      if (!game) throw new Error('game archive does not exist');
      if (game.summary.source !== 'live-storytelling' || game.summary.status === 'finished') return;
      const next: StoredArchive = {
        ...game, events: new Map(), participants: new Map(game.participants),
        streams: new Map([...game.streams.keys()].map(id => [id, { seen: new Set(), events: [] }])),
      };
      appendEvents(next, events);
      const snapshots = new Map(players.map(player => [player.actorId, player]));
      for (const [id, actor] of next.participants) {
        if (actor.kind !== 'player') continue;
        const snapshot = snapshots.get(id);
        next.participants.set(id, { ...actor, role: snapshot?.role ?? null,
          alignment: snapshot?.alignment ?? null, alive: snapshot?.alive ?? null });
      }
      games.set(gameId, next);
    },
    async list(viewer, query) {
      const needle = query.query?.toLowerCase();
      const rows = [...games.values()].filter(game => {
        if (!canView(game, viewer)) return false;
        if (!query.identity) return true;
        if (!game.guestArchive) return query.identity === 'all' || query.identity === 'account';
        const guest = game.summary.deal?.guest;
        return guest && (query.identity === 'all' || query.identity === 'with-guests' || query.identity === guest.identity);
      }).map(game => game.summary)
        .filter(game => (!query.roomId || game.roomId === query.roomId)
          && (query.from === undefined || (game.startedAt !== null && game.startedAt >= query.from))
          && (query.until === undefined || (game.startedAt !== null && game.startedAt < query.until)))
        .filter(game => {
          if (!needle) return true;
          if (viewer.kind === 'admin' && needle.startsWith('@')) return game.starterUsername === needle.slice(1);
          const fields = [game.title, game.gameId, game.roomId];
          if (viewer.kind === 'admin') fields.push(game.starterDisplayName ?? null, game.starterUsername ?? null,
            game.deal?.scriptName ?? null, ...game.deal?.guest?.codes ?? []);
          return fields.some(value => value?.toLowerCase().includes(needle));
        })
        .filter(game => (!query.source || game.source === query.source)
          && (!query.roster || game.roster === query.roster)
          && (!query.storytellerType || game.storytellerType === query.storytellerType)
          && (!query.status || game.status === query.status)
          && (!query.interruptionReason || (game.status === 'interrupted' && (game.interruptionReason ?? 'unknown') === query.interruptionReason)))
        .filter(game => {
          const cursor = archiveCursor(game);
          return !query.after || cursor.at < query.after.at
            || (cursor.at === query.after.at && compareRecordIds(cursor.gameId, query.after.gameId) < 0);
        })
        .sort((left, right) => archiveCursor(right).at - archiveCursor(left).at || compareRecordIds(right.gameId, left.gameId))
        .map(game => projectArchiveSummary(game, viewer));
      return structuredClone(recordsPage(rows, recordPageSize(query.limit, 100), archiveCursor));
    },
    async detail(viewer, gameId) {
      const game = games.get(gameId);
      if (!game || !canView(game, viewer)) return undefined;
      const participants = [...game.participants.values()]
        .sort((left, right) => (left.seat ?? Infinity) - (right.seat ?? Infinity) || compareRecordIds(left.actorId, right.actorId))
        .map(actor => projectArchiveParticipant(actor, game.summary, viewer));
      return structuredClone({ ...projectArchiveSummary(game.summary, viewer), participants });
    },
    async events(viewer, gameId, query) {
      const game = games.get(gameId);
      if (!game || !canView(game, viewer)) return undefined;
      const limit = recordPageSize(query.limit, 200);
      if (viewer.kind === 'participant' && !game.summary.revealed) {
        const scope = 'visible';
        const after = query.after?.scope === scope ? query.after.order : 0;
        const rows = game.streams.get(viewer.accountId)!.events.slice(after, after + limit + 1);
        return structuredClone({ scope, ...recordsPage(rows, limit, ({ order }) => ({ scope, order })) });
      }
      const scope = 'full';
      const after = query.after?.scope === scope ? query.after.order : 0;
      const rows = [...game.events.values()].filter(event => event.order > after).sort((left, right) => left.order - right.order);
      return structuredClone({ scope, ...recordsPage(rows, limit, ({ order }) => ({ scope, order })) });
    },
    async pruneGuests(before) {
      for (const [id, game] of games) {
        if (game.guestArchive && game.summary.endedAt !== null && game.summary.endedAt < before) games.delete(id);
      }
    },
    async interruptRunning(endedAt, protectedGameIds) {
      const protectedIds = new Set(protectedGameIds);
      let count = 0;
      for (const game of games.values()) {
        if (game.summary.status !== 'running' || protectedIds.has(game.summary.gameId)) continue;
        game.summary = { ...game.summary, ...archiveUpdate(game.summary, { status: 'interrupted', endedAt, interruptionReason: 'server-restart' }) };
        count += 1;
      }
      return count;
    },
  };
}

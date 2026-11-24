import type {
  GameArchiveEvent, GameArchiveEventPayload, GameArchiveParticipant, GameArchiveRepository, GameArchiveSummary,
  GameArchiveViewer,
} from '@ticktale/accounts';
import type { GameId } from '@ticktale/core';
import {
  archiveCursor, archiveDeliveryMap, archiveParticipant, archiveParticipantUpdate, archiveUpdate,
  projectArchiveParticipant, projectArchiveSummary,
} from '../game-archive.js';
import { compareRecordIds, recordPageSize, recordsPage } from '../records-page.js';

interface StoredEvent extends GameArchiveEvent {
  readonly publicPayload?: GameArchiveEventPayload;
  readonly deliveries: Record<string, GameArchiveEventPayload>;
}

interface StoredArchive {
  summary: GameArchiveSummary;
  readonly participants: Map<string, GameArchiveParticipant>;
  events: Map<string, StoredEvent>;
}

function canView(game: StoredArchive, viewer: GameArchiveViewer): boolean {
  return viewer.kind === 'admin' || [...game.participants.values()].some(participant => participant.accountId === viewer.accountId);
}

export function createInMemoryGameArchiveRepository(): GameArchiveRepository {
  const games = new Map<GameId, StoredArchive>();

  return {
    async start(input) {
      if (games.has(input.gameId)) return;
      const { participants, ...game } = structuredClone(input);
      const actors = new Map(participants.map(actor => [actor.actorId, archiveParticipant(actor)]));
      const seats = participants.flatMap(actor => actor.seat === null ? [] : [actor.seat]);
      if (actors.size !== participants.length || new Set(seats).size !== seats.length
        || participants.some(actor => (actor.actorType === 'human') !== (actor.accountId !== null)
          || (actor.seat !== null && (actor.kind !== 'player' || !Number.isSafeInteger(actor.seat) || actor.seat <= 0)))) {
        throw new Error('invalid archive participants');
      }
      games.set(game.gameId, {
        summary: { ...game, status: 'running', endedAt: null, winner: null, revealed: false, incomplete: false },
        participants: actors,
        events: new Map(),
      });
    },
    async update(gameId, changes) {
      const game = games.get(gameId);
      if (!game) throw new Error('game archive does not exist');
      const finished = game.summary.status === 'finished';
      game.summary = { ...game.summary, ...archiveUpdate(game.summary, changes) };
      for (const update of changes.participants ?? []) {
        const actor = game.participants.get(update.actorId);
        if (actor) game.participants.set(update.actorId, { ...actor, ...archiveParticipantUpdate(actor, update, finished) });
      }
    },
    async upsertEvents(gameId, events) {
      if (events.length === 0) return;
      const game = games.get(gameId);
      if (!game) throw new Error('game archive does not exist');
      const orders = new Set([...game.events.values()].map(event => event.order));
      const updated = new Map(game.events);
      for (const event of structuredClone(events)) {
        if (!Number.isSafeInteger(event.order) || event.order < 1) throw new Error('invalid archive event order');
        const first = updated.get(event.id);
        if (!first && orders.has(event.order)) throw new Error('archive event order must be unique');
        const deliveries = { ...archiveDeliveryMap(event.deliveries), ...first?.deliveries };
        updated.set(event.id, {
          id: event.id, order: first?.order ?? event.order, payload: first?.payload ?? event.payload,
          publicPayload: first?.publicPayload ?? event.publicPayload, deliveries,
        });
        orders.add(first?.order ?? event.order);
      }
      game.events = updated;
    },
    async list(viewer, query) {
      const rows = [...games.values()].filter(game => canView(game, viewer)).map(game => game.summary)
        .filter(game => (!query.source || game.source === query.source)
          && (!query.roster || game.roster === query.roster)
          && (!query.storytellerType || game.storytellerType === query.storytellerType)
          && (!query.status || game.status === query.status))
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
      const candidates = [...game.events.values()].filter(event => event.order > (query.after ?? 0))
        .sort((left, right) => left.order - right.order);
      const rows: GameArchiveEvent[] = [];
      const limit = recordPageSize(query.limit, 200);
      for (const event of candidates) {
        const payload = viewer.kind === 'admin' || game.summary.revealed
          ? event.payload
          : (Object.hasOwn(event.deliveries, viewer.accountId) ? event.deliveries[viewer.accountId] : undefined) ?? event.publicPayload;
        if (payload) rows.push({ id: event.id, order: event.order, payload });
        if (rows.length > limit) break;
      }
      return structuredClone(recordsPage(rows, limit, event => event.order));
    },
    async interruptRunning(endedAt) {
      let count = 0;
      for (const game of games.values()) {
        if (game.summary.status !== 'running') continue;
        game.summary = { ...game.summary, ...archiveUpdate(game.summary, { status: 'interrupted', endedAt }) };
        count += 1;
      }
      return count;
    },
  };
}

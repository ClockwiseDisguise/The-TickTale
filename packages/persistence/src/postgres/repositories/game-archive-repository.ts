import type { GameArchiveEventInput, GameArchiveEventPayload, GameArchiveRepository, GameArchiveViewer } from '@ticktale/accounts';
import type { GameId } from '@ticktale/core';
import { and, asc, eq, exists, gt, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import {
  archiveCursor, archiveDeliveryMap, archiveParticipantUpdate, archiveUpdate, projectArchiveParticipant, projectArchiveSummary,
} from '../../game-archive.js';
import { recordPageSize, recordsPage } from '../../records-page.js';
import * as schema from '../schema/index.js';

const { gameRecords, gameArchiveParticipants: participants, gameArchiveEvents: events } = schema;
const byArchiveTime = sql`coalesce(${gameRecords.startedAt}, ${gameRecords.endedAt}, 0)`;
const byArchiveId = sql`${gameRecords.gameId} collate "C"`;
const EVENT_INSERT_BATCH = 250;

export function createPostgresGameArchiveRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): GameArchiveRepository {
  const scope = (viewer: GameArchiveViewer) => viewer.kind === 'admin' ? undefined : exists(
    database.select({ one: sql`1` }).from(participants)
      .where(and(eq(participants.gameId, gameRecords.gameId), eq(participants.accountId, viewer.accountId))),
  );
  const find = async (viewer: GameArchiveViewer, gameId: GameId) => {
    const [game] = await database.select().from(gameRecords).where(and(eq(gameRecords.gameId, gameId), scope(viewer))).limit(1);
    return game;
  };

  return {
    async start(input) {
      const { participants: actors, ...game } = input;
      await database.transaction(async tx => {
        const [inserted] = await tx.insert(gameRecords).values({ ...game, status: 'running' })
          .onConflictDoNothing({ target: gameRecords.gameId }).returning({ gameId: gameRecords.gameId });
        if (inserted && actors.length > 0) {
          await tx.insert(participants).values(actors.map(actor => ({ ...actor, gameId: game.gameId })));
        }
      });
    },
    async update(gameId, changes) {
      await database.transaction(async tx => {
        const [game] = await tx.select().from(gameRecords).where(eq(gameRecords.gameId, gameId)).for('update');
        if (!game) throw new Error('game archive does not exist');
        await tx.update(gameRecords).set(archiveUpdate(game, changes)).where(eq(gameRecords.gameId, gameId));
        if (!changes.participants?.length) return;
        const actors = new Map((await tx.select().from(participants).where(eq(participants.gameId, gameId)))
          .map(actor => [actor.actorId, actor]));
        for (const update of changes.participants) {
          const actor = actors.get(update.actorId);
          if (!actor) continue;
          const next = archiveParticipantUpdate(actor, update, game.status === 'finished');
          await tx.update(participants).set(next).where(and(eq(participants.gameId, gameId), eq(participants.actorId, update.actorId)));
          actors.set(update.actorId, { ...actor, ...next });
        }
      });
    },
    async upsertEvents(gameId, inputs) {
      if (inputs.length === 0) return;
      const byId = new Map<string, GameArchiveEventInput>();
      for (const input of inputs) {
        const first = byId.get(input.id);
        byId.set(input.id, first ? {
          ...first, publicPayload: first.publicPayload ?? input.publicPayload,
          deliveries: [...input.deliveries ?? [], ...first.deliveries ?? []],
        } : input);
      }
      const rows = [...byId.values()].map(({ deliveries, ...event }) => ({
        ...event, gameId, deliveries: archiveDeliveryMap(deliveries),
      })).sort((left, right) => left.order - right.order);
      await database.transaction(async tx => {
        for (let index = 0; index < rows.length; index += EVENT_INSERT_BATCH) {
          await tx.insert(events).values(rows.slice(index, index + EVENT_INSERT_BATCH)).onConflictDoUpdate({
            target: [events.gameId, events.id],
            set: {
              publicPayload: sql`coalesce(${events.publicPayload}, excluded.public_payload)`,
              deliveries: sql`excluded.deliveries || ${events.deliveries}`,
            },
          });
        }
      });
    },
    async list(viewer, query) {
      const limit = recordPageSize(query.limit, 100);
      const rows = await database.select().from(gameRecords).where(and(
        scope(viewer),
        query.source && eq(gameRecords.source, query.source),
        query.roster && eq(gameRecords.roster, query.roster),
        query.storytellerType && eq(gameRecords.storytellerType, query.storytellerType),
        query.status && eq(gameRecords.status, query.status),
        query.after && sql`(${byArchiveTime}, ${byArchiveId}) < (${query.after.at}, ${query.after.gameId})`,
      )).orderBy(sql`${byArchiveTime} desc`, sql`${byArchiveId} desc`).limit(limit + 1);
      return recordsPage(rows.map(({ statsRecorded: _stats, ...game }) => projectArchiveSummary(game, viewer)), limit, archiveCursor);
    },
    async detail(viewer, gameId) {
      const stored = await find(viewer, gameId);
      if (!stored) return undefined;
      const { statsRecorded: _stats, ...game } = stored;
      const actors = await database.select().from(participants).where(eq(participants.gameId, gameId))
        .orderBy(asc(participants.seat), sql`${participants.actorId} collate "C"`);
      return {
        ...projectArchiveSummary(game, viewer),
        participants: actors.map(({ gameId: _gameId, ...actor }) => projectArchiveParticipant(actor, game, viewer)),
      };
    },
    async events(viewer, gameId, query) {
      const game = await find(viewer, gameId);
      if (!game) return undefined;
      const ordinary = viewer.kind === 'participant' && !game.revealed;
      const payload = ordinary
        ? sql<GameArchiveEventPayload>`coalesce(${events.deliveries} -> ${viewer.accountId}::text, ${events.publicPayload})`
        : events.payload;
      const limit = recordPageSize(query.limit, 200);
      const rows = await database.select({ id: events.id, order: events.order, payload }).from(events).where(and(
        eq(events.gameId, gameId),
        gt(events.order, query.after ?? 0),
        ordinary ? sql`${payload} is not null` : undefined,
      )).orderBy(asc(events.order)).limit(limit + 1);
      return recordsPage(rows, limit, event => event.order);
    },
    async interruptRunning(endedAt) {
      const updated = database.$with('interrupted').as(
        database.update(gameRecords).set({ status: 'interrupted', endedAt })
          .where(eq(gameRecords.status, 'running')).returning({ gameId: gameRecords.gameId }),
      );
      const [result] = await database.with(updated).select({ count: sql<number>`count(*)::int` }).from(updated);
      return result?.count ?? 0;
    },
  };
}

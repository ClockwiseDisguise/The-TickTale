import type { GameArchiveEventInput, GameArchiveParticipantUpdate, GameArchiveRepository, GameArchiveViewer } from '@ticktale/accounts';
import type { GameId, RoomId } from '@ticktale/core';
import { and, asc, eq, exists, gt, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import {
  archiveAdmission, validateSimulationActors, archiveCursor, archiveDeliveryMap, archiveEventGrants, archiveParticipantUpdate, archiveUpdate,
  projectArchiveParticipant, projectArchiveSummary, visibleArchiveEvent,
} from '../../game-archive.js';
import { storeEventPayload, readEventPayload, type StoredEventPayload } from '../schema/game-results.js';
import { recordPageSize, recordsPage } from '../../records-page.js';
import * as schema from '../schema/index.js';

const { gameRecords, gameArchiveParticipants: participants, gameArchiveEvents: events, gameArchiveEventViews: views } = schema;
const byArchiveTime = sql`coalesce(${gameRecords.startedAt}, ${gameRecords.endedAt}, 0)`;
const byArchiveId = sql`${gameRecords.gameId} collate "C"`;
const EVENT_INSERT_BATCH = 250;
const VIEW_INSERT_BATCH = 1_000;

export function createPostgresGameArchiveRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): GameArchiveRepository {
  const scope = (viewer: GameArchiveViewer) => viewer.kind === 'admin' ? undefined : and(eq(gameRecords.guestArchive, false), exists(
    database.select({ one: sql`1` }).from(participants)
      .where(and(eq(participants.gameId, gameRecords.gameId), eq(participants.accountId, viewer.accountId))),
  ));
  const find = async (viewer: GameArchiveViewer, gameId: GameId) => {
    const [game] = await database.select().from(gameRecords).where(and(eq(gameRecords.gameId, gameId), scope(viewer))).limit(1);
    return game;
  };

  async function writeEvents(gameId: GameId, inputs: readonly GameArchiveEventInput[], rewind?: readonly GameArchiveParticipantUpdate[]) {
    if (inputs.length === 0 && !rewind) return;
    const byId = new Map<string, GameArchiveEventInput>();
    for (const input of inputs) {
      const first = byId.get(input.id);
      byId.set(input.id, first ? {
        ...first, publicPayload: first.publicPayload ?? input.publicPayload,
        deliveries: [...input.deliveries ?? [], ...first.deliveries ?? []],
      } : input);
    }
    const rows = [...byId.values()].map(({ deliveries, ...event }) => ({
      ...event, gameId, payload: storeEventPayload(event.payload),
      publicPayload: event.publicPayload && storeEventPayload(event.publicPayload),
      deliveries: Object.fromEntries(Object.entries(archiveDeliveryMap(deliveries)).map(([id, value]) => [id, storeEventPayload(value)])),
    })).sort((left, right) => left.order - right.order);
    await database.transaction(async tx => {
      // 一个对局的公开和私人交付共用该行锁，保证并发重试不重分配已见位置。
      const [game] = await tx.select({ source: gameRecords.source, status: gameRecords.status, guestArchive: gameRecords.guestArchive }).from(gameRecords)
        .where(eq(gameRecords.gameId, gameId)).for('update');
      if (!game) throw new Error('game archive does not exist');
      if (rewind) {
        if (game.source !== 'live-storytelling' || game.status === 'finished') return;
        // 级联删除每个账号的送达顺序，再按重放观察到的顺序写回。
        await tx.delete(events).where(eq(events.gameId, gameId));
        await tx.execute(sql`
          update ${participants} as p set (role, alignment, alive) = (
            select snapshot.role, snapshot.alignment, snapshot.alive
            from jsonb_to_recordset(${JSON.stringify(rewind)}::jsonb)
              as snapshot("actorId" text, role text, alignment text, alive boolean)
            where snapshot."actorId" = p.actor_id
          )
          where p.game_id = ${gameId} and p.kind = 'player'
        `);
      }
      for (let index = 0; index < rows.length; index += EVENT_INSERT_BATCH) {
        await tx.insert(events).values(rows.slice(index, index + EVENT_INSERT_BATCH)).onConflictDoUpdate({
          target: [events.gameId, events.id],
          set: {
            publicPayload: sql`coalesce(${events.publicPayload}, excluded.public_payload)`,
            deliveries: sql`excluded.deliveries || ${events.deliveries}`,
          },
        });
      }
      if (game.guestArchive || !inputs.some(input => input.publicPayload || input.deliveries?.length)) return;
      const actors = await tx.select({ accountId: participants.accountId }).from(participants)
        .where(and(eq(participants.gameId, gameId), isNotNull(participants.accountId)));
      const accounts = new Set(actors.flatMap(actor => actor.accountId === null ? [] : [actor.accountId]));
      const grants = archiveEventGrants(inputs, accounts);
      for (let index = 0; index < grants.length; index += VIEW_INSERT_BATCH) {
        const batch = grants.slice(index, index + VIEW_INSERT_BATCH).map((grant, position) => ({
          account_id: grant.accountId, event_id: grant.eventId, is_public: grant.isPublic, position,
        }));
        await tx.execute(sql`
          with incoming as (
            select * from jsonb_to_recordset(${JSON.stringify(batch)}::jsonb)
              as grant_row(account_id text, event_id text, is_public boolean, position integer)
          ), unseen as (
            select incoming.* from incoming
            where not exists (
              select 1 from ${views}
              where ${views.gameId} = ${gameId} and ${views.accountId} = incoming.account_id
                and ${views.eventId} = incoming.event_id
            )
          ), viewer_heads as (
            select viewer.account_id, coalesce((
              select max(${views.order}) from ${views}
              where ${views.gameId} = ${gameId} and ${views.accountId} = viewer.account_id
            ), 0) as head
            from (select distinct account_id from unseen) viewer
          )
          insert into ${views} (game_id, account_id, view_order, event_id, is_public)
          select ${gameId}, unseen.account_id,
            viewer_heads.head + row_number() over (partition by unseen.account_id order by unseen.position),
            unseen.event_id, unseen.is_public
          from unseen join viewer_heads using (account_id)
        `);
      }
    });
  }

  return {
    async analysisActors(ids) {
      const { gameId, accountId, kind, role, actorType } = participants;
      return database.select({ gameId, accountId, kind, role, actorType }).from(participants)
        .where(inArray(gameId, [...ids]));
    },
    async start(input) {
      validateSimulationActors(input);
      const { participants: actors, starter, ...game } = input;
      await database.transaction(async tx => {
        const [inserted] = await tx.insert(gameRecords).values({
          ...game, status: 'running', starterDisplayName: starter?.displayName,
          starterUsername: starter && sql`(select username from ${schema.accounts} where id = ${starter.accountId})`,
        })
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
        const arrival = archiveAdmission(game, changes);
        await tx.update(gameRecords).set({ ...archiveUpdate(game, changes),
          ...(arrival && changes.admission?.guest ? { guestArchive: true } : {}) }).where(eq(gameRecords.gameId, gameId));
        if (arrival?.seat) {
          await tx.update(participants).set({ seat: null })
            .where(and(eq(participants.gameId, gameId), eq(participants.seat, arrival.seat)));
          await tx.insert(participants).values({ gameId, ...arrival }).onConflictDoUpdate({
            target: [participants.gameId, participants.actorId],
            set: { seat: arrival.seat, displayName: arrival.displayName },
          });
        }
        const confirm = changes.status === 'finished';
        if (game.status === 'finished' && !confirm) return;
        if (!changes.participants?.length) return;
        const actors = new Map((await tx.select().from(participants).where(eq(participants.gameId, gameId)))
          .map(actor => [actor.actorId, actor]));
        for (const update of changes.participants) {
          const actor = actors.get(update.actorId);
          if (!actor) continue;
          const next = archiveParticipantUpdate(actor, update, confirm);
          await tx.update(participants).set(next).where(and(eq(participants.gameId, gameId), eq(participants.actorId, update.actorId)));
          actors.set(update.actorId, { ...actor, ...next });
        }
      });
    },
    upsertEvents: (gameId, inputs) => writeEvents(gameId, inputs),
    rewindLiveGame: writeEvents,
    async list(viewer, query) {
      const limit = recordPageSize(query.limit, 100);
      const needle = query.query;
      const guest = sql`${gameRecords.deal}->'guest'`;
      const identity = query.identity;
      const identityFilter = !identity ? undefined
        : identity === 'all' ? or(eq(gameRecords.guestArchive, false), sql`${guest} is not null`)
        : identity === 'account' ? eq(gameRecords.guestArchive, false)
        : and(eq(gameRecords.guestArchive, true), identity === 'with-guests'
          ? sql`${guest} is not null` : sql`${guest}->>'identity' = ${identity}`);
      const match = viewer.kind === 'admin' && needle?.startsWith('@')
        ? eq(gameRecords.starterUsername, needle.slice(1).toLowerCase())
        : needle ? or(...[gameRecords.title, gameRecords.roomId, gameRecords.gameId,
            ...(viewer.kind === 'admin' ? [gameRecords.starterDisplayName, gameRecords.starterUsername,
              sql`${gameRecords.deal}->>'scriptName'`, sql`${guest}->>'codes'`] : []),
          ].map(field => sql`strpos(lower(${field}), lower(${needle})) > 0`)) : undefined;
      const rows = await database.select().from(gameRecords).where(and(
        scope(viewer), match,
        identityFilter,
        query.roomId ? eq(gameRecords.roomId, query.roomId as RoomId) : undefined,
        query.from !== undefined ? gte(gameRecords.startedAt, query.from) : undefined,
        query.until !== undefined ? lt(gameRecords.startedAt, query.until) : undefined,
        query.source && eq(gameRecords.source, query.source),
        query.roster && eq(gameRecords.roster, query.roster),
        query.storytellerType && eq(gameRecords.storytellerType, query.storytellerType),
        query.status && eq(gameRecords.status, query.status),
        query.interruptionReason && (query.interruptionReason === 'unknown'
          ? and(eq(gameRecords.status, 'interrupted'), isNull(gameRecords.interruptionReason))
          : eq(gameRecords.interruptionReason, query.interruptionReason)),
        query.after && sql`(${byArchiveTime}, ${byArchiveId}) < (${query.after.at}, ${query.after.gameId})`,
      )).orderBy(sql`${byArchiveTime} desc`, sql`${byArchiveId} desc`).limit(limit + 1);
      return recordsPage(rows.map(({ statsRecorded: _stats, guestArchive: _guest, ...game }) => projectArchiveSummary(game, viewer)), limit, archiveCursor);
    },
    async detail(viewer, gameId) {
      const stored = await find(viewer, gameId);
      if (!stored) return undefined;
      const { statsRecorded: _stats, guestArchive: _guest, ...game } = stored;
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
      const limit = recordPageSize(query.limit, 200);
      if (viewer.kind === 'participant' && !game.revealed) {
        const scope = 'visible';
        const after = query.after?.scope === scope ? query.after.order : 0;
        const payload = sql<StoredEventPayload>`case when ${views.isPublic} then ${events.publicPayload}
          else ${events.deliveries} -> ${viewer.accountId}::text end`;
        const rows = await database.select({ order: views.order, payload }).from(views)
          .innerJoin(events, and(eq(views.gameId, events.gameId), eq(views.eventId, events.id)))
          .where(and(eq(views.gameId, gameId), eq(views.accountId, viewer.accountId), gt(views.order, after)))
          .orderBy(asc(views.order)).limit(limit + 1);
        return { scope, ...recordsPage(rows.map(row => visibleArchiveEvent(row.order, readEventPayload(row.payload))),
          limit, ({ order }) => ({ scope, order })) };
      }
      const scope = 'full';
      const after = query.after?.scope === scope ? query.after.order : 0;
      const rows = await database.select({ id: events.id, order: events.order, payload: events.payload }).from(events)
        .where(and(eq(events.gameId, gameId), gt(events.order, after))).orderBy(asc(events.order)).limit(limit + 1);
      return { scope, ...recordsPage(rows.map(row => ({ ...row, payload: readEventPayload(row.payload) })), limit, ({ order }) => ({ scope, order })) };
    },
    async pruneGuests(before) {
      await database.delete(gameRecords).where(and(eq(gameRecords.guestArchive, true), lt(gameRecords.endedAt, before)));
    },
    async interruptRunning(endedAt, protectedGameIds = []) {
      const updated = database.$with('interrupted').as(
        database.update(gameRecords).set({ status: 'interrupted', endedAt, interruptionReason: 'server-restart' })
          .where(and(eq(gameRecords.status, 'running'), notInArray(gameRecords.gameId, protectedGameIds as GameId[])))
          .returning({ gameId: gameRecords.gameId }),
      );
      const [result] = await database.with(updated).select({ count: sql<number>`count(*)::int` }).from(updated);
      return result?.count ?? 0;
    },
  };
}

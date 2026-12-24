import { MAX_FAVORITE_GAMES } from '@ticktale/accounts';
import type { GameArchiveDetail, GameArchiveListQuery, GameArchiveSummary, GameArchiveViewer, GameHistory } from '@ticktale/accounts';
import type { GameId } from '@ticktale/core';
import type { GuestGame } from '@ticktale/persistence';
import type { AdminGameRecordSummaryDto, GameRecordListQuery } from '@ticktale/protocol';
import {
  adminGameRecordDetailSchema, adminGameRecordListSchema, gameRecordDetailSchema, gameRecordEventsQuerySchema,
  gameRecordEventsSchema, gameRecordListQuerySchema, gameRecordListSchema,
} from '@ticktale/protocol';
import { authenticate, guardRateLimitKey, parseBody, pathIdentifier, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

function guestSummary(game: GuestGame): AdminGameRecordSummaryDto {
  const { codes, identity, scriptName, seatCount, day: _day, ...summary } = game;
  return { ...summary, revealed: false, incomplete: false, guest: { codes, identity, scriptName, seatCount } };
}

async function adminPage(deps: HttpDependencies, query: GameArchiveListQuery, identity: GameRecordListQuery['identity']) {
  // 游客局按发牌索引列出，包括升级前仅剩摘要的局。共用归档不能再把同一局列一次。
  const { guestUsage } = deps;
  const ordinary = { ...query, excludeGuests: true };
  if (identity === 'account' || !guestUsage) {
    if (identity && identity !== 'account') return { items: [], nextCursor: null };
    return deps.gameArchive.list({ kind: 'admin' }, ordinary);
  }
  await guestUsage.flush();
  const [archive, guests] = await Promise.all([
    identity ? undefined : deps.gameArchive.list({ kind: 'admin' }, ordinary),
    guestUsage.repository.games({ ...query, identity: identity === 'with-guests' ? undefined : identity, limit: query.limit + 1 }),
  ]);
  const time = (row: AdminGameRecordSummaryDto) => row.startedAt ?? row.endedAt ?? 0;
  const all = [...archive?.items ?? [], ...guests.map(guestSummary)]
    .sort((a, b) => time(b) - time(a) || Buffer.compare(Buffer.from(b.gameId), Buffer.from(a.gameId)));
  const items = all.slice(0, query.limit);
  const last = items.at(-1);
  return { items, nextCursor: last && (archive?.nextCursor || all.length > query.limit)
    ? { at: time(last), gameId: last.gameId } : null };
}

function flags(history: GameHistory, id: GameId) {
  const favorited = history.favorites.some(ref => ref.gameId === id);
  return { favorited, canFavorite: favorited || history.recent.some(ref => ref.gameId === id) };
}

async function favoritePage(deps: HttpDependencies, viewer: GameArchiveViewer, history: GameHistory, q: GameArchiveListQuery) {
  const details = await Promise.all(history.favorites.slice(0, MAX_FAVORITE_GAMES).map(ref => deps.gameArchive.detail(viewer, ref.gameId)));
  const time = (game: GameArchiveSummary) => game.startedAt ?? game.endedAt ?? 0;
  const rows = details.filter((row): row is GameArchiveDetail => !!row)
    .filter(row => (!q.source || q.source === row.source) && (!q.roster || q.roster === row.roster)
      && (!q.storytellerType || q.storytellerType === row.storytellerType) && (!q.status || q.status === row.status)
      && (!q.after || time(row) < q.after.at || time(row) === q.after.at && row.gameId < q.after.gameId))
    .sort((a, b) => time(b) - time(a) || (a.gameId < b.gameId ? 1 : a.gameId > b.gameId ? -1 : 0));
  const items = rows.slice(0, q.limit).map(({ participants: _actors, ...summary }) => summary);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > items.length && last ? { at: time(last), gameId: last.gameId } : null };
}

export async function readGameRecords(route: RouteRequest, deps: HttpDependencies, viewer: GameArchiveViewer, match: RegExpExecArray) {
  const { res, url } = route;
  const params = Object.fromEntries(url.searchParams);
  if (Object.keys(params).length !== url.searchParams.size) throw new HttpError(400, 'invalid-request', 'duplicate query parameter');
  const gameId = match[1] && pathIdentifier(match[1]) as GameId;
  const missing = () => new HttpError(404, 'game-record-not-found', 'game not found');
  if (gameId && match[2]) {
    const { limit, scope, afterOrder } = parseBody(gameRecordEventsQuerySchema, params);
    const page = await deps.gameArchive.events(viewer, gameId, { limit, ...(scope && { after: { scope, order: afterOrder! } }) });
    if (!page) throw missing();
    sendJson(res, 200, gameRecordEventsSchema.parse(page));
  } else if (gameId) {
    if (url.search) throw new HttpError(400, 'invalid-request', 'unexpected detail query');
    const detail = await deps.gameArchive.detail(viewer, gameId);
    if (viewer.kind === 'admin' && deps.guestUsage) {
      await deps.guestUsage.flush();
      const [game, room] = await Promise.all([
        deps.guestUsage.repository.game(gameId),
        deps.guestUsage.repository.history({ gameId, spaces: false, limit: 1, offset: 0 }),
      ]);
      if (!game && !detail) throw missing();
      const latest = room.items[0];
      sendJson(res, 200, adminGameRecordDetailSchema.parse({
        ...detail, ...(game && guestSummary(game)), participants: detail?.participants ?? [],
        incomplete: detail?.incomplete ?? true, revealed: detail?.revealed ?? false,
        ...(latest && { spaceId: latest.spaceId, progress: latest.phase }),
      }));
      return true;
    }
    if (!detail) throw missing();
    if (viewer.kind === 'admin') sendJson(res, 200, adminGameRecordDetailSchema.parse(detail));
    else sendJson(res, 200, gameRecordDetailSchema.parse({ ...detail, ...flags(await deps.gameStats.getHistory(viewer.accountId), gameId) }));
  } else {
    const { limit, afterAt, afterGameId, favorites, identity, ...filters } = parseBody(gameRecordListQuerySchema, params);
    const query = { limit, ...filters, ...(afterGameId && { after: { at: afterAt!, gameId: afterGameId as GameId } }) };
    if (viewer.kind === 'admin') {
      if (favorites !== undefined) throw new HttpError(400, 'invalid-request', 'unexpected favorites filter');
      sendJson(res, 200, adminGameRecordListSchema.parse(await adminPage(deps, query, identity)));
    } else {
      if (filters.query !== undefined || identity) throw new HttpError(400, 'invalid-request', 'unexpected search filter');
      const history = await deps.gameStats.getHistory(viewer.accountId);
      const page = favorites ? await favoritePage(deps, viewer, history, query) : await deps.gameArchive.list(viewer, query);
      sendJson(res, 200, gameRecordListSchema.parse({
        ...page, items: page.items.map(game => ({ ...game, ...flags(history, game.gameId) })),
      }));
    }
  }
  return true;
}

export async function handleGameRecordsRoutes(route: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) {
  const match = /^\/api\/games(?:\/([^/]+)(\/events)?)?$/.exec(route.path);
  if (route.method !== 'GET' || !match) return false;
  const actor = await authenticate(route.req, deps);
  guardRateLimitKey(limiter, 'records:' + actor.id);
  return readGameRecords(route, deps, { kind: 'participant', accountId: actor.id }, match);
}

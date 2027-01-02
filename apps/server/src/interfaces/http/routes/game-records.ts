import { MAX_FAVORITE_GAMES } from '@ticktale/accounts';
import type { GameArchiveDetail, GameArchiveListQuery, GameArchiveSummary, GameArchiveViewer, GameHistory } from '@ticktale/accounts';
import type { GameId } from '@ticktale/core';
import { filteredGames } from '../../../application/records/analytics.js';
import { dateRange } from '../../../application/records/mode-usage.js';
import {
  adminGameRecordDetailSchema, adminGameRecordListSchema, gameRecordDetailSchema, gameRecordEventsQuerySchema,
  gameRecordEventsSchema, gameRecordListQuerySchema, gameRecordListSchema,
} from '@ticktale/protocol';
import { authenticate, guardRateLimitKey, parseBody, pathIdentifier, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

function adminRecord<T extends GameArchiveSummary>(game: T) {
  const { deal, progress, ...row } = game;
  return {
    ...row, ...(progress && { progress }),
    ...(deal?.depth && { depth: deal.depth }),
    ...(deal?.activity && { activity: { bins: deal.activity.bins, lastAt: deal.activity.lastAt } }),
    ...(deal && { seatCount: deal.seatCount }),
    ...(deal?.scriptName && { scriptName: deal.scriptName }),
    ...(deal?.voiceMembers !== undefined && { voiceMembers: deal.voiceMembers }),
    ...(deal?.guest && { guest: deal.guest }),
  };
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
    if (!detail) throw missing();
    if (viewer.kind === 'admin') sendJson(res, 200, adminGameRecordDetailSchema.parse(adminRecord(detail)));
    else sendJson(res, 200, gameRecordDetailSchema.parse({ ...detail, ...flags(await deps.gameStats.getHistory(viewer.accountId), gameId) }));
  } else {
    const { limit, afterAt, afterGameId, favorites, identity, period, roomId, fromDate, toDate,
      dealt, stage, alive, minDay, span, activity, script, role, seats, ...filters } = parseBody(gameRecordListQuerySchema, params);
    const extra = { dealt, stage, alive, minDay, span, activity, script, role, seats };
    const query = { limit, ...filters, ...(afterGameId && { after: { at: afterAt!, gameId: afterGameId as GameId } }) };
    if (viewer.kind === 'admin') {
      if (favorites !== undefined) throw new HttpError(400, 'invalid-request', 'unexpected favorites filter');
      const range = dateRange({ period, fromDate, toDate }, deps.now?.() ?? Date.now());
      const page = await filteredGames(deps.gameArchive, {
        ...query, identity: identity ?? 'all', roomId, ...(range && { from: range.from, until: range.until }),
      }, extra);
      sendJson(res, 200, adminGameRecordListSchema.parse({ ...page, items: page.items.map(adminRecord) }));
    } else {
      if (filters.query !== undefined || identity || period || fromDate || toDate || roomId || filters.interruptionReason
        || Object.values(extra).some(v => v !== undefined)) throw new HttpError(400, 'invalid-request', 'unexpected search filter');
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

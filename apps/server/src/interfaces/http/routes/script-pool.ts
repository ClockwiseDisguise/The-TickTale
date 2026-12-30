import { randomUUID } from 'node:crypto';
import { MAX_CUSTOM_SCRIPTS, type AccountProfile, type PoolResult } from '@ticktale/accounts';
import { createCharacterRegistry, officialCharacters } from '@ticktale/characters';
import { scriptFeasibility, SETUP_TEAMS } from '@ticktale/core';
import {
  POOL_PAGE_SIZE, scriptPoolActionSchema, scriptPoolPageSchema, scriptPoolQuerySchema, type ScriptPoolAction,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import { authenticate, guardRateLimit, guardRateLimitKey, parseBody, sendJson, type RouteRequest } from '../context.js';
import { readCookie } from '../cookies.js';
import type { HttpDependencies } from '../dependencies.js';
import { HttpError } from '../errors.js';
import type { RateLimiter } from '../rate-limit.js';

const registry = createCharacterRegistry(officialCharacters);

async function publish(deps: HttpDependencies, actor: AccountProfile, input: Extract<ScriptPoolAction, { action: 'publish' }>, now: number) {
  const source = await deps.customScripts.get(actor.id, input.sourceId);
  if (!source.held) throw new HttpError(403, 'script-forbidden', 'not held');
  if (source.updatedAt !== input.sourceUpdatedAt) throw new HttpError(409, 'version-conflict', 'source changed');
  const { name, roles, minPlayers, maxPlayers } = source;
  if (!roles.every(id => SETUP_TEAMS.some(team => registry.get(id)?.team === team))) {
    throw new HttpError(400, 'script-unplayable', 'unavailable role');
  }
  const playable = scriptFeasibility(source, registry).players
    .filter(p => p.playable || p.manualOnly).map(p => p.players);
  if (!playable.length) throw new HttpError(400, 'script-unplayable', 'no player count');
  return deps.scriptPool.publish({
    entry: {
      id: randomUUID(), publisherId: actor.id, sourceId: input.sourceId, publishedAt: now, status: 'published',
      revision: input.previous + 1, description: input.description,
      snapshot: {
        name, roles, minPlayers, maxPlayers, playable, publisher: actor.displayName,
        author: source.origin?.author ?? source.creatorDisplayName ?? '已注销账号',
      },
    },
    sourceUpdatedAt: input.sourceUpdatedAt, previous: input.previous, restoring: input.restoring, limit: MAX_CUSTOM_SCRIPTS,
  });
}

function checkResult(result: PoolResult) {
  switch (result) {
    case 'ok': return;
    case 'forbidden': throw new HttpError(403, 'script-forbidden', result);
    case 'missing': throw new HttpError(404, 'script-not-found', result);
    case 'conflict': throw new HttpError(409, 'version-conflict', result);
    case 'removed': throw new HttpError(403, 'publication-removed', result);
    case 'library-full': throw new HttpError(409, 'script-limit-reached', result);
    case 'pool-full': throw new HttpError(409, 'publication-limit-reached', result);
  }
}

export async function handleScriptPool({ path, method, req, res, url }: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) {
  if (path !== '/api/script-pool') return false;
  // 仅公共列表允许匿名访问。已过期的账号会话仍按原有登录流程处理。
  const actor = method === 'GET' && !readCookie(req.headers.cookie, deps.cookieName) ? undefined : await authenticate(req, deps);
  if (actor) guardRateLimitKey(limiter, 'scripts:' + actor.id);
  else guardRateLimit(limiter, req, path);
  if (method === 'GET') {
    const params = [...url.searchParams];
    if (new Set(url.searchParams.keys()).size !== params.length) throw new HttpError(400, 'invalid-request', 'duplicate query');
    const query = parseBody(scriptPoolQuerySchema, Object.fromEntries(params.map(([key, value]) =>
      [key, (key === 'players' || key === 'offset') && /^\d+$/.test(value) ? Number(value) : value])));
    if (query.scope !== 'all' && !actor) throw new HttpError(401, 'unauthenticated', 'login required');
    const admin = actor?.role === 'admin';
    if (query.scope === 'reported' && !admin) throw new HttpError(403, 'forbidden', 'admin required');
    const page = await deps.scriptPool.list(actor && { id: actor.id, admin }, { ...query, limit: POOL_PAGE_SIZE });
    sendJson(res, 200, scriptPoolPageSchema.parse(page));
    return true;
  }
  if (method !== 'POST' || !actor) return false;
  const input = parseBody<ScriptPoolAction>(scriptPoolActionSchema, await readJsonBody(req, deps.bodyLimitBytes));
  const now = (deps.now ?? Date.now)();
  const result = input.action === 'publish' ? await publish(deps, actor, input, now)
    : await deps.scriptPool.act({ id: actor.id, admin: actor.role === 'admin' },
      input.action === 'collect' ? { ...input, copyId: randomUUID(), now, limit: MAX_CUSTOM_SCRIPTS } : input);
  checkResult(result);
  sendJson(res, 200, { ok: true });
  return true;
}

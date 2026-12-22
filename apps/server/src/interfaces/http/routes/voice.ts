import { isRoomCode } from '@ticktale/core';
import { voiceDashboard, voiceRoomAction, voiceUpdate } from '@ticktale/protocol/voice';
import { readJsonBody } from '../body.js';
import { authenticateRoom, guardRateLimitKey, parseBody, requireAdmin, sendJson, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';
import { HttpError } from '../errors.js';
import type { RateLimiter } from '../rate-limit.js';

export async function handleVoiceRoutes({ req, res, method, path, url }: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) {
  const voice = deps.voiceService;
  if (method === 'GET' && path === '/api/voice') {
    const id = url.searchParams.get('roomId') ?? '';
    const access = voice && isRoomCode(id) ? await voice.access(id, (await authenticateRoom(req, deps)).id) : { enabled: false };
    sendJson(res, 200, access);
    return true;
  }
  const host = method === 'PUT' && path === '/api/voice/room';
  const admin = '/api/admin/voice';
  if (!host && path !== admin && path !== admin + '/room' && path !== admin + '/stop') return false;
  const actor = host ? await authenticateRoom(req, deps) : await requireAdmin(req, deps);
  guardRateLimitKey(limiter, (host ? 'voice-host:' : 'admin:') + actor.id);
  if (!voice) throw new HttpError(503, 'invalid-configuration', 'voice not configured');
  const body = () => readJsonBody(req, Math.min(16384, deps.bodyLimitBytes));
  if (path === admin && method === 'GET') {
    sendJson(res, 200, voiceDashboard.parse(await voice.dashboard()));
    return true;
  }
  if (host || (path === admin + '/room' && method === 'PUT')) {
    const input = parseBody(voiceRoomAction, await body());
    const result = await voice.pause(input, host ? actor.id : undefined);
    if (result === 'missing') throw new HttpError(404, 'room-not-found', 'room not found');
    if (result === 'forbidden') throw new HttpError(403, 'forbidden', 'voice control denied');
    if (host) { sendJson(res, 200, await voice.access(input.roomId, actor.id)); return true; }
  } else if ((path === admin && method === 'PUT') || (path === admin + '/stop' && method === 'POST')) {
    const payload = await body();
    const result = await voice.save(method === 'POST' ? undefined : parseBody(voiceUpdate, payload));
    if (result === 'conflict') throw new HttpError(409, 'version-conflict', 'stale settings');
    if (result === 'failed') throw new HttpError(503, 'internal-error', 'settings could not be written');
  } else return false;
  sendJson(res, 200, voiceDashboard.parse(await voice.dashboard()));
  return true;
}

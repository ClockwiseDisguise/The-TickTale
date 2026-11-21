import { accountProfileSchema, soloGameOperationSchema, soloGameResponseSchema } from '@ticktale/protocol';
import { SoloGameError } from '../../application/services/solo-game.js';
import { readJsonBody } from '../body.js';
import { authenticate, parseBody, pathIdentifier, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';

export async function handleSoloGameRoutes({ req, res, method, path }: RouteRequest, deps: HttpDependencies): Promise<boolean> {
  if (path !== '/api/solo-games' && !path.startsWith('/api/solo-games/')) return false;
  if (!deps.soloGame) throw new HttpError(404, 'room-not-found', 'solo game is unavailable');
  const owner = accountProfileSchema.parse(await authenticate(req, deps));
  deps.release?.noteLegacy(method === 'GET' ? 'read' : path === '/api/solo-games' ? 'create' : 'operate');
  try {
    let response;
    if (path === '/api/solo-games' && method === 'GET') response = await deps.soloGame.mine(owner);
    else if (path === '/api/solo-games' && method === 'POST') {
      const body = await readJsonBody(req, deps.bodyLimitBytes);
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) throw new HttpError(400, 'invalid-request', 'invalid create body');
      if (deps.release?.draining()) {
        const current = await deps.soloGame.mine(owner);
        if (!current.state) throw new HttpError(503, 'game-busy', '维护排空中，暂时无法开新局');
        response = current;
      } else response = await deps.soloGame.create(owner);
    } else if (method === 'POST' && /^\/api\/solo-games\/[^/]+$/.test(path)) {
      const id = pathIdentifier(path.slice('/api/solo-games/'.length));
      const input = parseBody(soloGameOperationSchema, await readJsonBody(req, deps.bodyLimitBytes));
      if (input.type === 'restart' && deps.release?.draining()) throw new HttpError(503, 'game-busy', '维护排空中，暂时无法重新开局');
      response = await deps.soloGame.operate(owner, id, input);
    } else throw new HttpError(405, 'invalid-request', 'unsupported solo operation');
    sendJson(res, 200, soloGameResponseSchema.parse(response));
  } catch (error) {
    if (error instanceof SoloGameError) throw new HttpError(error.status, error.code, error.message);
    throw error;
  }
  return true;
}

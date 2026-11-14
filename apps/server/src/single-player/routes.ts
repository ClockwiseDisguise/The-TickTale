import type { IncomingMessage, ServerResponse } from 'node:http';
import { accountProfileSchema, simulationCreateSchema, simulationOperationSchema, simulationResponseSchema } from '@ticktale/protocol';
import { authenticate, parseBody, pathIdentifier, sendJson } from '../http/context.js';
import type { SessionAuthDeps } from '../http/context.js';
import { readJsonBody } from '../http/body.js';
import { HttpError } from '../http/errors.js';
import { createSinglePlayerService, SinglePlayerError } from './service.js';

interface RouteDeps extends SessionAuthDeps {
  readonly singlePlayer?: ReturnType<typeof createSinglePlayerService>;
  readonly bodyLimitBytes: number;
}

export async function handleSinglePlayerRoute(req: IncomingMessage, res: ServerResponse, path: string, deps: RouteDeps): Promise<boolean> {
  if (path !== '/api/single-player' && !path.startsWith('/api/single-player/')) return false;
  if (!deps.singlePlayer) throw new HttpError(404, 'room-not-found', 'simulation is unavailable');
  const owner = accountProfileSchema.parse(await authenticate(req, deps));
  let response;
  try {
    if (path === '/api/single-player' && req.method === 'GET') {
      response = await deps.singlePlayer.mine(owner);
    } else if (path === '/api/single-player' && req.method === 'POST') {
      parseBody(simulationCreateSchema, await readJsonBody(req, deps.bodyLimitBytes));
      response = await deps.singlePlayer.create(owner);
    } else if (req.method === 'POST' && /^\/api\/single-player\/[^/]+$/.test(path)) {
      const id = pathIdentifier(path.slice('/api/single-player/'.length));
      const operation = parseBody(simulationOperationSchema, await readJsonBody(req, deps.bodyLimitBytes));
      response = await deps.singlePlayer.operate(owner, id, operation);
    } else {
      throw new HttpError(405, 'invalid-request', 'unsupported simulation method');
    }
  } catch (error) {
    if (error instanceof SinglePlayerError) throw new HttpError(error.status, error.code, error.message);
    throw error;
  }
  sendJson(res, 200, simulationResponseSchema.parse(response));
  return true;
}

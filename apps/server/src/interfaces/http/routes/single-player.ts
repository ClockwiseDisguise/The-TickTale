import { accountProfileSchema, liveSaveCommandSchema, liveSaveListSchema, simulationCreateSchema, simulationModeSchema, simulationOperationSchema, simulationResponseSchema } from '@ticktale/protocol';
import { authenticate, parseBody, pathIdentifier, sendJson } from '../context.js';
import type { RouteRequest, SessionAuthDeps } from '../context.js';
import { readJsonBody } from '../body.js';
import { HttpError } from '../errors.js';
import { SinglePlayerError, type createSinglePlayerService } from '../../../application/simulator/single-player.js';

interface RouteDeps extends SessionAuthDeps {
  readonly singlePlayer?: ReturnType<typeof createSinglePlayerService>;
  readonly bodyLimitBytes: number;
}

export async function handleSinglePlayerRoutes({ req, res, path, url }: RouteRequest, deps: RouteDeps): Promise<boolean> {
  if (path !== '/api/single-player' && !path.startsWith('/api/single-player/')) return false;
  if (!deps.singlePlayer) throw new HttpError(404, 'room-not-found', 'simulation is unavailable');
  const owner = accountProfileSchema.parse(await authenticate(req, deps));
  let response;
  try {
    if (path === '/api/single-player/demo-hint' && req.method === 'POST') {
      sendJson(res, 200, { show: await deps.singlePlayer.claimDemoHint(owner) });
      return true;
    }
    if (path === '/api/single-player/saves' && req.method === 'GET') {
      sendJson(res, 200, liveSaveListSchema.parse({ items: await deps.singlePlayer.listSaves(owner) }));
      return true;
    } else if (path === '/api/single-player/saves' && req.method === 'POST') {
      const command = parseBody(liveSaveCommandSchema, await readJsonBody(req, deps.bodyLimitBytes));
      response = await deps.singlePlayer.manageSave(owner, command);
    } else if (path === '/api/single-player' && req.method === 'GET') {
      const mode = parseBody(simulationModeSchema, url.searchParams.get('mode') ?? 'manual');
      response = await deps.singlePlayer.mine(owner, mode);
    } else if (path === '/api/single-player' && req.method === 'POST') {
      const input = parseBody(simulationCreateSchema, await readJsonBody(req, deps.bodyLimitBytes));
      response = await deps.singlePlayer.create(owner, input);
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

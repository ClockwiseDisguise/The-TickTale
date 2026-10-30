import { createServer, type Server } from 'node:http';
import { mountLiveWebSocket } from '@ticktale/communication';
import { createLiveApplication, type ApplicationOptions } from './application.js';
import { createHttpHandler, type HttpOptions } from './http.js';

export interface LiveServerOptions extends ApplicationOptions, HttpOptions {}

/** The only composition root: communication receives application ports, never engines. */
export function createLiveServer(options: LiveServerOptions = {}): Server {
  const container = createLiveApplication(options);
  const handler = createHttpHandler(container.application, container.accounts, container.sessions, options);
  const server = createServer((request, response) => { void handler(request, response); });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  const unmount = mountLiveWebSocket(server, container.application, { allowedOrigins: options.allowedOrigins, now: options.now });
  let stopped = false;
  const shutdown = () => { if (!stopped) { stopped = true; unmount(); container.dispose(); } };
  const close = server.close.bind(server);
  server.close = callback => { shutdown(); return close(callback); };
  server.once('close', shutdown);
  return server;
}

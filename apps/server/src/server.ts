import { createServer as createNodeServer, type Server } from 'node:http';
import { mountWebSocket } from '@ticktale/communication';
import { createApplication, type ApplicationOptions } from './application/create-application.js';
import { createCaptchaService, type CaptchaService } from './captcha/captcha-service.js';
import { createAccountContainer, type AccountContainer } from './composition/container.js';
import { readServerConfig, type ServerConfig } from './config/env.js';
import { createHttpHandler } from './http/handler.js';
import { consoleLogger, type Logger } from './logger.js';
import { createSinglePlayerService } from './application/services/single-player.js';
import { createSoloGameService } from './application/services/solo-game.js';
import { createLlmPlayer, type ChatFetch } from '@ticktale/llm';
import type { AccountId } from '@ticktale/core';
import { createPlayerWikiKnowledge } from './application/services/player-wiki-knowledge.js';

export interface ServerOptions extends ApplicationOptions {
  readonly config?: ServerConfig;
  /** Ownership transfers to the server, including shutdown. */
  readonly container?: AccountContainer;
  readonly captcha?: CaptchaService;
  readonly logger?: Logger;
  /** Trusted host override. The server owns the Wiki cache and disposes it with the server. */
  readonly createWikiKnowledge?: typeof createPlayerWikiKnowledge;
  /** Trusted host transport for solo-player model requests. */
  readonly playerFetch?: ChatFetch;
}
export interface ApplicationServer extends Server { shutdown(): Promise<void> }

/** HTTP, sockets, manager and storage share this one composition and lifetime. */
export async function createServer(options: ServerOptions = {}): Promise<ApplicationServer> {
  const config = options.config ?? readServerConfig();
  const logger = options.logger ?? consoleLogger;
  const now = options.now ?? Date.now;
  const container = options.container ?? await createAccountContainer(config, logger, { now });
  let runtime: ReturnType<typeof createApplication> | undefined;
  let unmount: (() => void) | undefined;
  let server: ApplicationServer | undefined;
  let singlePlayer: ReturnType<typeof createSinglePlayerService> | undefined;
  let soloGame: ReturnType<typeof createSoloGameService> | undefined;
  let wikiKnowledge: ReturnType<typeof createPlayerWikiKnowledge> | undefined;
  try {
    const wiki = (options.createWikiKnowledge ?? createPlayerWikiKnowledge)({ now });
    wikiKnowledge = wiki;
    const appOptions = { ...options, now, logger };
    runtime = createApplication(container, config.cookieName, appOptions);
    singlePlayer = createSinglePlayerService({
      now,
      createRuntime: (now, progression) => createApplication(container, config.cookieName, {
        ...appOptions, ...progression, now, manualClock: false, recordGame: false,
      }),
    });
    soloGame = createSoloGameService({
      now,
      createRuntime: (now, usage) => createApplication(container, config.cookieName, { ...appOptions, now, manualClock: true, recordGame: false,
        onModelRequest: usage?.onRequest, storytellerSignal: usage?.signal }),
      createPlayer: (owner, now, usage) => createLlmPlayer({
        loadCredentials: () => container.aiSettings.credentials(owner.id as AccountId),
        loadRoleAdvice: wiki.load,
        fetch: options.playerFetch,
        now,
        onRequest: usage?.onRequest,
      }),
      onUsage: summary => logger.info(`solo game usage ${JSON.stringify(summary)}`),
      onFailure: message => logger.warn(message),
    });
    const handler = createHttpHandler({ ...config, ...container, application: runtime.application,
      invitations: runtime.invitations, publishAccountEvent: runtime.publishAccountEvent,
      roomAdministration: runtime.roomAdministration,
      captcha: options.captcha ?? createCaptchaService({ now }), logger, singlePlayer, soloGame });
    server = createNodeServer(handler) as ApplicationServer;
    server.requestTimeout = 15_000;
    server.headersTimeout = 10_000;
    unmount = mountWebSocket(server, runtime.application, { allowedOrigins: config.corsOrigins, now });
  } catch (error) {
    const errors: unknown[] = [error];
    for (const cleanup of [() => unmount?.(), () => soloGame?.dispose(), () => wikiKnowledge?.dispose(),
      () => singlePlayer?.dispose(), () => runtime?.dispose(), () => container.close()]) {
      try { await cleanup(); } catch (failure) { errors.push(failure); }
    }
    throw errors.length === 1 ? error : new AggregateError(errors, 'Server initialization failed');
  }
  const active = server;
  const nodeClose = active.close.bind(active);
  let closing: Promise<void> | undefined;
  active.shutdown = () => closing ??= (async () => {
    const errors: unknown[] = [];
    // Detach transport first so no cleanup-triggered room notification sends new work.
    for (const cleanup of [() => unmount?.(), () => soloGame?.dispose(), () => wikiKnowledge?.dispose(),
      () => singlePlayer?.dispose(), () => runtime?.dispose(),
      () => new Promise<void>((resolve, reject) => {
        active.closeAllConnections();
        nodeClose(error => error && (!('code' in error) || error.code !== 'ERR_SERVER_NOT_RUNNING') ? reject(error) : resolve());
      }), () => container.close()]) {
      try { await cleanup(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw errors.length === 1 ? errors[0] : new AggregateError(errors, 'Server shutdown failed');
  })();
  active.close = callback => {
    void active.shutdown().then(() => callback?.(), error => {
      if (callback) callback(error instanceof Error ? error : new Error('Server shutdown failed'));
      else logger.error('server shutdown failed', error);
    });
    return active;
  };
  return active;
}

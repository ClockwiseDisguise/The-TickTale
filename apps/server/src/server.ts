import { createServer as createNodeServer, type Server } from 'node:http';
import { networkContext } from './application/records/network-usage.js';
import { mountWebSocket } from '@ticktale/communication';
import { createPublicVoice } from './application/voice/public-voice.js';
import { createApplication, type ApplicationOptions } from './application/create-application.js';
import { createCaptchaService, type CaptchaService } from './application/accounts/captcha/captcha-service.js';
import { createAccountContainer, type AccountContainer } from './infrastructure/account-container.js';
import { readServerConfig, type ServerConfig } from './infrastructure/env.js';
import { createHttpHandler } from './interfaces/http/handler.js';
import { createSocketTickets } from './interfaces/http/socket-tickets.js';
import { modelFetch } from './infrastructure/model-fetch.js';
import { consoleLogger, safeFailure, type Logger } from './infrastructure/logger.js';
import { createSinglePlayerService } from './application/simulator/single-player.js';
import { createGuestStorytellers } from './application/simulator/guest-storyteller.js';
import { createRoomGuests } from './application/rooms/guest-sessions.js';
import { createInMemoryGuestStoryStore, createInMemoryModeUsageRepository, createInMemoryRoomHistory, createInMemoryStorySaveRepository } from '@ticktale/persistence';
import { createModeUsage } from './application/records/mode-usage.js';
import { PROTOCOL_VERSION } from '@ticktale/protocol';
import type { ChatFetch } from '@ticktale/llm';
import { createRoomPlayerModel } from './application/ai-player/runtime/room-player-model.js';
import { createOwnerAiCredentials } from './application/ai-player/runtime/owner-ai-credentials.js';
import type { AccountId } from '@ticktale/core';
import { createReleaseGate } from './infrastructure/release-gate.js';
import { createOfficialRegistry } from '@ticktale/characters';
import { startupPlayerTiming } from './application/ai-player/runtime/player-timing.js';
import { loadRoomPlayerContent, roomPlayerBundle } from './application/ai-player/runtime/player-content.js';

export interface ServerOptions extends Omit<ApplicationOptions, 'playerContent' | 'simulationOwner' | 'recordingNow' | 'savedSimulation' | 'liveStorytelling' | 'roomGuests' | 'guestTracking' | 'onStoryDeal' | 'onGuestRoomAction' | 'onAccountRoomAction'> {
  readonly config?: ServerConfig;
  /** Ownership transfers to the server, including shutdown. */
  readonly container?: AccountContainer;
  readonly captcha?: CaptchaService;
  readonly logger?: Logger;
  /** Trusted host transport for player model requests. */
  readonly playerFetch?: ChatFetch;
  readonly releaseDrainFile?: string | URL;
  readonly releaseStampFile?: string | URL;
  readonly releaseVerificationFile?: string | URL;
}
export interface ApplicationServer extends Server { shutdown(): Promise<void> }

/** HTTP, sockets, manager and storage share this one composition and lifetime. */
export async function createServer(options: ServerOptions = {}): Promise<ApplicationServer> {
  const config = options.config ?? readServerConfig();
  const logger = options.logger ?? consoleLogger;
  const now = options.now ?? Date.now;
  const container = options.container ?? await createAccountContainer(config, logger, { now });
  const usage = createModeUsage(container.modeUsage ?? createInMemoryModeUsageRepository(container.gameArchive), now, logger);
  const storySaves = container.storySaves ?? createInMemoryStorySaveRepository();
  const roomHistory = options.roomHistory ?? container.roomHistory ?? createInMemoryRoomHistory();
  let runtime: ReturnType<typeof createApplication> | undefined;
  let retentionTimer: ReturnType<typeof setInterval> | undefined;
  let expiring: Promise<void> | undefined;
  let unmount: (() => void) | undefined;
  let server: ApplicationServer | undefined;
  let singlePlayer: ReturnType<typeof createSinglePlayerService> | undefined;
  let guestStorytellers: ReturnType<typeof createGuestStorytellers> | undefined;
  try {
    const withRequest = await networkContext(usage.repository, config.host);
    const release = createReleaseGate({ now, marker: options.releaseDrainFile, stamp: options.releaseStampFile, verification: options.releaseVerificationFile });
    const registry = options.registry ?? createOfficialRegistry();
    const playerContent = await loadRoomPlayerContent(registry.all().map(role => role.id));
    const envTiming = {
      ...(config.llmTimeouts?.actionTurnDeadlineMs !== undefined && { actionTurnDeadlineMs: config.llmTimeouts.actionTurnDeadlineMs }),
      ...(config.llmTimeouts?.optionalTurnDeadlineMs !== undefined && { optionalTurnDeadlineMs: config.llmTimeouts.optionalTurnDeadlineMs }),
    };
    const playerTiming = Object.keys(envTiming).length || options.playerTiming
      ? { ...envTiming, ...options.playerTiming } : undefined;
    const effectiveTiming = startupPlayerTiming(playerTiming);
    const build = release.status().build;
    if (build && build.playerBundleSha256 !== roomPlayerBundle(playerContent, effectiveTiming).playerBundleSha256) {
      throw new Error('已加载的玩家资料与发布指纹不一致');
    }
    const storytellerTimeouts = {
      ...(config.llmTimeouts?.storytellerTimeoutMs !== undefined && { timeoutMs: config.llmTimeouts.storytellerTimeoutMs }),
      ...(config.llmTimeouts?.storytellerThinkingTimeoutMs !== undefined && { thinkingTimeoutMs: config.llmTimeouts.storytellerThinkingTimeoutMs }),
      ...(config.llmTimeouts?.storytellerTotalBudgetMs !== undefined && { totalBudgetMs: config.llmTimeouts.storytellerTotalBudgetMs }),
    };
    const appOptions = { ...options, registry, playerContent, now, logger,
      ...(playerTiming && { playerTiming }),
      ...((Object.keys(storytellerTimeouts).length || options.storytellerTimeouts) && {
        storytellerTimeouts: { ...storytellerTimeouts, ...options.storytellerTimeouts },
      }),
      ...(build && { releaseBuild: {
        ...build, protocolVersion: PROTOCOL_VERSION,
      } }) };
    const createRoomPlayer: NonNullable<ApplicationOptions['createRoomPlayer']> = options.createRoomPlayer ?? (binding => {
      const ownerCreds = createOwnerAiCredentials({
        services: container,
        ownerId: binding.ownerId as AccountId,
        aiSeatCount: binding.aiSeatCount,
        onTrialBlocked: binding.onTrialBlocked,
        fetch: options.playerFetch ?? modelFetch, trackSettlement: binding.trackSettlement, logger,
      });
      const player = createRoomPlayerModel({
        loadCredentials: binding.wrapCredentials ? binding.wrapCredentials(ownerCreds.loadCredentials) : ownerCreds.loadCredentials,
        scriptRoleIds: binding.scriptRoleIds, scriptRoles: binding.scriptRoles, inputCapacityChars: config.inputCapacityChars,
        timeoutMs: config.llmTimeouts?.playerTimeoutMs,
        thinkingTimeoutMs: config.llmTimeouts?.playerThinkingTimeoutMs,
        speechMinRemainingMs: config.llmTimeouts?.playerSpeechMinRemainingMs,
        thinkingSpeechMinRemainingMs: config.llmTimeouts?.playerThinkingSpeechMinRemainingMs,
        totalBudgetMs: config.llmTimeouts?.playerTotalBudgetMs,
        fetch: ownerCreds.fetch, now, onTrace: binding.onTrace,
        onRequest: ownerCreds.wrapOnRequest(binding.onRequest),
        reserveAttempt: ownerCreds.wrapReserveAttempt(binding.reserveAttempt),
      }, playerContent);
      return {
        speak: (...args) => ownerCreds.run(() => player.speak(...args)),
        decide: (...args) => ownerCreds.run(() => player.decide(...args)),
      };
    });
    // Account-maintenance CLIs and simulator runtimes share storage; only the room server owns crash recovery.
    const retentionMs = (config.llmTraceRetentionDays ?? 7) * 86_400_000;
    const roomGuests = createRoomGuests(config.cookieName, now, usage.tracking);
    guestStorytellers = createGuestStorytellers(now, (clock, progression) =>
      createApplication(container, config.cookieName, {
        registry, logger, ...progression, now: clock, manualClock: false, recordGame: false, releaseGames: release.games('simulator'),
        guestTracking: usage.tracking,
      }), usage.tracking, container.guestStories ?? createInMemoryGuestStoryStore(), container.gameArchive, usage.record);
    const recoverable = await guestStorytellers.recover();
    await usage.repository.recover(recoverable.map(row => row.code));
    await roomHistory.interruptActive();
    const pruneGuests = async () => {
      const before = now() - 90 * 86_400_000;
      await container.gameArchive.pruneGuests(before);
      await roomHistory.pruneGuests(before);
      await usage.repository.prune(before);
    };
    await pruneGuests();
    let nextPrune = now() + 86_400_000;
    await container.gameArchive.interruptRunning(now(), recoverable.map(row => row.gameId));
    await container.llmRequests.interruptPending(now());
    await container.llmRequests.expireBodies(now(), retentionMs);
    retentionTimer = setInterval(() => {
      expiring ??= Promise.all([
        guestStorytellers?.expire().catch(error => logger.error('guest cleanup failed', safeFailure(error))),
        ...(now() >= nextPrune ? [pruneGuests().then(() => { nextPrune = now() + 86_400_000; })
          .catch(error => logger.error('guest usage cleanup failed', safeFailure(error)))] : []),
        runtime?.expireRoomGuests()?.catch(error => logger.error('room guest cleanup failed', safeFailure(error))),
        container.llmRequests.expireBodies(now(), retentionMs).catch(() => logger.error('model request retention cleanup failed')),
      ]).then(() => {}).finally(() => { expiring = undefined; });
    }, 60_000);
    retentionTimer.unref();
    runtime = createApplication(container, config.cookieName, { ...appOptions, roomGuests, createRoomPlayer,
      roomHistory,
      onAccountRoomAction: username => usage.accountAction('room', username),
      guestTracking: usage.tracking, onGuestRoomAction: usage.record, releaseGames: release.games('ordinary') });
    singlePlayer = createSinglePlayerService({
      now,
      storySaves, onAction: (_, username) => usage.accountAction('live-storytelling', username),
      verifyOwner: (id, password) => container.verifyAccountPassword(id as AccountId, password),
      createRuntime: (now, progression) => createApplication(container, config.cookieName, {
        ...appOptions, ...progression, now, manualClock: false, recordGame: false, releaseGames: release.games('simulator'),
        onStoryDeal: () => usage.record('accountDeals'),
      }),
    });
    const app = runtime.application;
    const socketApp = release.verifying() ? { ...app, resolveSession(cookie: string | undefined) {
      if (release.verifying()) return Promise.reject(new Error('版本验收中'));
      return app.resolveSession(cookie);
    } } : app;

    let voice: ReturnType<typeof createPublicVoice> | undefined;
    if (config.voice) {
      try { voice = createPublicVoice(socketApp, runtime.publicVoiceRoom, runtime.voiceRoomInfo, config.voice, runtime.noteVoice); }
      catch { logger.warn('公共语音初始化失败，已停用语音，请检查证书配置'); }
    }
    const socketTickets = createSocketTickets(config.cookieName, roomGuests.name, now);
    const disposeTransport = () => { socketTickets.dispose(); voice?.dispose(); };
    unmount = disposeTransport;
    const handler = createHttpHandler({ ...config, ...container, now, release, application: runtime.application, guestStorytellers,
      voiceService: voice, roomGuests, socketTickets, roomInvites: runtime.roomInvites,
      invitations: runtime.invitations, publishAccountEvent: runtime.publishAccountEvent,
      roomAdministration: runtime.roomAdministration,
      readGuestUsage: usage.readGuests,
      readNetworks: usage.readNetworks,
      async readUsage(input) {
        const [days, saves] = await Promise.all([usage.days(),
          storySaves.listForAdmin(input, id => container.administration.find(id as AccountId))]);
        return { days, saves, roomGuestSessions: roomGuests.sessionCount(), guestStories: guestStorytellers!.summaries() };
      },
      captcha: options.captcha ?? createCaptchaService({ now }), logger, singlePlayer });
    server = createNodeServer((req, res) => req.method === 'POST'
      ? withRequest(req, () => handler(req, res)) : handler(req, res)) as ApplicationServer;
    server.requestTimeout = 15_000;
    server.headersTimeout = 10_000;
    const unmountGame = mountWebSocket(server, socketApp, {
      allowedOrigins: config.corsOrigins, now, voiceUpgrade: voice?.upgrade, redeemTicket: socketTickets.redeem, withRequest,
    });
    unmount = () => { disposeTransport(); unmountGame(); };
  } catch (error) {
    clearInterval(retentionTimer);
    await expiring;
    const errors: unknown[] = [error];
    for (const cleanup of [() => unmount?.(),
      () => guestStorytellers?.dispose(), () => singlePlayer?.dispose(), () => runtime?.dispose(), () => container.close()]) {
      try { await cleanup(); } catch (failure) { errors.push(failure); }
    }
    throw errors.length === 1 ? error : new AggregateError(errors, 'Server initialization failed');
  }
  const active = server;
  const nodeClose = active.close.bind(active);
  let closing: Promise<void> | undefined;
  active.shutdown = () => closing ??= (async () => {
    clearInterval(retentionTimer);
    await expiring;
    const errors: unknown[] = [];
    try { unmount?.(); } catch (error) { errors.push(error); }
    const httpClosed = new Promise<void>((resolve, reject) => {
      nodeClose(error => error && (!('code' in error) || error.code !== 'ERR_SERVER_NOT_RUNNING') ? reject(error) : resolve());
      active.closeAllConnections();
    });
    // Close both admission lanes immediately while their internal receipt sources drain.
    const results = await Promise.allSettled([httpClosed, guestStorytellers?.dispose(), singlePlayer?.dispose(), runtime?.dispose()]);
    for (const row of results) if (row.status === 'rejected') errors.push(row.reason);
    await usage.flush();
    try { await container.close(); } catch (error) { errors.push(error); }
    if (errors.length) throw errors.length === 1 ? errors[0] : new AggregateError(errors, 'Server shutdown failed');
  })();
  active.close = callback => {
    void active.shutdown().then(() => callback?.(), error => {
      if (callback) callback(error instanceof Error ? error : new Error('Server shutdown failed'));
      else logger.error('server shutdown failed', safeFailure(error));
    });
    return active;
  };
  return active;
}

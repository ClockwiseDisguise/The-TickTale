import type { IncomingMessage, ServerResponse } from 'node:http';
import { publicError, sameOrigin } from '@ticktale/communication';
import { consoleLogger, safeFailure, type Logger } from '../../infrastructure/logger.js';
import { sendError, sendJson } from './context.js';
import type { HttpDependencies } from './dependencies.js';
import { HttpError } from './errors.js';
import { createRateLimiter } from './rate-limit.js';
import { handleGameRecordsRoutes } from './routes/game-records.js';
import { handleAdminLlmRequests } from './routes/admin-llm-requests.js';
import { handleAdminGameRecordsRoutes } from './routes/admin-game-records.js';
import { handleAdminAiTrialRoutes } from './routes/admin-ai-trial.js';
import { handleAccountsRoutes } from './routes/accounts.js';
import { handleAdminRoutes } from './routes/admin.js';
import { handleAiSettingsRoutes } from './routes/ai-settings.js';
import { handleAuthRoutes } from './routes/auth.js';
import { handleFriendsRoutes } from './routes/friends.js';
import { handleRoomsRoutes } from './routes/rooms.js';
import { handleScriptsRoutes } from './routes/scripts.js';
import { handleScriptPool } from './routes/script-pool.js';
import { handleSinglePlayerRoutes } from './routes/single-player.js';
import { createGuestRoutes } from './routes/guest-storyteller.js';
import { handleSystemRoutes } from './routes/system.js';
import { handleFeedback } from './routes/feedback.js';
import { handleNotices } from './routes/notices.js';
import { handleVoiceRoutes } from './routes/voice.js';

export function createHttpHandler(deps: HttpDependencies): (req: IncomingMessage, res: ServerResponse) => void {
  const authLimiter = createRateLimiter(deps.authRateLimit);
  const feedbackLimiter = createRateLimiter({ max: 120, windowMs: 60_000 });
  const roomLimiter = createRateLimiter({ max: 180, windowMs: 60_000 });
  const handleGuest = createGuestRoutes(deps);
  const admissionLimiter = createRateLimiter(deps.admissionRateLimit);
  const friendsLimiter = createRateLimiter(deps.friendsRateLimit);
  const adminLimiter = createRateLimiter(deps.adminRateLimit);
  const aiSettingsLimiter = createRateLimiter(deps.aiSettingsRateLimit);
  const recordsLimiter = createRateLimiter(deps.recordsRateLimit);
  const scriptsLimiter = createRateLimiter(deps.scriptsRateLimit);
  const logger = deps.logger ?? consoleLogger;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    setDefaultHeaders(res);
    if (applyCors(req, res, deps.corsOrigins)) return;

    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    if (deps.release?.verifying() && (method !== 'GET' || path !== '/api/health')) {
      sendError(res, 503, 'game-busy', '版本验收中，请稍后再试');
      return;
    }
    if (method !== 'GET' && !sameOrigin(req, deps.corsOrigins)) throw new HttpError(403, 'forbidden', 'origin is not allowed');

    const route = { req, res, method, path, url };
    if (await handleSystemRoutes(route, deps)) return;
    if (await handleFeedback(route, deps, feedbackLimiter)) return;
    if (await handleNotices(route, deps, adminLimiter)) return;
    if (await handleVoiceRoutes(route, deps, adminLimiter)) return;
    if (await handleGuest(route)) return;
    if (await handleSinglePlayerRoutes(route, deps)) return;
    if (await handleAuthRoutes(route, deps, authLimiter, admissionLimiter)) return;
    if (await handleGameRecordsRoutes(route, deps, recordsLimiter)) return;
    if (await handleAdminLlmRequests(route, deps, adminLimiter)) return;
    if (await handleAdminGameRecordsRoutes(route, deps, adminLimiter)) return;
    if (await handleAdminAiTrialRoutes(route, deps, adminLimiter)) return;
    if (await handleAccountsRoutes(route, deps, authLimiter, recordsLimiter)) return;
    if (await handleAiSettingsRoutes(route, deps, aiSettingsLimiter)) return;
    if (await handleAdminRoutes(route, deps, adminLimiter)) return;
    if (await handleFriendsRoutes(route, deps, friendsLimiter)) return;
    if (await handleScriptsRoutes(route, deps, scriptsLimiter)) return;
    if (await handleScriptPool(route, deps, scriptsLimiter)) return;
    if (await handleRoomsRoutes(route, deps, roomLimiter)) return;
    sendError(res, 404, 'invalid-request', 'not found');
  }

  return (req, res) => {
    void handle(req, res).catch((error: unknown) => {
      try {
        fail(res, error, logger);
      } catch {
        res.destroy();
      }
    });
  };
}

function fail(res: ServerResponse, error: unknown, logger: Logger): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const safe = publicError(error);
  const status = error instanceof HttpError ? error.status
    : safe.code === 'ai-settings-unavailable' || safe.code === 'admission-unavailable' ? 503
    : safe.code === 'ai-settings-unreadable' ? 409
    : ['unauthenticated', 'invalid-credentials', 'account-unavailable', 'session-replaced'].includes(safe.code) ? 401
    : ['forbidden', 'game-record-forbidden', 'not-member', 'banned', 'registration-disabled', 'script-forbidden', 'guest-not-allowed'].includes(safe.code) ? 403
    : ['room-not-found', 'account-not-found', 'friend-request-not-found', 'invitation-not-found', 'game-record-not-found', 'ai-preset-not-found', 'avatar-frame-not-found', 'bubble-theme-not-found', 'card-back-not-found', 'script-not-found'].includes(safe.code) ? 404
    : ['rate-limited', 'join-cooldown', 'admission-rate-limited'].includes(safe.code) ? 429
    : ['username-taken', 'email-taken', 'version-conflict', 'game-busy', 'active-room',
      'already-friends', 'not-friends', 'friend-limit-reached', 'friend-request-exists',
      'friend-request-limit-reached', 'no-active-room', 'invitation-limit-reached',
      'invitation-not-available', 'favorite-limit-reached', 'ai-preset-limit-reached', 'avatar-frame-disabled', 'bubble-theme-disabled', 'card-back-disabled', 'script-limit-reached',
      'admission-already-used'].includes(safe.code) ? 409
    : safe.code === 'internal-error' || safe.code === 'invalid-configuration' ? 500 : 400;
  if (safe.retryAfterMs !== undefined) res.setHeader('Retry-After', String(Math.max(1, Math.ceil(safe.retryAfterMs / 1000))));
  // 主密钥缺失与准入依赖不可用都是部署/上游状态，启动时已告警；按请求重复记 error 会淹没真实故障。
  if (status >= 500 && safe.code !== 'ai-settings-unavailable' && safe.code !== 'admission-unavailable') logger.error('request failed', safeFailure(error));
  sendJson(res, status, { error: safe });
}

function setDefaultHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
}

/** 允许列表精确匹配 Origin；预检直接结束，不进入路由与鉴权。 */
function applyCors(req: IncomingMessage, res: ServerResponse, origins: readonly string[]): boolean {
  const origin = req.headers.origin;
  const allowedOrigin = typeof origin === 'string' && origins.includes(origin) ? origin : undefined;
  if (origins.length > 0) res.setHeader('Vary', 'Origin');
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  if (req.method !== 'OPTIONS') return false;
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  res.writeHead(204);
  res.end();
  return true;
}

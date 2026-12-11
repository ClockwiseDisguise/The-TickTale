import {
  captchaChallengeSchema, currentAccountResponseSchema, loginRequestSchema, loginResponseSchema,
  logoutResponseSchema, registerRequestSchema, registerResponseSchema, type LoginRequest, type RegisterRequest,
} from '@ticktale/protocol';
import { renderCaptchaImage } from '../../../application/accounts/captcha/captcha-image.js';
import { readJsonBody } from '../body.js';
import { clearedSessionCookie, readCookie, sessionCookie } from '../cookies.js';
import { authenticate, guardRateLimit, guardRateLimitKey, parseBody, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

export async function handleAuthRoutes(
  { req, res, method, path }: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
  admissionLimiter: RateLimiter,
): Promise<boolean> {
  if (method === 'GET' && path === '/api/auth/captcha') {
    guardRateLimit(limiter, req, path);
    const challenge = deps.captcha.issue();
    sendJson(res, 200, captchaChallengeSchema.parse({
      id: challenge.id,
      image: renderCaptchaImage(challenge.code),
      expiresAt: challenge.expiresAt,
    }));
    return true;
  }

  if (method === 'POST' && path === '/api/auth/register') {
    guardRateLimit(limiter, req, path);
    const body = await readJsonBody(req, deps.bodyLimitBytes);
    // 一次请求只读一次状态表：生效集合已是「白名单 ∩ 启用」，按 id 查找即可判定插件是否可用。
    // 状态仓库读失败会让这里抛出并按 500 处理，不能退化成「全部启用」。
    const effective = await deps.admissions.effective();
    // 生效集合为空时仍拒绝未知字段，且不消耗验证码或准入资源。
    if (effective.length === 0) {
      parseBody(registerRequestSchema.partial(), body);
      throw new HttpError(403, 'registration-disabled', 'registration is disabled');
    }
    const input = parseBody<RegisterRequest>(registerRequestSchema, body);
    if (!effective.some((plugin) => plugin.descriptor.id === input.admission.pluginId)) {
      throw new HttpError(400, 'admission-plugin-not-found', 'admission plugin is not available');
    }
    const ip = req.socket.remoteAddress ?? 'unknown';
    guardRateLimitKey(admissionLimiter, `${ip}:${input.admission.pluginId}`, 'admission-rate-limited');
    deps.captcha.consume(input.captchaId, input.captcha);
    const profile = await deps.accounts.register(input);
    sendJson(res, 201, registerResponseSchema.parse(profile));
    return true;
  }

  if (method === 'POST' && path === '/api/auth/login') {
    guardRateLimit(limiter, req, path);
    const input = parseBody<LoginRequest>(loginRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
    deps.captcha.consume(input.captchaId, input.captcha);
    const grant = await deps.accounts.login(input);
    res.setHeader('Set-Cookie', sessionCookie(deps.cookieName, grant.token, grant.expiresAt, deps.secureCookies));
    sendJson(res, 200, loginResponseSchema.parse({ profile: grant.profile, expiresAt: grant.expiresAt }));
    return true;
  }

  if (method === 'POST' && path === '/api/auth/logout') {
    const token = readCookie(req.headers.cookie, deps.cookieName);
    if (token) await deps.sessions.revoke(token);
    res.setHeader('Set-Cookie', clearedSessionCookie(deps.cookieName, deps.secureCookies));
    sendJson(res, 200, logoutResponseSchema.parse({ ok: true }));
    return true;
  }

  if (method === 'GET' && path === '/api/auth/me') {
    const profile = await authenticate(req, deps);
    sendJson(res, 200, currentAccountResponseSchema.parse(profile));
    return true;
  }
  return false;
}

import {
  captchaChallengeSchema, currentAccountResponseSchema, loginRequestSchema, loginResponseSchema,
  logoutResponseSchema, registerRequestSchema, registerResponseSchema, type LoginRequest, type RegisterRequest,
} from '@ticktale/protocol';
import { renderCaptchaImage } from '../../../application/accounts/captcha/captcha-image.js';
import { readJsonBody } from '../body.js';
import { clearedSessionCookie, readCookie, sessionCookie } from '../cookies.js';
import { authenticate, guardRateLimit, parseBody, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

export async function handleAuthRoutes(
  { req, res, method, path }: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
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
    // 关闭注册时仍拒绝未知字段；无邀请码的请求不消耗验证码。
    const hasInvitation = !!body && typeof body === 'object' && !Array.isArray(body) && 'invitationCode' in body;
    if (deps.registrationMode === 'disabled' && !hasInvitation) {
      parseBody(registerRequestSchema.partial(), body);
      throw new HttpError(403, 'registration-disabled', 'registration is disabled');
    }
    const input = parseBody<RegisterRequest>(registerRequestSchema, body);
    if (deps.registrationMode === 'invite' && input.invitationCode === undefined) {
      throw new HttpError(400, 'invitation-required', 'an invitation code is required');
    }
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

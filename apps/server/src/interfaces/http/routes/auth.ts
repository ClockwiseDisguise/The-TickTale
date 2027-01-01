import { randomUUID } from 'node:crypto';
import { sameOrigin } from '@ticktale/communication';
import {
  activeRoomResponseSchema, PROTOCOL_VERSION, captchaResponseSchema, currentAccountResponseSchema, guestSessionRequestSchema, loginResponseSchema, loginWithOptionalCaptchaSchema,
  logoutResponseSchema, registerRequestSchema, registerResponseSchema, registerWithOptionalCaptchaSchema,
} from '@ticktale/protocol';
import { renderCaptchaImage } from '../../../application/accounts/captcha/captcha-image.js';
import { readJsonBody } from '../body.js';
import { clearedSessionCookie, readCookie, sessionCookie } from '../cookies.js';
import { authenticateRoom, guardRateLimit, guardRateLimitKey, parseBody, sendJson, type RouteRequest } from '../context.js';
import { HttpError } from '../errors.js';
import type { HttpDependencies } from '../dependencies.js';
import type { RateLimiter } from '../rate-limit.js';

export async function handleAuthRoutes(
  { req, res, method, path }: RouteRequest,
  deps: HttpDependencies,
  limiter: RateLimiter,
  admissionLimiter: RateLimiter,
): Promise<boolean> {
  function verifyCaptcha(input: { captchaId?: string; captcha?: string }) {
    if (!deps.captchaSettings.enabled) return;
    if (!input.captchaId || !input.captcha) throw new HttpError(400, 'captcha-invalid', 'captcha is required');
    deps.captcha.consume(input.captchaId, input.captcha);
  }

  function setAccountCookie(cookie: string) {
    const guests = deps.roomGuests;
    res.setHeader('Set-Cookie', guests?.revoke(req.headers.cookie)
      ? [cookie, clearedSessionCookie(guests.name, deps.secureCookies)] : cookie);
  }
  if (method === 'POST' && path === '/api/auth/guest' && deps.roomGuests) {
    const input = parseBody(guestSessionRequestSchema, await readJsonBody(req, deps.bodyLimitBytes));
    const account = readCookie(req.headers.cookie, deps.cookieName);
    if (account && await deps.sessions.resolve(account)) throw new HttpError(403, 'forbidden', 'already signed in');
    const { token, profile } = deps.roomGuests.open(req.headers.cookie, input.displayName, req.socket.remoteAddress ?? 'unknown');
    // 使用浏览器会话 Cookie，服务端按最后一次 HTTP/WS 活动计算 24 小时。
    const cookie = deps.roomGuests.name + '=' + token + '; Path=/; HttpOnly; SameSite=Strict' + (deps.secureCookies ? '; Secure' : '');
    res.setHeader('Set-Cookie', account ? [cookie, clearedSessionCookie(deps.cookieName, deps.secureCookies)] : cookie);
    sendJson(res, 201, currentAccountResponseSchema.parse(profile));
    return true;
  }
  if (method === 'GET' && path === '/api/auth/captcha') {
    guardRateLimit(limiter, req, path);
    if (!deps.captchaSettings.enabled) {
      sendJson(res, 200, captchaResponseSchema.parse({ enabled: false }));
      return true;
    }
    const challenge = deps.captcha.issue();
    sendJson(res, 200, captchaResponseSchema.parse({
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
    const input = parseBody(registerWithOptionalCaptchaSchema, body);
    if (!effective.some((plugin) => plugin.descriptor.id === input.admission.pluginId)) {
      throw new HttpError(400, 'admission-plugin-not-found', 'admission plugin is not available');
    }
    const ip = req.socket.remoteAddress ?? 'unknown';
    guardRateLimitKey(admissionLimiter, `${ip}:${input.admission.pluginId}`, 'admission-rate-limited');
    verifyCaptcha(input);
    const profile = await deps.accounts.register(input);
    sendJson(res, 201, registerResponseSchema.parse(profile));
    return true;
  }

  if (method === 'POST' && path === '/api/auth/login') {
    guardRateLimit(limiter, req, path);
    const input = parseBody(loginWithOptionalCaptchaSchema, await readJsonBody(req, deps.bodyLimitBytes));
    verifyCaptcha(input);
    // 登录成功会撤销联机游客凭据；也要保护从邀请链接或另一个标签页发起的登录。
    const guest = deps.roomGuests?.resolve(req.headers.cookie);
    if (guest && deps.application) {
      const mine = await deps.application.request(guest, {
        version: PROTOCOL_VERSION, kind: 'request', type: 'room.mine', requestId: randomUUID(), payload: {},
      });
      if (activeRoomResponseSchema.parse(mine).activeRoom) {
        throw new HttpError(409, 'active-room', '当前游客仍在房间中，请先返回对局并离开房间，再登录账号。');
      }
    }
    const grant = await deps.accounts.login(input);
    setAccountCookie(sessionCookie(deps.cookieName, grant.token, grant.expiresAt, deps.secureCookies));
    sendJson(res, 200, loginResponseSchema.parse({ profile: grant.profile, expiresAt: grant.expiresAt }));
    return true;
  }

  if (method === 'POST' && path === '/api/auth/logout') {
    const token = readCookie(req.headers.cookie, deps.cookieName);
    if (token) await deps.sessions.revoke(token);
    setAccountCookie(clearedSessionCookie(deps.cookieName, deps.secureCookies));
    sendJson(res, 200, logoutResponseSchema.parse({ ok: true }));
    return true;
  }

  if (method === 'POST' && path === '/api/auth/socket-ticket' && deps.socketTickets) {
    const origin = req.headers.origin;
    if (!origin || !sameOrigin(req) || (deps.secureCookies && !origin.startsWith('https://'))) {
      throw new HttpError(403, 'forbidden', 'same origin required');
    }
    const body = await readJsonBody(req, 256);
    const channel = body && typeof body === 'object' && 'channel' in body ? body.channel : undefined;
    if (channel !== 'game' && channel !== 'voice') throw new HttpError(400, 'invalid-request', 'invalid socket channel');
    const profile = await authenticateRoom(req, deps);
    sendJson(res, 200, { ticket: deps.socketTickets.issue(profile.id, channel, origin, req.headers.cookie) });
    return true;
  }

  if (method === 'GET' && path === '/api/auth/me') {
    const profile = await authenticateRoom(req, deps);
    if ('guest' in profile && profile.guest) deps.roomGuests?.resume(profile.id);
    sendJson(res, 200, currentAccountResponseSchema.parse(profile));
    return true;
  }
  return false;
}

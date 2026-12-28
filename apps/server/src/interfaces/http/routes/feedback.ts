import { randomUUID } from 'node:crypto';
import { feedbackLimit } from '@ticktale/persistence';
import { feedbackActionSchema, feedbackQuerySchema, identifierSchema, type FeedbackPage } from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import { authenticate, guardRateLimitKey, parseBody, sendJson, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';
import { HttpError } from '../errors.js';
import type { RateLimiter } from '../rate-limit.js';
import { logAction } from './admin.js';

export async function handleFeedback({ path, req, res, method, url }: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) {
  if (path !== '/api/feedback') return false;
  const actor = await authenticate(req, deps);
  const admin = actor.role === 'admin';
  const store = deps.feedback;
  res.setHeader('Cache-Control', 'no-store');
  guardRateLimitKey(limiter, 'feedback:' + actor.id);
  if (method === 'GET') {
    const query = feedbackQuerySchema.safeParse(Object.fromEntries(url.searchParams));
    if (!query.success) throw new HttpError(400, 'invalid-request', '筛选或排序参数无效');
    const popular = query.data.sort === 'likes';
    const cursor = url.searchParams.get('before');
    // 兼容更新前已经打开的页面，新客户端只传 before。
    const offset = cursor === null ? Number(url.searchParams.get('offset')) : 0;
    if (!Number.isSafeInteger(offset) || offset < 0) throw new HttpError(400, 'invalid-request', '分页参数无效');
    let before;
    if (cursor !== null) {
      const [time, id, count, extra] = cursor.split(':');
      if (popular ? !/^\d+$/.test(count ?? '') || !Number.isSafeInteger(Number(count)) : count !== undefined) {
        throw new HttpError(400, 'invalid-request', '分页参数无效');
      }
      const parsed = identifierSchema.safeParse(id);
      if (extra !== undefined || !parsed.success || !/^\d+$/.test(time ?? '') || !Number.isSafeInteger(Number(time))) {
        throw new HttpError(400, 'invalid-request', '分页参数无效');
      }
      before = { createdAt: Number(time), id: parsed.data, likes: Number(count ?? 0) };
    }
    const page = await store.list(actor.id, {
      ...query.data, before, mine: url.searchParams.get('mine') === '1', admin, offset,
    });
    const last = page.items.at(-1);
    sendJson(res, 200, {
      ...page, next: page.more && last ? last.createdAt + ':' + last.id + (popular ? ':' + last.likes : '') : null, limit: feedbackLimit,
      items: page.items.map(({ userId, ...item }) => ({ ...item, mine: userId === actor.id, ...(admin && { userId }) })),
    } satisfies FeedbackPage);
    return true;
  }
  if (method !== 'POST') return false;
  const input = parseBody(feedbackActionSchema, await readJsonBody(req, deps.bodyLimitBytes));
  const execute = () => {
    if (input.action === 'add') return store.add({
      id: randomUUID(), userId: actor.id, displayName: actor.displayName, createdAt: (deps.now ?? Date.now)(),
      kind: input.kind, content: input.content, status: 'pending',
    });
    if (input.action === 'like') return store.like(input.id, actor.id, input.liked);
    const editor = { id: actor.id, admin };
    if (input.action === 'edit') return store.edit(input.id, editor, input);
    if (input.action === 'remove') return store.remove(input.id, editor);
    if (!admin) throw new HttpError(403, 'forbidden', '仅管理员可以管理反馈');
    if (input.action === 'mark') return store.mark(input.id, input.status);
    if (input.id === actor.id) throw new HttpError(400, 'invalid-request', '不能禁止自己反馈');
    return store.block(input.id, input.blocked);
  };
  const result = await execute();
  if (result === 'forbidden') throw new HttpError(403, 'forbidden', '只能修改或删除自己的反馈');
  if (result === 'blocked') throw new HttpError(403, 'forbidden', '管理员已禁止此账号提交反馈');
  if (result === 'full') throw new HttpError(409, 'invalid-request', '该账号的未处理反馈已达上限');
  if (result === 'missing') throw new HttpError(404, 'invalid-request', '反馈或用户已不存在');
  if (input.action !== 'add' && input.action !== 'like') {
    const label = input.action === 'block' && !input.blocked ? 'unblock' : input.action;
    logAction(deps.logger, actor.id, 'feedback.' + label, input.id);
  }
  sendJson(res, 200, { ok: true, ...(typeof result === 'object' && result) });
  return true;
}

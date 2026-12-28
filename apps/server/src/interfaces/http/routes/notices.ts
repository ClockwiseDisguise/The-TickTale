import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  adminNoticeSchema, compareNoticeDates, compareNoticeOrder, editNoticeSchema, maintenanceLobbyVisible,
  noticeInputOf, noticeInputSchema, noticeStatus, reminderPolicyOf,
  type AdminNotice, type Notice, type NoticeInput,
} from '@ticktale/protocol';
import { readJsonBody } from '../body.js';
import { guardRateLimitKey, parseBody, pathIdentifier, requireAdmin, sendJson, type RouteRequest } from '../context.js';
import type { HttpDependencies } from '../dependencies.js';
import { HttpError } from '../errors.js';
import type { RateLimiter } from '../rate-limit.js';
import { logAction } from './admin.js';

const HOUR = 3_600_000;
const ADMIN = /^\/api\/admin\/notices(?:\/([^/]+)(\/history)?)?$/u;

function published(notice: AdminNotice, now: number) {
  return notice.state === 'published' && notice.publishAt !== null && notice.publishAt <= now;
}
function publicFeed(records: AdminNotice[], now: number): Notice[] {
  const visible = records.filter(record => published(record, now));
  const ids = new Set(visible.map(record => record.id));
  return visible.map(({ updatedBy: _actor, contentUpdatedAt, ...record }) => {
    record.updatedAt = contentUpdatedAt ?? record.updatedAt;
    // 被撤下的关联文章不可从另一篇日志间接读取。
    if (record.kind === 'release' && record.maintenanceId && !ids.has(record.maintenanceId))
      return { ...record, maintenanceId: null };
    return record;
  }).sort((a, b) => compareNoticeOrder(a, b, now));
}

function activeFeed(feed: Notice[], now: number) {
  // 置顶旧日志不改变当前版本。
  const latestRelease = feed.filter(item => item.kind === 'release').sort(compareNoticeDates)[0];
  return feed.filter(item => {
    if (item.kind === 'release') return item === latestRelease;
    if (item.kind === 'announcement') return noticeStatus(item, now) !== 'expired';
    // 提前下发已发布的计划，客户端可在两次轮询之间按各自的大厅、房内提醒时间显示。
    return item.outcome === 'planned' || maintenanceLobbyVisible(item, now);
  });
}

function needsReminder(before: AdminNotice, next: NoticeInput) {
  if (before.state !== next.state || before.publishAt !== next.publishAt) return true;
  if (before.kind === 'maintenance' && next.kind === 'maintenance') {
    return before.startsAt !== next.startsAt || before.endsAt !== next.endsAt || before.outcome !== next.outcome
      || !isDeepStrictEqual(reminderPolicyOf(before), reminderPolicyOf(next))
      || before.scopes.length !== next.scopes.length || next.scopes.some(scope => !before.scopes.includes(scope));
  }
  if (before.kind === 'release' && next.kind === 'release') return before.version !== next.version;
  return before.kind === 'announcement' && next.kind === 'announcement' && before.priority !== next.priority;
}

const stale = () => new HttpError(409, 'invalid-request', '公告已被修改，请刷新后再编辑。');

export async function handleNotices({ path, req, res, method, url }: RouteRequest, deps: HttpDependencies, limiter: RateLimiter) {
  const snapshot = path === '/api/notices/maintenance';
  const publicRead = method === 'GET' && (path === '/api/notices' || snapshot);
  const match = ADMIN.exec(path);
  if (!publicRead && !match) return false;
  const now = (deps.now ?? Date.now)();
  const store = deps.notices;
  res.setHeader('Cache-Control', 'no-store');
  if (publicRead) {
    const feed = publicFeed((await store.current()).map(row => adminNoticeSchema.parse(row)), now);
    if (snapshot) {
      // 停服副本只覆盖临近的维护。提醒提前量不应排除即将停机的计划，也不能让远期计划解释当前断线。
      const notices = feed.filter(item => item.kind === 'maintenance' && item.outcome === 'planned'
        && item.startsAt <= now + HOUR && item.endsAt > now - HOUR);
      sendJson(res, 200, { now, expiresAt: now + 2 * HOUR, notices });
    } else {
      sendJson(res, 200, { now, notices: url.searchParams.get('active') === '1' ? activeFeed(feed, now) : feed });
    }
    return true;
  }
  const actor = await requireAdmin(req, deps);
  guardRateLimitKey(limiter, 'admin:' + actor.id);
  const id = match?.[1] ? pathIdentifier(match[1]) : null;
  const history = !!match?.[2];
  if (method === 'GET' && (!id || history)) {
    const rows = id ? await store.history(id) : await store.current();
    const notices = rows.map(row => adminNoticeSchema.parse(row));
    if (!id) notices.sort((a, b) => b.updatedAt - a.updatedAt);
    sendJson(res, 200, { now, notices });
    return true;
  }
  if (history || method !== (id ? 'PATCH' : 'POST')) return false;
  // 管理员可一次提交 5 组各 40 条的中文更新，普通接口的 16 KiB 不足。
  const raw = await readJsonBody(req, Math.max(deps.bodyLimitBytes, 256 * 1024));
  const edit = id ? parseBody(editNoticeSchema, raw) : null;
  const input = edit?.input ?? parseBody(noticeInputSchema, raw);
  const records = (await store.current()).map(row => adminNoticeSchema.parse(row));
  const previous = records.find(record => record.id === id);
  if (edit && (!previous || previous.revision !== edit.revision)) throw stale();
  if (previous && previous.kind !== input.kind) throw new HttpError(400, 'invalid-request', '已保存的公告不能更改类型。');
  if (input.state === 'published') input.publishAt ??= previous && published(previous, now) ? previous.publishAt : now;
  // 仅调整置顶时保留原关联与内容时间，不重启维护横幅的保留期或触发未读。
  const pinOnly = previous && previous.pinned !== input.pinned
    && isDeepStrictEqual({ ...noticeInputOf(previous), pinned: undefined }, { ...input, pinned: undefined });
  if (input.state === 'published' && !pinOnly) {
    if (!noticeInputSchema.safeParse(input).success) throw new HttpError(400, 'invalid-request', '结束时间须晚于发布时间。');
    if (input.kind === 'release' && input.maintenanceId && !records.some(record =>
      record.id === input.maintenanceId && record.kind === 'maintenance' && published(record, now))) {
      throw new HttpError(400, 'invalid-request', '请选择已发布的维护公告。');
    }
  }
  const revision = (previous?.revision ?? 0) + 1;
  const document = adminNoticeSchema.parse({
    ...input, revision, id: id ?? randomUUID(), updatedAt: now, updatedBy: actor.id,
    ...(pinOnly && { contentUpdatedAt: previous.contentUpdatedAt ?? previous.updatedAt }),
    reminderRevision: previous && !needsReminder(previous, input) ? previous.reminderRevision : revision,
  });
  const result = await store.append({ id: document.id, revision, document,
    releaseVersion: input.kind === 'release' && input.state === 'published' ? input.version : null });
  if (result === 'conflict') throw stale();
  if (result === 'duplicate-version') throw new HttpError(409, 'invalid-request', '该版本已有发布或预约的更新日志。');
  logAction(deps.logger, actor.id, 'notice.' + input.state, document.id);
  sendJson(res, id ? 200 : 201, document);
  return true;
}

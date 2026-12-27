import { noticeInputSchema, noticeStatus, type AdminNotice, type NoticeInput } from '@ticktale/protocol';
import { APP_VERSION } from '../../shared/appVersion';

export const noticeKinds = { maintenance: '维护公告', release: '更新日志', announcement: '站内公告' } as const;
export type NoticeKind = keyof typeof noticeKinds;
export type Editor = { initial: NoticeInput; previous?: AdminNotice };

const hour = 3_600_000;
export const nextHour = (now: number) => (Math.floor(now / hour) + 1) * hour;

/** datetime-local 没有时区。按北京时间显示和解析，避免依赖管理员设备时区。 */
export const dateValue = (at: number | null) => at === null || !Number.isFinite(at)
  ? '' : new Date(at + 8 * hour).toISOString().slice(0, 16);
export const readDate = (value: string) => value ? Date.parse(value + '+08:00') : null;

export function createNotice(kind: NoticeKind, now: number, maintenanceId: string | null = null): NoticeInput {
  const blank = { title: '', summary: '', body: '', state: 'draft', publishAt: null } as const;
  switch (kind) {
    case 'maintenance':
      return { ...blank, kind, startsAt: nextHour(now) + hour, endsAt: nextHour(now) + 2 * hour, scopes: ['all'], outcome: 'planned' };
    case 'release':
      return { ...blank, kind, version: APP_VERSION, sections: [{ category: '新增', items: [''] }], maintenanceId };
    case 'announcement':
      return { ...blank, kind, priority: 'normal', expiresAt: null };
  }
}

export function editable({ id, revision, reminderRevision, updatedAt, updatedBy, ...input }: AdminNotice): NoticeInput {
  return input;
}

export function duplicate(notice: NoticeInput, now: number): NoticeInput {
  const draft = { ...notice, state: 'draft', publishAt: null } as const;
  if (draft.kind === 'maintenance') return {
    ...draft, outcome: 'planned', startsAt: nextHour(now) + hour, endsAt: nextHour(now) + 2 * hour,
  };
  if (draft.kind === 'announcement') return { ...draft, expiresAt: null };
  return { ...draft, version: APP_VERSION, maintenanceId: null };
}

export function prepareNotice(input: NoticeInput, publish: boolean, scheduled: boolean, now: number, previous?: AdminNotice) {
  if (input.kind === 'maintenance' && (!Number.isFinite(input.startsAt) || !Number.isFinite(input.endsAt))) {
    return { error: '请填写维护开始和预计结束时间' };
  }
  const live = previous?.state === 'published' && noticeStatus(previous, now) !== 'scheduled';
  if (scheduled && (!input.publishAt || input.publishAt <= now)) return { error: '请将定时发布时间设在当前时间之后' };
  const publishAt = scheduled ? input.publishAt : live && publish ? previous.publishAt : null;
  const result = noticeInputSchema.safeParse({ ...input, state: publish ? 'published' : 'draft', publishAt });
  if (!result.success) return { error: result.error.issues[0]?.message ?? '请检查公告内容' };
  const data = result.data;
  if (publish && !live && data.kind === 'maintenance' && data.outcome === 'planned' && data.endsAt <= now) {
    return { error: '预计结束时间已过，请修改维护时间或确认维护结果' };
  }
  if (publish && data.kind === 'announcement' && data.expiresAt !== null && data.expiresAt <= now) {
    return { error: '截止时间已过，请修改或清空截止时间' };
  }
  return { data };
}

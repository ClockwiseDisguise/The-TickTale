import { z } from 'zod';
import { identifierSchema, timestampSchema } from '../schemas/common.js';

export const noticeScopeLabels = {
  all: '全站', online: '联机对局', storyteller: '线下说书', simulation: '单人模拟', voice: '语音服务', ai: 'AI 服务',
} as const;
export type NoticeScope = keyof typeof noticeScopeLabels;
export const noticeCategories = ['新增', '优化', '修复', '调整', '重要变更'] as const;
const date = timestampSchema.max(253402300799999);
const common = {
  title: z.string().trim().min(1, '请填写标题').max(80, '标题最多 80 字'),
  summary: z.string().trim().max(240, '摘要最多 240 字'),
  body: z.string().trim().max(6000, '正文最多 6000 字'),
  state: z.enum(['draft', 'published', 'withdrawn', 'archived']),
  publishAt: date.nullable(),
  pinned: z.boolean().optional(),
};
export const reminderLimits = { leadMinutes: 7 * 24 * 60, repeats: 8, recoveryHours: 30 * 24 } as const;

function wholeNumber(min: number, max: number, message: string) {
  return z.number({ error: message }).int(message).min(min, message).max(max, message);
}

export const reminderPolicySchema = z.strictObject({
  // null 表示随公告发布，0 表示维护开始时才显示大厅横幅。
  lobbyLeadMinutes: wholeNumber(0, reminderLimits.leadMinutes, '大厅提前时间须为 0 至 10080 分钟的整数').nullable(),
  roomLeadMinutes: wholeNumber(1, reminderLimits.leadMinutes, '房间提前时间须为 1 至 10080 分钟的整数'),
  repeatMinutes: z.array(wholeNumber(1, reminderLimits.leadMinutes - 1, '再次提醒时间须为正整数'))
    .max(reminderLimits.repeats, '最多设置 8 次再次提醒')
    .refine(times => new Set(times).size === times.length, '再次提醒时间不能重复')
    .transform(times => times.sort((a, b) => b - a)),
  remindAtStart: z.boolean(),
  recoveryHours: wholeNumber(0, reminderLimits.recoveryHours, '保留时间须为 0 至 720 小时的整数'),
}).refine(p => p.repeatMinutes.every(time => time < p.roomLeadMinutes), {
  path: ['repeatMinutes'], message: '再次提醒的分钟数须小于房间首次提醒的分钟数',
});
export type ReminderPolicy = z.infer<typeof reminderPolicySchema>;

const maintenance = z.strictObject({
  ...common, kind: z.literal('maintenance'), startsAt: date, endsAt: date,
  scopes: z.array(z.enum(['all', 'online', 'storyteller', 'simulation', 'voice', 'ai'])).max(6),
  outcome: z.enum(['planned', 'completed', 'cancelled']),
  reminderPolicy: reminderPolicySchema.optional(),
});
const release = z.strictObject({
  ...common, kind: z.literal('release'), version: z.string().trim().max(64), maintenanceId: identifierSchema.nullable(),
  sections: z.array(z.strictObject({
    category: z.enum(noticeCategories), items: z.array(z.string().trim().max(300, '每条更新最多 300 字')).max(40),
  })).max(noticeCategories.length),
});
const announcement = z.strictObject({
  ...common, kind: z.literal('announcement'), priority: z.enum(['normal', 'important']), expiresAt: date.nullable(),
});
export const noticeInputSchema = z.discriminatedUnion('kind', [maintenance, release, announcement]).superRefine((input, ctx) => {
  if (input.state !== 'published') return;
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (!input.summary) issue('请填写公告摘要');
  if (input.kind === 'maintenance') {
    const scopes = new Set(input.scopes);
    if (!scopes.size || scopes.size !== input.scopes.length || (scopes.has('all') && scopes.size > 1)) issue('请选择影响范围，全站应单独选择');
    if (input.endsAt <= input.startsAt) issue('预计结束时间须晚于开始时间');
    if (input.outcome === 'planned' && input.publishAt !== null && input.endsAt <= input.publishAt) issue('预计结束时间须晚于发布时间');
  } else if (input.kind === 'release') {
    if (!/^\d+\.\d+\.\d+(?:-[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/u.test(input.version)) issue('请填写完整版本号，例如 0.1.0');
    if (!input.sections.length || input.sections.some(group => !group.items.length || group.items.some(item => !item))) issue('请填写每组更新内容');
    if (new Set(input.sections.map(group => group.category)).size !== input.sections.length) issue('同一分类请合并到一组');
  } else if (input.expiresAt !== null && input.publishAt !== null && input.expiresAt <= input.publishAt) issue('截止时间须晚于发布时间');
});
const revision = z.number().int().positive();
const meta = { id: identifierSchema, revision, reminderRevision: revision, updatedAt: date };
const adminMeta = { ...meta, updatedBy: identifierSchema, contentUpdatedAt: date.optional() };
export const noticeSchema = z.discriminatedUnion('kind', [
  maintenance.extend(meta), release.extend(meta), announcement.extend(meta),
]);
export const adminNoticeSchema = z.discriminatedUnion('kind', [
  maintenance.extend(adminMeta), release.extend(adminMeta), announcement.extend(adminMeta),
]);
export const editNoticeSchema = z.strictObject({ revision, input: noticeInputSchema });
export const noticeListSchema = z.strictObject({ now: date, notices: z.array(noticeSchema) });
export const adminNoticeListSchema = z.strictObject({ now: date, notices: z.array(adminNoticeSchema) });
export const maintenanceSnapshotSchema = z.strictObject({ now: date, expiresAt: date, notices: z.array(maintenance.extend(meta)) });
export type NoticeInput = z.infer<typeof noticeInputSchema>;
export type Notice = z.infer<typeof noticeSchema>;
export type MaintenanceNotice = Extract<Notice, { kind: 'maintenance' }>;
export type AdminNotice = z.infer<typeof adminNoticeSchema>;

export function noticeInputOf({ id, revision, reminderRevision, updatedAt, updatedBy, contentUpdatedAt, ...input }: AdminNotice): NoticeInput {
  return input;
}

/** 旧版曾将已完成的维护保留为已发布。当前公告按撤下处理，历史修订仍保留原状。 */
export function withdrawCompletedMaintenance(item: AdminNotice): AdminNotice;
export function withdrawCompletedMaintenance(item: NoticeInput): NoticeInput;
export function withdrawCompletedMaintenance(item: NoticeInput): NoticeInput {
  if (item.kind !== 'maintenance' || item.outcome !== 'completed' || item.state !== 'published') return item;
  return { ...item, state: 'withdrawn', publishAt: null, pinned: false };
}

export function isPublicNotice(item: NoticeInput, now: number) {
  return item.state === 'published' && item.publishAt !== null && item.publishAt <= now
    && !(item.kind === 'maintenance' && item.outcome === 'completed');
}

/** 已完成的维护仍可供后台关联更新日志，公开列表只返回可见的关联。 */
export function canLinkMaintenance(item: NoticeInput, now: number) {
  return item.kind === 'maintenance' && (isPublicNotice(item, now) || (item.state === 'withdrawn' && item.outcome === 'completed'));
}

export function isNoticePinned(item: NoticeInput, now: number) {
  return item.pinned === true && noticeStatus(item, now) !== 'expired';
}

export function compareNoticeDates(a: Notice, b: Notice) {
  return (b.publishAt ?? b.updatedAt) - (a.publishAt ?? a.updatedAt) || b.updatedAt - a.updatedAt;
}

export function compareNoticeOrder(a: Notice, b: Notice, now: number) {
  return Number(isNoticePinned(b, now)) - Number(isNoticePinned(a, now)) || compareNoticeDates(a, b);
}

/** 未配置的公告和历史版本继续使用原有提醒节点。 */
export function reminderPolicyOf(item: Pick<MaintenanceNotice, 'reminderPolicy'>): ReminderPolicy {
  return item.reminderPolicy ?? {
    lobbyLeadMinutes: null, roomLeadMinutes: 60, repeatMinutes: [15, 5], remindAtStart: true, recoveryHours: 24,
  };
}

export function maintenanceLobbyVisible(item: MaintenanceNotice, now: number) {
  if (!isPublicNotice(item, now)) return false;
  const { lobbyLeadMinutes, recoveryHours } = reminderPolicyOf(item);
  if (item.outcome === 'cancelled') return now < item.updatedAt + recoveryHours * 3_600_000;
  return lobbyLeadMinutes === null || item.startsAt - now <= lobbyLeadMinutes * 60_000;
}

/** 阶段名沿用旧版收起记录。关闭开始提醒时，进入维护时段也保留最后一次收起。 */
export function maintenanceRoomStage(item: MaintenanceNotice, now: number): string | null {
  if (!isPublicNotice(item, now) || item.outcome !== 'planned') return null;
  const { roomLeadMinutes, repeatMinutes, remindAtStart } = reminderPolicyOf(item);
  const remaining = (item.startsAt - now) / 60_000;
  if (remaining > roomLeadMinutes) return null;
  if (remaining <= 0 && remindAtStart) return 'window';
  let stage = roomLeadMinutes;
  for (const time of repeatMinutes) if (remaining <= time) stage = Math.min(stage, time);
  return String(stage);
}

export const noticeStatusLabels = {
  draft: '草稿', scheduled: '待发布', withdrawn: '已撤下', archived: '已归档', published: '已发布',
  expired: '已到期', upcoming: '维护预告', ongoing: '计划维护时段', overdue: '等待确认恢复', completed: '已完成', cancelled: '已取消',
} as const;
export type NoticeStatus = keyof typeof noticeStatusLabels;

/** 时间只影响显示，不能据此变更房间或推断服务可用性。 */
export function noticeStatus(input: NoticeInput, now: number): NoticeStatus {
  if (input.state !== 'published') return input.state;
  if (input.publishAt !== null && input.publishAt > now) return 'scheduled';
  if (input.kind === 'maintenance') {
    if (input.outcome !== 'planned') return input.outcome;
    return now < input.startsAt ? 'upcoming' : now < input.endsAt ? 'ongoing' : 'overdue';
  }
  return input.kind === 'announcement' && input.expiresAt !== null && now >= input.expiresAt ? 'expired' : 'published';
}
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
export function formatNoticeTime(ms: number): string { return clock.format(ms); }

import { useCopy } from '../../shared/i18n';
import { CalendarClock, Clock3, Megaphone, Pin, ScrollText, Wrench } from 'lucide-react';
import { formatNoticeTime, isNoticePinned, noticeScopeLabels, noticeStatus, noticeStatusLabels, type Notice } from '@ticktale/protocol';
import './notices.css';

export const noticeLabels = { maintenance: '维护', release: '更新日志', announcement: '站内公告' };
const icons = { maintenance: Wrench, release: ScrollText, announcement: Megaphone };
const calendar = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' });

export function NoticeMeta({ notice, now }: { notice: Notice; now: number }) {
  const { t } = useCopy();
  const Icon = icons[notice.kind];
  const status = noticeStatus(notice, now);
  const label = notice.kind === 'release' ? (notice.version ? 'v' + notice.version : noticeLabels.release)
    : notice.kind === 'maintenance' ? noticeStatusLabels[status]
    : status === 'expired' ? t('已到期') : notice.priority === 'important' ? t('重要公告') : noticeLabels.announcement;
  return <span className="notice-meta" data-status={status}>
    {isNoticePinned(notice, now) && <span><Pin size={14} aria-hidden="true" />置顶</span>}
    <span><Icon size={15} strokeWidth={1.7} aria-hidden="true" />{label}</span>
    {notice.publishAt !== null && <time dateTime={new Date(notice.publishAt).toISOString()}>{calendar.format(notice.publishAt)}</time>}
  </span>;
}

/** 正文与后台预览共用。所有内容按纯文本排版，跳转由阅读器处理。 */
export function NoticeArticle({ notice, now }: { notice: Notice; now: number }) {
  const { t } = useCopy();
  return <article className="notice-article">
    <NoticeMeta notice={notice} now={now} />
    <h2>{notice.title}</h2>
    {notice.summary && <p className="notice-article__lead">{notice.summary}</p>}
    {notice.kind === 'maintenance' && <section className="notice-window" aria-label={t('维护安排')}>
      <h3><CalendarClock size={18} aria-hidden="true" />{notice.outcome === 'planned' ? '计划时段' : '原计划时段'}<small>{t('北京时间')}</small></h3>
      <p>{formatNoticeTime(notice.startsAt)} 至 {formatNoticeTime(notice.endsAt)}</p>
      <p>影响范围　{notice.scopes.map(s => noticeScopeLabels[s]).join('、')}</p>
      {noticeStatus(notice, now) === 'overdue' && <p className="notice-window__late">已过预计结束时间，恢复情况待确认。</p>}
    </section>}
    {notice.kind === 'announcement' && notice.expiresAt !== null && <p className="notice-expiry">
      <Clock3 size={15} aria-hidden="true" />有效至 {formatNoticeTime(notice.expiresAt)}（北京时间）
    </p>}
    {notice.body && <p className="notice-article__body">{notice.body}</p>}
    {notice.kind === 'release' && notice.sections.map(({ category, items }, index) => <section key={index} className="notice-changes">
      <h3>{category}</h3>
      <ul>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
    </section>)}
  </article>;
}

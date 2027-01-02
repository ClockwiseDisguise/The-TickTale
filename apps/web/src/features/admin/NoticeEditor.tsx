import { useState } from 'react';
import { Clock3, Eye } from 'lucide-react';
import { formatNoticeTime, noticeScopeLabels, noticeStatus, type AdminNotice, type NoticeInput, type NoticeScope } from '@ticktale/protocol';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { dateValue, nextHour, noticeKinds, prepareNotice, readDate, type Editor } from './noticeEditing';
import { ReleaseFields } from './ReleaseFields';
import { AdminNoticePreview, ReminderPolicyFields } from './ReminderPolicyFields';

type Maintenance = Extract<NoticeInput, { kind: 'maintenance' }>;
const scopes = Object.keys(noticeScopeLabels) as NoticeScope[];

function TimeField({ label, time, change }: { label: string; time: number | null; change(value: number | null): void }) {
  return <Field label={label}>
    <input type="datetime-local" value={dateValue(time)} onChange={e => change(readDate(e.target.value))} />
  </Field>;
}

function MaintenanceFields({ input, change }: { input: Maintenance; change(data: Maintenance): void }) {
  function toggle(scope: NoticeScope) {
    const selected = input.scopes.includes(scope);
    const next = scopes.filter(key => key === scope ? !selected : scope !== 'all' && key !== 'all' && input.scopes.includes(key));
    change({ ...input, scopes: next });
  }
  return <>
    <div className="notice-edit-pair">
      <TimeField label="维护开始" time={input.startsAt} change={time => change({ ...input, startsAt: time ?? NaN })} />
      <TimeField label="预计结束" time={input.endsAt} change={time => change({ ...input, endsAt: time ?? NaN })} />
    </div>
    <div className="notice-edit-outcome">
      <Field label="维护状态">
        <select value={input.outcome} onChange={e => change({ ...input, outcome: e.target.value as Maintenance['outcome'] })}>
          <option value="planned">按计划维护</option>
          <option value="completed">已恢复服务</option>
          <option value="cancelled">已取消维护</option>
        </select>
      </Field>
      {input.outcome === 'planned' && <button type="button" className="button button--ghost" disabled={!Number.isFinite(input.endsAt)}
        onClick={() => change({ ...input, endsAt: input.endsAt + 30 * 60_000 })}><Clock3 size={16} />延期 30 分钟</button>}
    </div>
    <fieldset className="notice-edit-scopes">
      <legend className="field__label">影响范围</legend>
      <div>{scopes.map(scope => <label key={scope}>
        <input type="checkbox" checked={input.scopes.includes(scope)} onChange={() => toggle(scope)} />{noticeScopeLabels[scope]}
      </label>)}</div>
      <p className="field__hint">房间只在发牌前提醒，不限制开局。调整时段、范围或策略会重新提醒。</p>
    </fieldset>
    {input.outcome !== 'completed' && <ReminderPolicyFields input={input} change={change} />}
  </>;
}

export function NoticeEditor({ editor, notices, offset, busy, error, save, close }: {
  editor: Editor; notices: AdminNotice[]; offset: number; busy: boolean; error: string;
  save(input: NoticeInput, asNew?: boolean): void; close(): void;
}) {
  const { initial, previous } = editor;
  const now = Date.now() + offset;
  const [input, setInput] = useState(initial);
  const [wantsSchedule, setScheduled] = useState(() => initial.publishAt !== null && initial.publishAt > now);
  const [review, setReview] = useState<{ data: NoticeInput; publish: boolean }>();
  const [discard, setDiscard] = useState(false);
  const [issue, setIssue] = useState('');
  const live = previous?.state === 'published' && noticeStatus(previous, now) !== 'scheduled';
  const completing = input.kind === 'maintenance' && input.outcome === 'completed';
  const scheduled = wantsSchedule && !live && !completing;
  const conflict = previous && notices.some(item => item.id === previous.id && item.revision !== previous.revision);
  const action = completing ? '完成并撤下' : live ? '更新公告' : scheduled ? '定时发布' : '立即发布';
  function change(next: NoticeInput) { setIssue(''); setInput(next); }
  function prepare(intent: 'preview' | 'publish' | 'draft') {
    const result = prepareNotice(input, intent === 'publish', scheduled, Date.now() + offset, previous);
    if (!result.data) { setIssue(result.error); return; }
    setIssue('');
    if (intent === 'draft') save(result.data, conflict);
    else setReview({ data: result.data, publish: intent === 'publish' });
  }
  function dismiss() {
    if (JSON.stringify(initial) !== JSON.stringify(input)) setDiscard(true);
    else close();
  }
  const publication = review?.data.publishAt ?? now;
  return <>
    <Modal title={(previous ? '编辑' : '新建') + noticeKinds[input.kind]} onClose={dismiss} dismissible={!busy}
      headingAction={<span className="notice-edit-time">北京时间</span>} footer={<>
        {(issue || error || conflict) && <p className="notice-edit-error field__error" role="alert">
          {issue || (conflict ? '原公告已有新版本，可将本次修改另存为草稿。' : error)}
        </p>}
        <button type="button" className="button button--ghost" disabled={busy} onClick={() => prepare('preview')}><Eye size={16} />预览</button>
        {(!live || conflict) && <button type="button" className="button button--secondary" disabled={busy} onClick={() => prepare('draft')}>
          {conflict ? '另存为草稿' : previous?.state === 'published' ? '转为草稿' : '保存草稿'}
        </button>}
        <button type="button" className="button button--primary" disabled={busy || conflict} onClick={() => prepare('publish')}>
          {busy ? '保存中…' : action}
        </button>
      </>}>
      <fieldset className="notice-edit" disabled={busy}>
        <Field label="标题">
          <input maxLength={80} value={input.title} placeholder="填写清晰、简短的标题" onChange={e => change({ ...input, title: e.target.value })} />
        </Field>
        <Field label="摘要" hint={'发布时必填，' + input.summary.length + ' / 240 字'}>
          <textarea rows={2} maxLength={240} value={input.summary} placeholder={input.kind === 'maintenance' ? '简述维护原因、影响和玩家需要做的准备' : '用一两句话概括本次内容'}
            onChange={e => change({ ...input, summary: e.target.value })} />
        </Field>
        {input.kind === 'maintenance' && <MaintenanceFields input={input} change={change} />}
        {input.kind === 'release' && <ReleaseFields input={input} change={change} notices={notices} now={now} />}
        {input.kind === 'announcement' && <div className="notice-edit-pair">
          <Field label="提醒级别">
            <select value={input.priority} onChange={e => change({ ...input, priority: e.target.value === 'normal' ? 'normal' : 'important' })}>
              <option value="normal">普通</option><option value="important">重要</option>
            </select>
          </Field>
          <TimeField label="截止时间（选填）" time={input.expiresAt} change={expiresAt => change({ ...input, expiresAt })} />
        </div>}
        <Field label="正文（选填）">
          <textarea rows={4} value={input.body} maxLength={6000} placeholder="补充说明，保留换行" onChange={e => change({ ...input, body: e.target.value })} />
        </Field>
        {!completing && <div className="notice-edit-schedule">
          <label>
            <input type="checkbox" checked={!!input.pinned} onChange={e => change({ ...input, pinned: e.target.checked })} />
            置顶公告
          </label>
          {!live && <label>
            <input type="checkbox" checked={scheduled} onChange={e => {
              setScheduled(e.target.checked);
              change({ ...input, publishAt: e.target.checked ? nextHour(now) : null });
            }} />指定发布时间
          </label>}
          {scheduled && <TimeField label="发布时间" time={input.publishAt} change={publishAt => change({ ...input, publishAt })} />}
        </div>}
      </fieldset>
    </Modal>
    {review && <Modal title={review.publish ? '确认' + action : '预览公告'} onClose={() => setReview(undefined)} footer={<>
      <button type="button" className="button button--secondary" onClick={() => setReview(undefined)}>返回编辑</button>
      {review.publish && <button type="button" className="button button--primary" onClick={() => {
        setReview(undefined);
        if (scheduled && publication <= Date.now() + offset) {
          setIssue('预约时间已过，请重新选择发布时间。');
          return;
        }
        save(review.data);
      }}>{completing ? '确认撤下' : live ? '确认更新' : '确认发布'}</button>}
    </>}>
      {review.publish && <p className="notice-edit-confirm">
        {completing ? '确认恢复服务后，公告将立即撤下，仅后台保留记录。'
          : scheduled ? '将于北京时间 ' + formatNoticeTime(publication) + ' 公开。' : '确认后，所有访客和玩家都能看到这篇公告。'}
        {input.kind === 'release' && '请核对版本号和实际上线内容。'}
      </p>}
      <AdminNoticePreview notice={{ ...review.data, id: 'preview', state: completing ? 'withdrawn' : 'published',
        publishAt: completing ? null : publication, revision: 1, reminderRevision: 1, updatedAt: now }}
        now={Math.max(now, publication)} />
    </Modal>}
    {discard && <Modal title="放弃本次编辑？" onClose={() => setDiscard(false)} footer={<>
      <button className="button button--secondary" type="button" onClick={() => setDiscard(false)}>继续编辑</button>
      <button className="button button--danger" type="button" onClick={close}>放弃修改</button>
    </>}>未保存的公告内容将丢失。</Modal>}
  </>;
}

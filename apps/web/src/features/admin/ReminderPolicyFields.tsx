import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Bell, ChevronDown, Plus, RotateCcw, X } from 'lucide-react';
import {
  reminderLimits, reminderPolicyOf, reminderPolicySchema, type Notice, type NoticeInput, type ReminderPolicy,
} from '@ticktale/protocol';
import { NoticeArticle } from '../notices/NoticeArticle';

type Maintenance = Extract<NoticeInput, { kind: 'maintenance' }>;

function policySummary(policy: ReminderPolicy) {
  const { lobbyLeadMinutes, roomLeadMinutes, repeatMinutes, remindAtStart, recoveryHours } = policy;
  const lobby = lobbyLeadMinutes === null ? '发布时在大厅显示'
    : lobbyLeadMinutes ? '大厅提前 ' + lobbyLeadMinutes + ' 分钟' : '维护开始时在大厅显示';
  const room = '房间提前 ' + [roomLeadMinutes, ...repeatMinutes].join('、') + ' 分钟' + (remindAtStart ? '，开始时再提醒' : '');
  const cancellation = recoveryHours ? '取消维护后保留 ' + recoveryHours + ' 小时' : '取消维护后不显示';
  return [lobby, room, cancellation].join(' · ');
}

export function AdminNoticePreview({ notice, now }: { notice: Notice; now: number }) {
  return <>
    <NoticeArticle notice={notice} now={now} />
    {notice.kind === 'maintenance' && notice.outcome !== 'completed' && <div className="notice-policy-review">
      <Bell size={16} aria-hidden="true" /><span>{policySummary(reminderPolicyOf(notice))}</span>
    </div>}
  </>;
}

function Duration({ label, value, min, max, hours, change, remove }: {
  label: string; value: number; min: number; max: number; hours?: boolean;
  change(value: number): void; remove?(): void;
}) {
  const unit = hours ? '小时' : '分钟';
  return <span className="notice-duration">
    <input aria-label={label + '（' + unit + '）'} type="number" inputMode="numeric" required min={min} max={max}
      value={Number.isFinite(value) ? value : ''} autoFocus={!!remove && !Number.isFinite(value)}
      onChange={e => change(e.target.valueAsNumber)} />
    <span aria-hidden="true">{unit}</span>
    {remove && <button type="button" aria-label={'移除' + label} onClick={remove}><X size={15} /></button>}
  </span>;
}

export function ReminderPolicyFields({ input, change }: { input: Maintenance; change(data: Maintenance): void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (open) section.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);
  const policy = reminderPolicyOf(input);
  const { lobbyLeadMinutes, roomLeadMinutes, repeatMinutes, remindAtStart, recoveryHours } = policy;
  const result = reminderPolicySchema.safeParse(policy);
  const issue = result.error?.issues[0]?.message;
  const patch = (values: Partial<ReminderPolicy>) => change({ ...input, reminderPolicy: { ...policy, ...values } });
  return <section className="notice-policy" ref={section}>
    <button className="notice-policy-toggle" type="button" aria-label="提醒策略" aria-expanded={open}
      aria-controls={id} aria-describedby={open ? undefined : id + '-summary'} onClick={() => setOpen(!open)}>
      <Bell size={17} aria-hidden="true" /><strong>提醒策略</strong>
      {!open && <span id={id + '-summary'} className={issue ? 'field__error' : 'field__hint'}>
        {result.success ? policySummary(result.data) : issue}
      </span>}
      <ChevronDown size={17} aria-hidden="true" />
    </button>
    <div id={id} hidden={!open}>
      <div className="notice-policy-rows">
        <div className="field__label">大厅横幅</div>
        <div>
          <select aria-label="大厅横幅" value={lobbyLeadMinutes === null ? 'publish' : 'before'}
            onChange={e => patch({ lobbyLeadMinutes: e.target.value === 'publish' ? null : roomLeadMinutes })}>
            <option value="publish">随公告发布</option>
            <option value="before">提前显示</option>
          </select>
          {lobbyLeadMinutes !== null && <Duration label="大厅提前时间" value={lobbyLeadMinutes} min={0} max={reminderLimits.leadMinutes}
            change={value => patch({ lobbyLeadMinutes: value })} />}
          {lobbyLeadMinutes === 0 && <span className="field__hint">维护开始时显示</span>}
        </div>
        <div className="field__label">房间首次提醒</div>
        <div>
          <Duration label="房间首次提醒提前时间" value={roomLeadMinutes} min={1} max={reminderLimits.leadMinutes}
            change={value => patch({ roomLeadMinutes: value })} />
          <label><input type="checkbox" checked={remindAtStart} onChange={e => patch({ remindAtStart: e.target.checked })} />
            维护开始时再次提醒</label>
        </div>
        <div className="field__label">房间再次提醒</div>
        <div>
          {repeatMinutes.map((time, i) => <Duration key={i} label={'再次提醒节点 ' + (i + 1)} min={1}
            max={roomLeadMinutes > 1 ? roomLeadMinutes - 1 : reminderLimits.leadMinutes - 1} value={time}
            change={value => patch({ repeatMinutes: repeatMinutes.map((n, j) => i === j ? value : n) })}
            remove={() => patch({ repeatMinutes: repeatMinutes.filter((_, j) => i !== j) })} />)}
          {!repeatMinutes.length && <span className="field__hint">无额外提前提醒</span>}
          {repeatMinutes.length < Math.min(roomLeadMinutes - 1, reminderLimits.repeats) && <button className="text-button" type="button"
            onClick={() => patch({ repeatMinutes: [...repeatMinutes, NaN] })}><Plus size={16} />添加节点</button>}
        </div>
        <div className="field__label">取消维护后</div>
        <div>
          <Duration label="大厅横幅保留时间" value={recoveryHours} min={0} max={reminderLimits.recoveryHours} hours
            change={value => patch({ recoveryHours: value })} />
          <span className="field__hint">填 0 不在大厅显示</span>
        </div>
      </div>
      <div className="notice-policy-bottom">
        <span className={issue ? 'field__error' : 'field__hint'} aria-live="polite">
          {issue ?? '按维护开始时间倒推，只在发布后提醒。'}
        </span>
        <button type="button" className="text-button" onClick={() => change({ ...input, reminderPolicy: undefined })}>
          <RotateCcw size={14} />恢复默认
        </button>
      </div>
    </div>
  </section>;
}

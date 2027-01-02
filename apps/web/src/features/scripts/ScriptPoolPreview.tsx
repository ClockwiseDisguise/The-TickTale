import { useCopy } from '../../shared/i18n';
import { useState } from 'react';
import { BookmarkPlus, Check, Flag } from 'lucide-react';
import { scriptReportReasons, type ScriptPoolAction, type ScriptPoolItem } from '@ticktale/protocol';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { ScriptPreview } from './ScriptPreview';
import { playerCountLabel } from './ScriptHints';

type Action = Exclude<ScriptPoolAction, { action: 'publish' }>;
type Confirm = Exclude<Action['action'], 'collect'>;
const titles = { withdraw: '撤回发布', takedown: '下架剧本', dismiss: '忽略举报', report: '举报剧本' };
const consequences = {
  withdraw: '撤回后，其他人将无法在剧本广场查看或收录这部剧本。已收录的副本和房间不受影响。',
  takedown: '下架后，所有人都无法在剧本广场找到这部剧本，发布者也无法从该原稿重新发布。已收录的副本不受影响。',
  dismiss: '将清除这部剧本当前收到的全部举报。剧本继续公开。',
  report: '管理员会看到举报原因。剧本在管理员处理前仍会公开。',
};

export function reportSummary(item: ScriptPoolItem) {
  return Object.entries(scriptReportReasons).flatMap(([reason, label]) => {
    const count = item.reports?.[reason as keyof typeof scriptReportReasons];
    return count ? [label + ' ' + count] : [];
  }).join(' · ');
}

export function ScriptPoolPreview({ item, admin, guest, busy, error, onAction, onClose, onLogin }: {
  item: ScriptPoolItem; admin: boolean; guest: boolean; busy: boolean; error: string;
  onAction(input: Action): void; onClose(): void; onLogin?(): void;
}) {
  const { t } = useCopy();
  const [confirm, setConfirm] = useState<Confirm>();
  const [reason, setReason] = useState<keyof typeof scriptReportReasons>('spam');
  const { id, revision, snapshot, mine, collected } = item;
  const reports = reportSummary(item);
  const author = snapshot.author === snapshot.publisher ? '' : ' · 原作者 ' + snapshot.author;
  function submit(action: Confirm) {
    onAction(action === 'report' ? { action, id, revision, reason } : { action, id, revision });
  }
  if (confirm) return <Modal title={titles[confirm]} onClose={() => setConfirm(undefined)} dismissible={!busy} footer={<>
    <button type="button" className="button button--ghost" disabled={busy} onClick={() => setConfirm(undefined)}>{t('取消')}</button>
    <button type="button" className={confirm === 'report' ? 'button button--primary' : 'button button--danger'}
      disabled={busy} onClick={() => submit(confirm)}>{busy ? t('正在处理…') : '确认' + titles[confirm].slice(0, 2)}</button>
  </>}>
    <div className="publication-form">
      <h3>{snapshot.name}</h3>
      {confirm === 'report' && <Field label="举报原因">
        <select disabled={busy} value={reason} onChange={event => setReason(event.target.value as typeof reason)}>
          {Object.entries(scriptReportReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </Field>}
      <p>{consequences[confirm]}</p>
      {error && <p role="alert" className="inline-error">{error}</p>}
    </div>
  </Modal>;
  return <Modal title={snapshot.name} onClose={onClose} dismissible={!busy} footer={<>
    {error && <p className="pool-action-error inline-error" role="alert">{error}</p>}
    <button type="button" className="button button--ghost" disabled={busy} onClick={onClose}>{t('返回列表')}</button>
    {guest ? <button type="button" className="button button--primary" onClick={onLogin}>登录后收录</button>
      : mine ? <button type="button" className="button button--danger" onClick={() => setConfirm('withdraw')}>撤回发布</button>
      : <button type="button" className="button button--primary" disabled={collected || busy}
        onClick={() => onAction({ action: 'collect', id, revision })}>
        {collected ? <Check size={16} /> : <BookmarkPlus size={16} />}{collected ? '已收录' : busy ? '正在收录…' : '加入我的剧本库'}
      </button>}
  </>}>
    <div className="pool-preview">
      <div className="pool-preview__meta">
        <p>发布者 {snapshot.publisher}{author} · 第 {revision} 版</p>
        <p>{playerCountLabel(snapshot.playable)} · {snapshot.roles.length} 名角色 · {item.collections} 人收录</p>
      </div>
      {item.description && <p>{item.description}</p>}
      {!guest && (!mine || admin) && <div className="pool-moderation">
        {admin && reports && <span>收到举报 · {reports}</span>}
        {admin && reports && <button type="button" className="text-button" onClick={() => setConfirm('dismiss')}>忽略举报</button>}
        {admin ? <button type="button" className="text-button" onClick={() => setConfirm('takedown')}>下架剧本</button>
          : <button type="button" className="text-button" disabled={item.reported} onClick={() => setConfirm('report')}>
            <Flag size={14} />{item.reported ? '已举报' : '举报剧本'}
          </button>}
      </div>}
      <ScriptPreview roles={snapshot.roles} />
    </div>
  </Modal>;
}

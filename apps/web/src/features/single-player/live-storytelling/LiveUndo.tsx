import { useCopy } from '../../../shared/i18n';
import { useRef, useState } from 'react';
import { ChevronRight, History, Moon, Sun, Undo2 } from 'lucide-react';
import type { LiveUndoStep } from '@ticktale/protocol';
import { Modal } from '../../../shared/ui/Modal';
import { notify } from '../../../shared/ui/useToast';
import { useLiveDay } from '../../game/day/LiveDayProvider';
import { useLive } from './context';

type Selection = { version: number; steps: LiveUndoStep[]; target: number; browsing?: boolean };

function Step({ item }: { item: LiveUndoStep }) {
  const Icon = item.phase.endsWith('天') ? Sun : Moon;
  return <>
    <span className="live-undo__phase"><Icon size={15} aria-hidden="true" />{item.phase}</span>
    <span className="live-undo__copy"><strong>{item.label}</strong>{item.detail && <small>{item.detail}</small>}</span>
  </>;
}

export function LiveUndo({ blocked, target }: { blocked?: boolean; target?: LiveUndoStep }) {
  const { t } = useCopy();
  const live = useLive()!;
  const day = useLiveDay();
  const [selection, select] = useState<Selection>();
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const { snapshot } = live.state;
  const liveUndo=live.history;
  const version=live.historyVersion;
  const preparing=!!live.returned && live.firstNightStarted;
  const current = target ?? liveUndo?.at(-1);
  if (!current || !liveUndo || (!preparing && (!live.state.liveSave || live.state.liveLocked))) return null;
  const disabled = !!(blocked || day?.busy || live.busy || sending);
  const affected = selection?.steps.slice(selection.target) ?? [];
  const many = affected.length > 1;
  const death = affected.some(item => item.caution === 'death');
  const recount = affected.some(item => item.caution === 'vote');
  const publicAction = affected.some(item => item.caution);
  const stale = selection && (selection.version !== version || selection.steps.length!==liveUndo.length);
  const opening=affected.some(item=>item.step<0);
  const draftCount = day?.hands.length ?? 0;
  const close = () => { if (!pending.current) select(undefined); };
  function open() {
    if (!current || !liveUndo || (!preparing && live.isShielded())) return;
    setError('');
    select({ version, steps: liveUndo, target: liveUndo.findIndex(item=>item.step===current.step) });
  }
  async function confirm() {
    if (!selection || disabled || pending.current || stale || !affected[0] || (!preparing && live.isShielded())) return;
    pending.current = true;
    setSending(true);
    setError('');
    try {
      await live.undo(affected[0].step, selection.version);
      notify('已撤销 ' + affected.length + ' 步', 'success');
      select(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '未能恢复进度，请刷新后核对存档。');
    } finally {
      pending.current = false;
      setSending(false);
    }
  }
  return <>
    <button type="button" className={target ? 'button button--ghost live-undo-back' : 'live-tool live-undo-trigger'}
      disabled={disabled} onClick={open} aria-haspopup="dialog">
      {target ? <Undo2 size={16} aria-hidden="true" /> : <History size={17} aria-hidden="true" />}
      {target ? '回退至此' : '回退'}
    </button>
    {selection && <Modal title={selection.browsing ? '选择回退位置' : many ? '回退到这一步之前？' : '撤销上一步？'}
      onClose={close} dismissible={!sending} period={live.firstNightStarted && liveUndo.some(item=>item.step<0)?'theme':snapshot.game?.phase}
      footer={selection.browsing ? <button type="button" className="button button--secondary"
        onClick={() => select({ ...selection, browsing: false })}>{t('返回')}</button> : <>
        <button type="button" className="button button--secondary" onClick={close} disabled={sending}>{t('取消')}</button>
        <button type="button" className={'button ' + (many || death ? 'button--danger' : 'button--primary')}
          disabled={disabled || stale} onClick={confirm}>
          {sending ? '正在恢复…' : many ? '撤销这 ' + affected.length + ' 步' : '确认撤销'}
        </button>
      </>}>
      <div className="live-undo" aria-busy={sending}>
        {selection.browsing ? <>
          <p>选中一步，先查看将一起撤销的操作。</p>
          <ol className="live-undo__list" key="browse" aria-label="可回退的操作">
            {selection.steps.map((item, index) => <li key={item.step}>
              <button type="button" className="live-undo__row" aria-current={selection.target === index ? 'step' : undefined}
                onClick={() => select({ ...selection, target: index, browsing: false })}>
                <Step item={item} /><ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>).reverse()}
          </ol>
        </> : <>
          <div className="live-undo__caption">
            <span>{many ? '将撤销以下 ' + affected.length + ' 步' : '将撤销'}</span>
            {selection.steps.length > 1 && <button type="button" disabled={sending}
              onClick={() => { setError(''); select({ ...selection, browsing: true }); }}>
              <History size={15} aria-hidden="true" />选择其他步骤
            </button>}
          </div>
          <ol className="live-undo__list" key={selection.target} aria-label="将撤销的操作" tabIndex={many ? 0 : undefined}>
            {affected.map(item => <li key={item.step} className="live-undo__row"><Step item={item} /></li>)}
          </ol>
          <div className="live-undo__notice">
            {!!draftCount && <p>未提交的 {draftCount} 次举手变更会清空。只想改票，可取消后点「撤销误录」。</p>}
            {recount && <p>票数、死票和待处决人选会一起恢复。</p>}
            {death && <p>死亡及其引发的后续效果也会撤销。</p>}
            {opening && <p>保留玩家昵称和已抽牌面。{affected.some(item=>item.step===-2)?'回退后可以重新分配身份。':''}</p>}
            <p>{publicAction ? '已公布的信息请向全桌更正。' : '已展示或口头告知的信息无法收回，请单独向有关玩家更正。'}</p>
          </div>
        </>}
        {(error || stale) && <p className="live-undo__error" role="alert">{error || '进度已变更，请关闭后重新选择。'}</p>}
      </div>
    </Modal>}
  </>;
}

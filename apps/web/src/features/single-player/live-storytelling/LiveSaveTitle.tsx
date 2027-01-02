import { useCopy } from '../../../shared/i18n';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BookPlus, Copy, FolderOpen, Pencil, Trash2 } from 'lucide-react';
import { liveSaveListSchema, simulationResponseSchema, type LiveSaveCommand, type LiveSaveSummary, type SimulationState } from '@ticktale/protocol';
import { http } from '../../../shared/network';
import { Modal } from '../../../shared/ui/Modal';
import type { SimulationSession } from '../session';
import { useLive, type LiveControls } from './context';
import { isSaveRestoreFailure } from './saveErrors';

type Props = {
  session: SimulationSession;
  current: LiveSaveSummary;
  onSwitch(state: SimulationState): void;
  blocked: boolean;
  details?: ReactNode;
};

const time = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const saveKey = ({ id, version }: LiveSaveSummary) => ({ id, version });

export function LiveSaveTitle({ onSwitch, ...props }: Props) {
  const { t } = useCopy();
  const live = useLive()!;
  const [open, setOpen] = useState(false);
  const disabled = props.blocked || live.busy || live.isShielded();
  return <>
    <h1 className="live-save-title"><button type="button" aria-haspopup="dialog"
      aria-label={`${props.current.name} ${t('切换存档')}`}
      title={props.current.name} disabled={disabled} onClick={() => setOpen(true)}>
      <span className="live-save-name">{props.current.name}</span>
      <span className="live-save-switch"><FolderOpen size={15} aria-hidden="true" />
        <span>{t('切换存档')}</span><span className="live-save-short">{t('存档')}</span>
      </span>
    </button></h1>
    {open && !live.isShielded() && createPortal(
      <div className="live-save-dialog">
        <SaveDialog editor={{ ...props, live, blocked: disabled }} onSwitch={onSwitch} close={() => setOpen(false)} />
      </div>, document.body,
    )}
  </>;
}

export function LiveSaveRecovery({ onSwitch }: Pick<Props, 'onSwitch'>) {
  const { t } = useCopy();
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="button button--primary" aria-haspopup="dialog" onClick={() => setOpen(true)}>{t('切换存档')}</button>
    {open && createPortal(
      <div className="live-save-dialog">
        <SaveDialog onSwitch={onSwitch} close={() => setOpen(false)} />
      </div>, document.body,
    )}
  </>;
}

function SaveDialog({ editor, onSwitch, close }: {
  editor?: Omit<Props, 'onSwitch'> & { live: LiveControls };
  onSwitch(state: SimulationState): void;
  close(): void;
}) {
  const { t } = useCopy();
  const { session, current, blocked, details, live } = editor ?? {};
  const [items, setItems] = useState<LiveSaveSummary[]>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [edit, setEdit] = useState<LiveSaveCommand>();
  const [busy, setBusy] = useState(false);
  const disabled = busy || blocked;
  const unfinished = items?.filter(item => !item.finished) ?? [];
  const full = unfinished.length >= 20;
  const finished = items?.filter(item => item.finished && item.id !== current?.id) ?? [];
  const target = items?.find(item => edit && 'id' in edit && item.id === edit.id);
  const game = live?.state.snapshot.game;
  const warn = !!game?.decisions.length || !!game?.voting;

  useEffect(() => {
    let active = true;
    setError('');
    void (async () => {
      await session?.flushPreparation();
      if (!active || live?.isShielded()) return;
      const list = liveSaveListSchema.parse(await http('/single-player/saves'));
      if (!active) return;
      const latest = session?.getSnapshot().state.liveSave;
      if (session && !list.items.some(item => item.id === latest?.id && item.version === latest.version)) {
        throw new Error('当前存档已更改，请重新连接。');
      }
      setItems(list.items);
    })().catch(failure => {
      if (active) setError(failure instanceof Error ? failure.message : '读取存档失败，请重试。');
    });
    return () => { active = false; };
  }, [session, attempt, live?.isShielded]);

  async function execute(command: LiveSaveCommand) {
    if (disabled || live?.isShielded()) return;
    if (!editor && command.type !== 'open' && command.type !== 'new') return;
    setBusy(true);
    setError('');
    try {
      const { state } = editor ? await editor.session.runLiveSave(async () => {
        const latest = editor.session.getSnapshot().state.liveSave;
        if (editor.live.isShielded() || latest?.id !== editor.current.id) throw new Error('请返回当前对局重试。');
        const request = 'id' in command && command.id === latest.id ? { ...command, version: latest.version } : command;
        const result = simulationResponseSchema.parse(await http('/single-player/saves', request));
        if (!result.state && command.type === 'delete') {
          return simulationResponseSchema.parse(await http('/single-player', { mode: 'live-storytelling' }));
        }
        return result;
      }, command.type === 'rename' && command.id === editor.current.id)
        : simulationResponseSchema.parse(await http('/single-player/saves', command));
      if (!state) throw new Error('未能打开对局，请重新连接。');
      if (state.id !== live?.state.id) onSwitch(state);
      close();
    } catch (failure) {
      setError(command.type === 'open' && isSaveRestoreFailure(failure)
        ? '这个存档暂时无法恢复，请选择其他存档或新建对局。'
        : failure instanceof Error ? failure.message : '操作失败，请重试。');
    } finally { setBusy(false); }
  }
  function choose(command: LiveSaveCommand) {
    if (command.type === 'delete' || command.type === 'rename' || warn) setEdit(command);
    else void execute(command);
  }
  function row(item: LiveSaveSummary) {
    const selected = item.id === current?.id;
    const script = item.scriptName === item.name ? '' : (item.scriptName ?? '未选剧本') + ' · ';
    const updated = time.format(item.updatedAt);
    return <li className="live-save-row" key={item.id} data-current={selected}>
      <button type="button" className="live-save-entry" disabled={disabled} aria-current={selected || undefined}
        title={selected ? item.name : `切换到「${item.name}」`}
        onClick={() => selected ? close() : choose({ type: 'open', ...saveKey(item) })}>
        <span className="live-save-heading"><strong>{item.name}</strong>{selected && <small>{t('当前')}</small>}</span>
        <span>{script}{item.seatCount} 人 · {item.phase}</span>
        <time dateTime={new Date(item.updatedAt).toISOString()} title={`更新于 ${updated}`}>{updated}</time>
      </button>
      {editor && <div className="live-save-actions">
        <button type="button" aria-label={`重命名「${item.name}」`} title="重命名" disabled={disabled}
          onClick={() => choose({ type: 'rename', ...saveKey(item), name: item.name })}><Pencil size={16} /></button>
        <button type="button" aria-label={`复制「${item.name}」为下一局`} title="复制剧本、昵称和座次，重新分配角色" disabled={disabled || full}
          onClick={() => choose({ type: 'copy', ...saveKey(item) })}><Copy size={16} /></button>
        <button type="button" aria-label={`删除「${item.name}」`} title={t('删除')} disabled={disabled}
          onClick={() => choose({ type: 'delete', ...saveKey(item) })}><Trash2 size={16} /></button>
      </div>}
    </li>;
  }
  const title = !edit ? '对局存档' : edit.type === 'rename' ? '重命名存档' : edit.type === 'delete' ? '删除存档？' : '切换对局？';
  const cancel = () => { setEdit(undefined); setError(''); };
  return <Modal title={title} onClose={edit ? cancel : close} dismissible={!busy} footer={edit ? <>
    <button className="button button--secondary" disabled={busy} onClick={cancel}>{t('取消')}</button>
    <button className={edit.type === 'delete' ? 'button button--danger' : 'button button--primary'}
      disabled={disabled || (edit.type === 'rename' && !edit.name.trim())} onClick={() => void execute(edit)}>
      {edit.type === 'delete' ? t('确认删除') : edit.type === 'rename' ? t('保存') : '确认切换'}
    </button>
  </> : items && <>
    <span className="live-save-count">未结束 {unfinished.length} / 20</span>
    <button className="button button--primary" disabled={disabled || full} onClick={() => choose({ type: 'new' })}>
      <BookPlus size={16} />新建对局
    </button>
  </>}>
    {edit?.type === 'rename' ? <label className="field">存档名称
      <input autoFocus value={edit.name} maxLength={32} disabled={busy}
        onFocus={event => event.target.select()} onChange={event => setEdit({ ...edit, name: event.target.value })} />
    </label> : edit?.type === 'delete' ? <p>将删除「{target?.name}」及全部对局记录，删除后无法恢复。</p>
      : edit ? <p>当前对局会保留，尚未提交的决策或投票需重新录入。</p>
      : <>
        {details && <div className="live-save-details">{details}</div>}
        {items ? <>
          {full && <p role="status">{editor ? '已有 20 局未结束，请先结束或删除一局再新建或复制。' : '已有 20 局未结束，请先打开其他存档。'}</p>}
          <ul className="live-save-list">
            {current && row(current)}
            {unfinished.filter(item => item.id !== current?.id).map(row)}
          </ul>
          {finished.length > 0 && <>
            <h3 className="live-save-finished">已结束（{finished.length}）</h3>
            <ul className="live-save-list">{finished.map(row)}</ul>
          </>}
        </> : !error && <p role="status">正在读取存档…</p>}
      </>}
    {error && <p className="form-error" role="alert">{error}
      {!items && <button className="text-button" onClick={() => setAttempt(value => value + 1)}>{t('重试')}</button>}
    </p>}
  </Modal>;
}

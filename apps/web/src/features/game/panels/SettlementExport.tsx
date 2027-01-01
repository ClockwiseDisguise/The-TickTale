import { useCopy } from '../../../shared/i18n';
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, ImageDown } from 'lucide-react';
import { LoadingDots } from '../../../shared/ui/LoadingDots';
import { Modal } from '../../../shared/ui/Modal';
import type { RoomSnapshot } from '../model';
import type { SendCommand } from './types';

interface Props { snapshot: RoomSnapshot; send: SendCommand }

export function SettlementExport({ snapshot, send }: Props) {
  const { t } = useCopy();
  const [open, setOpen] = useState(false);
  function start() {
    if (snapshot.journalStatus?.hasEarlier || snapshot.journalStatus?.error) {
      if (!send({ type: 'loadHistory', key: 'all' })) return;
    }
    setOpen(true);
  }
  return <>
    <button type="button" className="button button--ghost" onClick={start}>
      <ImageDown size={16} aria-hidden="true" />{t('导出日志长图')}
    </button>
    {open && <ExportDialog snapshot={snapshot} send={send} onClose={() => setOpen(false)} />}
  </>;
}

function ExportDialog({ snapshot, send, onClose }: Props & { onClose(): void }) {
  const { t } = useCopy();
  const [urls, setUrls] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const status = snapshot.journalStatus;
  const syncing = status?.loading || status?.loadingEarlier || status?.hasEarlier;
  const syncError = status?.error || (syncing && snapshot.network.connection !== 'connected');
  const ready = !syncing && !syncError && snapshot.journal.length > 0;
  useEffect(() => {
    if (!ready) return;
    let closed = false;
    let images: string[] = [];
    setFailed(false);
    setUrls([]);
    setPage(0);
    void import('../journal/journalImage').then(({ createJournalImages }) => {
      if (!closed) return createJournalImages(snapshot);
    }).then(blobs => {
      if (closed || !blobs) return;
      images = blobs.map(blob => URL.createObjectURL(blob));
      setUrls(images);
    }).catch(() => { if (!closed) setFailed(true); });
    return () => {
      closed = true;
      images.forEach(url => URL.revokeObjectURL(url));
    };
  }, [ready, snapshot.journal, attempt]);

  const current = ready && urls[page];
  const error = syncError ? '未能同步完整日志，请检查连接后重试。'
    : failed ? '图片生成失败，请重试。' : undefined;
  const multiple = urls.length > 1;
  const file = `The TickTale-对局日志${multiple ? '-' + (page + 1) : ''}.png`;
  return <Modal title={t('对局日志长图')} onClose={onClose} footer={current ? <>
    {multiple ? <>
      <button type="button" className="icon-button" aria-label={t('上一张')} disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={18} /></button>
      <span aria-live="polite">{page + 1} / {urls.length}</span>
      <button type="button" className="icon-button" aria-label={t('下一张')} disabled={page === urls.length - 1} onClick={() => setPage(page + 1)}><ChevronRight size={18} /></button>
    </> : <span className="field__hint">{t('手机可长按图片保存')}</span>}
    <a className="button button--primary" href={current} download={file}><Download size={16} aria-hidden="true" />{multiple ? '下载本张' : '下载 PNG'}</a>
  </> : error && <button type="button" className="button button--secondary" onClick={() => {
    if (syncError) send({ type: 'loadHistory', key: 'all' });
    else setAttempt(attempt + 1);
  }}>{t('重试')}</button>}>
    {error ? <p role="alert">{error}</p>
      : current ? <img key={current} src={current} alt={`本局全部昼夜的复盘日志，第 ${page + 1} 张，共 ${urls.length} 张`}
        style={{ display: 'block', width: '100%' }} onLoad={event => { event.currentTarget.parentElement!.scrollTop = 0; }} />
      : !syncing && !ready ? <p>{t('暂无可导出的对局日志。')}</p>
      : <LoadingDots delayMs={0} label={syncing ? '正在同步全部昼夜的日志…' : '正在生成日志长图…'} />}
  </Modal>;
}

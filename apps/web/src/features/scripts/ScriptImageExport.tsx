import { useCopy } from '../../shared/i18n';
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, ImageDown, ZoomIn, ZoomOut } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Modal } from '../../shared/ui/Modal';
import { scriptFileStem } from './scriptJson';
import type { ScriptImageSource } from './scriptImageLayout';
import './script-image.css';

export function ScriptImageExport({ script, rules, disabled, shortLabel }: {
  script: ScriptImageSource; rules?: ScriptImageSource['rules']; disabled?: boolean; shortLabel?: boolean;
}) {
  const { t } = useCopy();
  const [open, setOpen] = useState(false);
  const { id, name, roles, minPlayers, maxPlayers } = script;
  const source = { id, name, roles, minPlayers, maxPlayers, rules };
  return <>
    <button className="button button--ghost button--small script-image-button" type="button"
      title={shortLabel ? '预览并导出当前剧本图' : undefined}
      aria-haspopup="dialog" disabled={disabled || !roles.length} onClick={() => setOpen(true)}>
      <ImageDown size={16} aria-hidden="true" />{shortLabel ? t('剧本图') : t('生成剧本图')}
    </button>
    {open && <ScriptImageDialog key={JSON.stringify(source)} source={source} onClose={() => setOpen(false)} />}
  </>;
}

function ScriptImageDialog({ source, onClose }: { source: ScriptImageSource; onClose(): void }) {
  const { t } = useCopy();
  const [urls, setUrls] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // 弹窗按公开内容重新挂载，同一剧本的房间刷新不会反复生成图片。
  useEffect(() => {
    let closed = false;
    const images: string[] = [];
    setFailed(false);
    void import('./scriptImage').then(({ createScriptImages }) => {
      if (!closed) return createScriptImages(source);
    }).then(blobs => {
      if (closed || !blobs) return;
      for (const blob of blobs) images.push(URL.createObjectURL(blob));
      setUrls(images);
    }).catch(() => { if (!closed) setFailed(true); });
    return () => {
      closed = true;
      images.forEach(url => URL.revokeObjectURL(url));
    };
  }, [attempt]);

  const current = urls[page];
  const multiple = urls.length > 1;
  const file = `${scriptFileStem(source.name)}${multiple ? '-' + (page + 1) : ''}.png`;
  return <Modal title={t('剧本图')} onClose={onClose} footer={current ? <>
    <button type="button" className="icon-button" aria-label={zoom ? '适应宽度' : '放大预览'}
      title={zoom ? '适应宽度' : '放大预览'} onClick={() => setZoom(!zoom)}>
      {zoom ? <ZoomOut size={18} /> : <ZoomIn size={18} />}
    </button>
    {multiple ? <>
      <button type="button" className="icon-button" aria-label={t('上一张')} disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={18} /></button>
      <span aria-live="polite">{page + 1} / {urls.length}</span>
      <button type="button" className="icon-button" aria-label={t('下一张')} disabled={page === urls.length - 1} onClick={() => setPage(page + 1)}><ChevronRight size={18} /></button>
    </> : <span className="field__hint">{t('手机可长按图片保存')}</span>}
    <a className="button button--primary" href={current} download={file}>
      <Download size={16} aria-hidden="true" />{multiple ? '下载本张' : '下载 PNG'}
    </a>
  </> : failed && <button className="button button--secondary" type="button" onClick={() => setAttempt(attempt + 1)}>{t('重试')}</button>}>
    {failed ? <p role="alert">剧本图生成失败，请重试。</p>
      : current ? <img key={current} className={zoom ? 'script-image is-zoomed' : 'script-image'} src={current}
        alt={`《${source.name}》剧本图，第 ${page + 1} 张，共 ${urls.length} 张`}
        onLoad={event => { const body = event.currentTarget.parentElement!; body.scrollTop = body.scrollLeft = 0; }} />
      : <LoadingDots delayMs={0} label={t('正在生成剧本图…')} />}
  </Modal>;
}

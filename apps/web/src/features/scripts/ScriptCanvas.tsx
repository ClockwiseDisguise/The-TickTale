import { useCopy, useLocale } from '../../shared/i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Maximize, Minus, Plus, Redo2, Undo2, X } from 'lucide-react';
import { publicRoleAssetId } from '@ticktale/content/roles';
import { BASE_SCRIPTS } from '../../shared/roles/catalog';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { notify } from '../../shared/ui/useToast';
import { ScriptPreview } from './ScriptPreview';
import { scriptFileStem } from './scriptJson';
import { sheetWidth, type ScriptImageSource } from './scriptImageLayout';
import type { ScriptImageOptions } from './scriptImageOptions';
import type { RoleArea } from './scriptImage';
import { useRoleDrag } from './useRoleDrag';
import type { WorkshopRoster } from './useWorkshopRoster';

type PaintedSheet = {
  key: string; areas: RoleArea[]; titleHeight: number; height: number; count: number;
};

export function useScriptCanvas(source: ScriptImageSource, options: ScriptImageOptions, enabled: boolean) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [sheet, setSheet] = useState<PaintedSheet>();
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [failure, setFailure] = useState('');
  const [saving, setSaving] = useState(false);
  const supported = enabled && typeof CanvasRenderingContext2D !== 'undefined' && !!document.fonts;
  const traditional = useLocale() === 'zh-TW';
  const key = JSON.stringify([source, options, page, retry, traditional]);
  useEffect(() => {
    if (!supported) {
      setSheet(undefined);
      setPage(0);
      return;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const { prepareScriptImage } = await import('./scriptImage');
        if (!active) return;
        const { draw, count } = await prepareScriptImage(source, options);
        if (!active || !canvas.current) return;
        if (page >= count) { setPage(count - 1); return; }
        setFailure('');
        setSheet({ key, count, ...draw(canvas.current, page) });
      } catch { if (active) setFailure(key); }
    }, 60);
    return () => { active = false; window.clearTimeout(timer); };
  }, [key, supported]);

  const ready = supported && sheet?.key === key;
  async function download() {
    if (!ready || saving || !canvas.current) return;
    setSaving(true);
    try {
      const image = canvas.current;
      const { scriptImageBlob } = await import('./scriptImage');
      const blob = await scriptImageBlob(image);
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      link.href = url;
      link.download = scriptFileStem(source.name) + (sheet.count > 1 ? '-' + (page + 1) : '') + '.png';
      link.click();
    } catch { notify('图片下载失败，请重试。', 'error'); }
    finally { setSaving(false); }
  }
  return { canvas, supported, sheet, ready, page, setPage, saving, download, failed: failure === key, retry: () => setRetry(retry + 1) };
}

export function ScriptCanvas({ view, roster, onTitle, download }: {
  view: ReturnType<typeof useScriptCanvas>; roster: WorkshopRoster; onTitle(): void; download?: ReactNode;
}) {
  const { t } = useCopy();
  const { canvas, sheet, ready, page, setPage } = view;
  const scroll = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(100);
  const [selection, setSelection] = useState<string>();
  const { items, roles, move } = roster;
  const { bind, drag } = useRoleDrag(move);
  const index = items.findIndex(item => item.id === selection);
  const selected = items[index];
  function scale(delta: number) { setZoom(value => Math.max(50, Math.min(300, value + delta))); }
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        scale(event.deltaY > 0 ? -10 : 10);
      }
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [view.supported]);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollLeft = 0;
    setSelection(undefined);
  }, [page]);
  const count = sheet?.count ?? 1;
  return <section className="script-canvas" aria-label="剧本画布">
    <div className="script-canvas__tools">
      <button type="button" className="icon-button" aria-label="撤销" title="撤销选角或排序" disabled={!roster.undo}
        onClick={roster.undo}><Undo2 size={16} /></button>
      <button type="button" className="icon-button" aria-label="重做" title="重做" disabled={!roster.redo}
        onClick={roster.redo}><Redo2 size={16} /></button>
      <div className="script-canvas__pages">
        {count > 1 ? <>
          <button className="icon-button" type="button" aria-label={t('上一张')} disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /></button>
          <span aria-live="polite">{page + 1} / {count}</span>
          <button className="icon-button" type="button" aria-label={t('下一张')} disabled={page + 1 >= count} onClick={() => setPage(page + 1)}><ChevronRight size={16} /></button>
        </> : <span>{roles.length} 个角色</span>}
      </div>
      <button className="icon-button" type="button" aria-label="缩小画布" disabled={zoom <= 50} onClick={() => scale(-10)}><Minus size={15} /></button>
      <button className="icon-button script-canvas__fit" type="button" aria-label="适应宽度" title="适应宽度" onClick={() => setZoom(100)}>
        <Maximize size={14} />{zoom}%
      </button>
      <button className="icon-button" type="button" aria-label="放大画布" disabled={zoom >= 300} onClick={() => scale(10)}><Plus size={15} /></button>
    </div>
    {!roles.length ? <div className="script-canvas__empty">
      <img src="/workshop/quill.webp" alt="" />
      <h3>从角色库选角，或从经典剧本开始</h3>
      <div>{BASE_SCRIPTS.map(script =>
        <button className="button button--ghost button--small" type="button" key={script.id}
          onClick={() => roster.reorder(script.roles.map(publicRoleAssetId))}>
          <img src={script.icon} alt="" />{script.name}
        </button>)}</div>
    </div> : !view.supported ? <ScriptPreview roles={roles} onRemove={roster.toggle} /> :
    <div className="script-canvas__scroll" ref={scroll} data-role-scroll aria-busy={!ready}>
      {view.failed && <div role="alert">未能生成剧本图。<button className="text-button" type="button" onClick={view.retry}>{t('重试')}</button></div>}
      {!sheet && !view.failed && <LoadingDots label="正在排版…" delayMs={100} />}
      <div className="script-paper" style={{ width: zoom + '%' }} hidden={!sheet || view.failed}>
        <canvas ref={canvas} aria-label="剧本图预览" />
        {ready && sheet && <>
          <button className="script-paper__title" type="button" aria-label="修改剧本名称" onClick={onTitle}
            style={{ height: 100 * sheet.titleHeight / sheet.height + '%' }} />
          {sheet.areas.map(area => {
            const role = items[area.roleIndex]!;
            const { id } = role;
            return <button key={id} className="script-paper__role" type="button"
              aria-label={'调整' + role.name} aria-description={role.text} aria-pressed={selection === id} title={role.text}
              style={{ left: area.x / sheetWidth * 100 + '%', top: area.y / sheet.height * 100 + '%',
                width: area.width / sheetWidth * 100 + '%', height: area.height / sheet.height * 100 + '%' }}
              {...bind(id)} onClick={() => setSelection(id)}><span /></button>;
          })}
        </>}
      </div>
    </div>}
    <div className="script-canvas__context">
      {drag && drag.from !== drag.to ? <span>松开移动到{items.find(role => role.id === drag.to)?.name}的位置</span>
        : selected ? <>
          <strong title={selected.text}>{selected.name}</strong>
          <button className="icon-button" type="button" aria-label="前移一位" disabled={index === 0} onClick={() => move(selected.id, items[index - 1]!.id)}><ArrowUp size={16} /></button>
          <button className="icon-button" type="button" aria-label="后移一位" disabled={index === items.length - 1} onClick={() => move(selected.id, items[index + 1]!.id)}><ArrowDown size={16} /></button>
          <button className="text-button" type="button" onClick={() => { roster.toggle(selected.id); setSelection(undefined); }}>{t('移除')}</button>
          <button className="icon-button" type="button" aria-label="取消选中" onClick={() => setSelection(undefined)}><X size={16} /></button>
        </> : roles.length && download ? <><span>点选查看能力，拖动图标排序</span>{download}</>
        : <span>{roles.length ? '拖动图标调序，点选角色可查看能力或移除' : '可以随时撤销选角和排序'}</span>}
    </div>
    {selected?.text && <p className="script-canvas__ability">{selected.text}</p>}
  </section>;
}

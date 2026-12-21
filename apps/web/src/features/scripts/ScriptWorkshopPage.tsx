import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Copy, Download, FileUp, LoaderCircle, PencilLine, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { CustomScriptDto } from '@ticktale/protocol';
import { SCRIPT_PAGE_LIMIT_MAX } from '@ticktale/protocol';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import { EmptyState } from '../../shared/ui/EmptyState';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { useRemarkName } from '../friends/remarkStore';
import { ScriptEditor } from './ScriptEditor';
import { ScriptJsonImport } from './ScriptJsonImport';
import { ScriptJsonExport } from './ScriptJsonExport';
import type { ScriptRoster } from './scriptJson';
import { playerRange, unavailableRoles, workshopPlayerLimit, workshopRegistry } from './roles';
import { scriptsApi } from './transport';
import './scripts.css';

const SCRIPT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const errorText = (error: unknown) => (error instanceof Error ? error.message : '操作未完成，请稍后重试。');
const sharedLabel = (script: CustomScriptDto) => (script.refCount > 1 ? `被 ${script.refCount} 人引用` : '仅你持有');

function nextScriptName(scripts: readonly CustomScriptDto[]) {
  const names = new Set(scripts.map(script => script.name));
  const base = '未命名剧本';
  if (!names.has(base)) return base;
  let number = 2;
  while (names.has(`${base} ${number}`)) number++;
  return `${base} ${number}`;
}

/** 单独成组件，列表长度变化时不能在 map 里直接调 hook。 */
function CreatorName({ script }: { script: CustomScriptDto }) {
  return <>{useRemarkName(script.creatorId, script.creatorDisplayName ?? '已注销账号')}</>;
}

export function ScriptWorkshopPage({ onHome }: { onHome(): void }) {
  const importFieldId = useId();
  const [scripts, setScripts] = useState<CustomScriptDto[]>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ script: CustomScriptDto | null; draft?: ScriptRoster } | null>(null);
  const [removing, setRemoving] = useState<CustomScriptDto>();
  const [importId, setImportId] = useState('');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [importingJson, setImportingJson] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    setLoading(true); setLoadError('');
    try {
      const items = await scriptsApi.list();
      if (alive.current) setScripts(items);
    } catch (failure) { if (alive.current) setLoadError(errorText(failure)); }
    finally { if (alive.current) setLoading(false); }
  }, []);
  useEffect(() => {
    alive.current = true; void load();
    return () => { alive.current = false; };
  }, [load]);

  function applySaved(saved: CustomScriptDto, previousId?: string) {
    setScripts(current => {
      const list = current ?? [];
      // 写时复制会把我的引用从原剧本移到新剧本，原剧本不再属于我的库。
      const kept = previousId && previousId !== saved.id ? list.filter(item => item.id !== previousId) : list;
      return kept.some(item => item.id === saved.id) ? kept.map(item => (item.id === saved.id ? saved : item)) : [saved, ...kept];
    });
    setEditing({ script: saved });
  }
  function applyRemoved(scriptId: string) {
    setScripts(current => (current ?? []).filter(item => item.id !== scriptId));
    setEditing(null);
  }

  async function importById() {
    const target = importId.trim();
    if (!SCRIPT_ID.test(target)) { setImportError('剧本 id 只能包含字母、数字、下划线与连字符。'); return; }
    if (importing) return;
    setImporting(true); setImportError('');
    try {
      const { script, imported } = await scriptsApi.importRef(target);
      if (!alive.current) return;
      setScripts(current => {
        const list = current ?? [];
        return list.some(item => item.id === script.id) ? list.map(item => (item.id === script.id ? script : item)) : [script, ...list];
      });
      setImportId('');
      notify(imported ? `已导入「${script.name}」` : `「${script.name}」已在你的库中`, imported ? 'success' : 'info');
    } catch (failure) { if (alive.current) setImportError(errorText(failure)); }
    finally { if (alive.current) setImporting(false); }
  }
  async function remove(script: CustomScriptDto) {
    if (busy) return;
    setBusy(true);
    try {
      await scriptsApi.removeRef(script.id);
      if (!alive.current) return;
      setRemoving(undefined);
      applyRemoved(script.id);
      notify('已从你的剧本库中移除', 'success');
    } catch (failure) { if (alive.current) notify(errorText(failure), 'error'); }
    finally { if (alive.current) setBusy(false); }
  }
  async function copyId(script: CustomScriptDto) {
    try { await navigator.clipboard.writeText(script.id); notify('已复制剧本 id', 'success'); }
    catch { notify('浏览器不允许复制，请手动选中 id', 'error'); }
  }

  if (editing) return <main className="account-main scripts-page account-section-page">
    <ScriptEditor script={editing.script} defaultName={nextScriptName(scripts ?? [])}
      draft={editing.draft} onBack={() => setEditing(null)} onSaved={applySaved} onRemoved={applyRemoved} />
  </main>;

  return <main className="account-main scripts-page account-section-page">
    <AccountPageHeader title="剧本工坊" description="编排角色阵容，通过剧本 id 分享，或导入、导出集石格式的 JSON 文件。" onHome={onHome}
      actions={<>
        <button type="button" className="button button--secondary refresh-button" aria-busy={loading} disabled={loading || busy} onClick={() => void load()}><RefreshCw size={16} className={loading ? 'spin' : ''} />刷新</button>
        <button type="button" className="button button--secondary" onClick={() => setImportingJson(true)}><FileUp size={16} />导入 JSON</button>
        <button type="button" className="button button--primary" onClick={() => setEditing({ script: null })}><Plus size={16} />新建剧本</button>
      </>} />

    <section className="scripts-hero" aria-label="剧本工坊">
      <img src="/workshop/bookshelf.webp" alt="" aria-hidden="true" />
      <div className="scripts-hero__body">
        <h2>我的剧本库</h2>
        <p className="muted">已收录 {scripts ? scripts.length : '—'} / 上限 {SCRIPT_PAGE_LIMIT_MAX}</p>
        <form className="scripts-import" onSubmit={event => { event.preventDefault(); void importById(); }}>
          <label className="scripts-import__label" htmlFor={importFieldId}>通过 id 导入</label>
          <div className="scripts-import__row">
            <input
              id={importFieldId}
              className="scripts-import__input"
              value={importId}
              aria-invalid={Boolean(importError) || undefined}
              placeholder="粘贴同伴分享的剧本 id（例如 3f1c…-…）"
              onChange={event => { setImportId(event.target.value); setImportError(''); }}
            />
            <button type="submit" className="button button--secondary scripts-import__submit" disabled={importing || !importId.trim()}>
              {importing ? <LoaderCircle size={16} className="spin" /> : <Download size={16} />}导入
            </button>
          </div>
          {importError && <p className="scripts-import__error" role="alert">{importError}</p>}
        </form>
      </div>
    </section>

    {loadError && <div className="scripts-load-error" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => void load()} disabled={loading}>重新加载</button></div>}
    {loading && !scripts && <LoadingDots label="正在读取剧本库…" fill />}
    {scripts && (scripts.length === 0
      ? <div className="scripts-empty">
        <img src="/workshop/floating-books.webp" alt="" aria-hidden="true" />
        <EmptyState title="剧本库还是空的" description="新建剧本，或通过 JSON 文件、同伴分享的 id 导入。" />
        <button type="button" className="button button--primary" onClick={() => setEditing({ script: null })}><Plus size={16} />新建剧本</button>
      </div>
      : <ul className="script-cards">{scripts.map(script => {
        const unavailable = unavailableRoles(script.roles);
        return <li key={script.id} className="script-card">
          <header>
            <h3 title={script.name}>{script.name}</h3>
            <span className="script-card__shared">{sharedLabel(script)}</span>
          </header>
          <p className="script-card__meta">{script.roles.length} 名角色 · {playerRange(script.minPlayers, unavailable.length ? null : workshopPlayerLimit(script))} · 创建者 <CreatorName script={script} /></p>
          {unavailable.length > 0 && <p className="script-card__warning">含当前不可用角色：{unavailable.map(role => role.name).join('、')}</p>}
          <div className="script-card__actions">
            <button type="button" className="button button--primary" onClick={() => setEditing({ script })}><PencilLine size={16} />编辑</button>
            <button type="button" className="button button--ghost" onClick={() => void copyId(script)} aria-label={`复制「${script.name}」的 id`}><Copy size={16} />复制 id</button>
            <ScriptJsonExport script={script} label={`导出「${script.name}」的 JSON`} />
            <button type="button" className="button button--ghost" onClick={() => setRemoving(script)} aria-label={`从库中移除「${script.name}」`}><Trash2 size={16} />移除</button>
          </div>
        </li>;
      })}</ul>)}

    {importingJson && <ScriptJsonImport available={id => workshopRegistry.has(id)}
      onImport={draft => setEditing({ script: null, draft })} onClose={() => setImportingJson(false)} />}
    {removing && <Modal title="从剧本库中移除" onClose={() => setRemoving(undefined)} dismissible={!busy} footer={<>
      <button type="button" className="button button--ghost" disabled={busy} onClick={() => setRemoving(undefined)}>取消</button>
      <button type="button" className="button button--danger" disabled={busy} onClick={() => void remove(removing)}>确认移除</button>
    </>}>
      {removing.refCount > 1
        ? <p>该剧本仍被 {removing.refCount} 人引用，只会从你的库中移除；其他引用者不受影响。</p>
        : <p>你是最后一个引用者，移除后「{removing.name}」将被彻底删除，无法恢复。</p>}
    </Modal>}
  </main>;
}

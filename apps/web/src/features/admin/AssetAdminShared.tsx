import type { ReactNode } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { AdminResource } from './AdminResource';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { Modal } from '../../shared/ui/Modal';
import type { AssetEditor, AssetPendingAction, AssetResource } from './useAssetAdmin';

function resourceStatus(resource: AssetResource) {
  return resource.disabledAt !== null ? '已停用' : '可选用';
}

export function AssetTimestamp({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{new Date(value).toLocaleString('zh-CN')}</time>;
}

export function AssetTimeRange({ createdAt, updatedAt }: { createdAt: number; updatedAt: number }) {
  return <small>创建于 <AssetTimestamp value={createdAt} /> · 更新于 <AssetTimestamp value={updatedAt} /></small>;
}

export function AssetThumb({ className, src, aspectRatio }: { className: string; src: string; aspectRatio?: string }) {
  return <span className={className} aria-hidden="true" style={aspectRatio ? { aspectRatio } : undefined}>
    <img src={src} alt="" loading="lazy" />
  </span>;
}

export function AssetImagePreview({ className, src, alt }: { className: string; src: string; alt: string }) {
  return <div className={className}>
    {src ? <img src={src} alt={alt} /> : <span>选择图片后在此预览</span>}
  </div>;
}

export function AssetNameField({ label, maxLength, value, busy, error, onChange }: {
  label: string; maxLength: number; value: string; busy: boolean; error: string; onChange: (value: string) => void;
}) {
  return <Field label={label} error={error} hint={`最多 ${maxLength} 个字符，用于玩家选择时展示。`}>
    <input autoFocus maxLength={maxLength * 2} value={value} disabled={busy} onChange={event => onChange(event.target.value)} />
  </Field>;
}

export function AssetImageField({ hint, accept, busy, error, onChoose }: {
  hint: string; accept: string; busy: boolean; error: string; onChoose: (file: File | undefined) => void | Promise<void>;
}) {
  return <Field label="素材图片" error={error} hint={hint}>
    <input type="file" accept={accept} aria-label="素材图片" disabled={busy}
      onChange={event => { const file = event.target.files?.[0]; void onChoose(file); event.target.value = ''; }} />
  </Field>;
}

export function AssetAdminToolbar({ title, description, createLabel, loading, busy, onRefresh, onCreate }: {
  title: string; description: string; createLabel: string;
  loading: boolean; busy: boolean; onRefresh: () => void; onCreate: () => void;
}) {
  return <div className="invitation-toolbar">
    <div><h2>{title}</h2><p className="muted">{description}</p></div>
    <div className="admin-row-actions">
      <button type="button" className="button button--ghost refresh-button" disabled={busy || loading} aria-busy={loading} onClick={onRefresh}><RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新列表</button>
      <button type="button" className="button button--primary" disabled={busy} onClick={onCreate}><Plus size={17} />{createLabel}</button>
    </div>
  </div>;
}

export function AssetAdminCollection<T extends AssetResource, K extends string>({
  items, loading, loadError, actionsDisabled, refresh, loadingLabel, ariaLabel,
  emptyTitle, emptyDescription, editKind, editLabel, openEditor, openAction, enable, renderImage, renderDetails,
}: {
  items: T[] | null; loading: boolean; loadError: string; actionsDisabled: boolean; refresh: () => void;
  loadingLabel: string; ariaLabel: string; emptyTitle: string; emptyDescription: string;
  editKind: K; editLabel: string;
  openEditor: (editor: AssetEditor<T, K>) => void;
  openAction: (action: AssetPendingAction<T>) => void;
  enable: (item: T) => Promise<void>;
  renderImage: (item: T) => ReactNode;
  renderDetails: (item: T) => ReactNode;
}) {
  return <>
    {!items && !loadError && <LoadingDots label={loadingLabel} />}
    {loadError && <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={refresh}>重新加载</button></div>}
    {items && (items.length === 0
      ? <EmptyState title={emptyTitle} description={emptyDescription} />
      : <ul className="admin-list admin-resources" aria-label={ariaLabel} aria-busy={loading}>{items.map(item => <AdminResource key={item.id}
        name={item.name} status={resourceStatus(item)} image={renderImage(item)} details={renderDetails(item)}>
          <button type="button" className="button button--ghost" disabled={actionsDisabled} onClick={() => openEditor({ kind: editKind, resource: item })}>{editLabel}</button>
          <button type="button" className="button button--ghost" disabled={actionsDisabled} onClick={() => openEditor({ kind: 'image', resource: item })}>更换图片</button>
          {item.disabledAt === null
            ? <button type="button" className="button button--secondary" disabled={actionsDisabled} onClick={() => openAction({ kind: 'disable', resource: item })}>停用</button>
            : <button type="button" className="button button--secondary" disabled={actionsDisabled} onClick={() => void enable(item)}>启用</button>}
          <button type="button" className="button button--danger" disabled={actionsDisabled} onClick={() => openAction({ kind: 'delete', resource: item })}>删除</button>
      </AdminResource>)}</ul>)}
  </>;
}

export function AssetAdminEditorModal({ title, saveLabel, busy, formId, saveError, onClose, onSubmit, children }: {
  title: string; saveLabel: string; busy: boolean; formId: string; saveError: string;
  onClose: () => void; onSubmit: () => void | Promise<void>; children: ReactNode;
}) {
  return <Modal
    title={title}
    dismissible={!busy}
    onClose={onClose}
    footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={onClose}>取消</button><button type="submit" form={formId} className="button button--primary" disabled={busy}>{busy ? '正在保存…' : saveLabel}</button></>}
  >
    <form id={formId} noValidate onSubmit={event => { event.preventDefault(); void onSubmit(); }}>
      {children}
      {saveError && <p className="form-error" role="alert">{saveError}</p>}
    </form>
  </Modal>;
}

export function AssetConfirmModal({ kind, resourceLabel, busy, onClose, onConfirm, children }: {
  kind: 'delete' | 'disable'; resourceLabel: string; busy: boolean;
  onClose: () => void; onConfirm: () => void; children: ReactNode;
}) {
  return <Modal
    title={kind === 'delete' ? `确认删除${resourceLabel}？` : `确认停用${resourceLabel}？`}
    dismissible={!busy}
    onClose={() => { if (!busy) onClose(); }}
    footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={onClose}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={onConfirm}>{busy ? '正在处理…' : kind === 'delete' ? '确认删除' : '确认停用'}</button></>}
  >
    {children}
  </Modal>;
}

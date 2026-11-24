import { useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle, Plus, RefreshCw } from 'lucide-react';
import { MAX_AVATAR_FRAME_NAME_LENGTH } from '@ticktale/protocol';
import type { AdminAvatarFrameDto } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { HttpFailure } from '../../shared/network';
import { AVATAR_FRAME_MAX_BYTES, readAvatarFrameFile, validateAvatarFrameFile } from './avatarFrameImage';
import { createAvatarFrame, deleteAvatarFrame, listAvatarFrames, replaceAvatarFrameImage, updateAvatarFrame } from './remoteTransport';

type FrameEditor =
  | { kind: 'create' }
  | { kind: 'rename'; frame: AdminAvatarFrameDto }
  | { kind: 'image'; frame: AdminAvatarFrameDto };
type PendingAction = { kind: 'delete' | 'disable'; frame: AdminAvatarFrameDto };

const MAX_MEGABYTES = AVATAR_FRAME_MAX_BYTES / 1024 / 1024;

function frameStatus(frame: AdminAvatarFrameDto) {
  return frame.disabledAt !== null ? '已停用' : '可选用';
}

function validateName(value: string) {
  const name = value.trim().normalize('NFC');
  if (!name) return '请输入头像框名称';
  if ([...name].length > MAX_AVATAR_FRAME_NAME_LENGTH) return `名称不能超过 ${MAX_AVATAR_FRAME_NAME_LENGTH} 个字符`;
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return '名称不能包含控制字符';
  return undefined;
}

function loadErrorMessage(error: unknown) {
  return error instanceof HttpFailure && error.status === 403
    ? '管理权限已失效，请重新登录管理员账号。'
    : '暂时无法读取头像框素材，请重试。';
}

function saveErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '头像框未能保存，请检查网络后重试。';
  if (error.code === 'invalid-avatar-frame') return '名称或图片不符合要求，请检查后重试。';
  if (error.code === 'avatar-frame-not-found') return '该头像框已不存在，请关闭弹窗并刷新列表。';
  if (error.status === 403) return '管理权限已失效，请重新登录管理员账号。';
  return '头像框未能保存，请重试。';
}

function actionErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '操作未完成，请检查网络后重试。';
  if (error.code === 'avatar-frame-not-found') return '该头像框已不存在，请关闭弹窗并刷新列表。';
  if (error.status === 403) return '管理权限已失效，请重新登录管理员账号。';
  return '操作未完成，请重试。';
}

function Timestamp({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{new Date(value).toLocaleString('zh-CN')}</time>;
}

export function AvatarFrames() {
  const formId = useId();
  const [frames, setFrames] = useState<AdminAvatarFrameDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [editor, setEditor] = useState<FrameEditor | null>(null);
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const [nameError, setNameError] = useState('');
  const [imageError, setImageError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const readingImage = useRef(false);
  const imageSequence = useRef(0);
  const writing = useRef(false);
  const loadSequence = useRef(0);
  const permissionEpoch = useRef(0);

  function clearForbiddenData(error: unknown) {
    if (!(error instanceof HttpFailure) || error.status !== 403) return false;
    loadSequence.current++;
    permissionEpoch.current++;
    imageSequence.current++;
    readingImage.current = false;
    setFrames(null);
    setEditor(null);
    setPending(null);
    setNotice('');
    setSaveError('');
    setActionError('');
    setLoadError(loadErrorMessage(error));
    setLoading(false);
    return true;
  }

  useEffect(() => {
    let active = true;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError('');
    setActionError('');
    void listAvatarFrames().then(data => {
      if (!active || sequence !== loadSequence.current) return;
      setFrames(data.frames);
      setLoading(false);
    }, error => {
      if (!active || sequence !== loadSequence.current) return;
      if (clearForbiddenData(error)) return;
      setLoadError(loadErrorMessage(error));
      setLoading(false);
    });
    return () => { active = false; };
  }, [revision]);

  function openEditor(next: FrameEditor) {
    imageSequence.current++;
    readingImage.current = false;
    setEditor(next);
    setName(next.kind === 'create' ? '' : next.frame.name);
    setImage('');
    setNameError('');
    setImageError('');
    setSaveError('');
    setActionError('');
    setNotice('');
  }

  function openAction(next: PendingAction) {
    setPending(next);
    setActionError('');
    setNotice('');
  }

  async function chooseImage(file: File | undefined) {
    if (!file) return;
    const invalid = validateAvatarFrameFile(file);
    if (invalid) { setImageError(invalid); return; }
    const sequence = ++imageSequence.current;
    readingImage.current = true;
    setImageError('');
    try {
      const dataUrl = await readAvatarFrameFile(file);
      if (sequence === imageSequence.current) setImage(dataUrl);
    } catch (error) {
      if (sequence === imageSequence.current) {
        setImageError(error instanceof Error ? error.message : '无法读取这张图片，请重新选择');
      }
    } finally {
      if (sequence === imageSequence.current) readingImage.current = false;
    }
  }

  async function save() {
    if (!editor || writing.current) return;
    if (readingImage.current) { setImageError('正在读取图片，请稍候'); return; }
    const nextNameError = editor.kind === 'image' ? undefined : validateName(name);
    const nextImageError = editor.kind === 'rename' ? undefined : image ? undefined : '请选择素材图片';
    setNameError(nextNameError ?? '');
    setImageError(nextImageError ?? '');
    setSaveError('');
    setActionError('');
    if (nextNameError || nextImageError) return;

    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { frame } = editor.kind === 'create'
        ? await createAvatarFrame({ name: name.trim(), image })
        : editor.kind === 'rename'
          ? await updateAvatarFrame(editor.frame.id, { name: name.trim() })
          : await replaceAvatarFrameImage(editor.frame.id, image);
      if (epoch !== permissionEpoch.current) return;
      setEditor(null);
      setNotice(editor.kind === 'create'
        ? `头像框「${frame.name}」已创建。`
        : editor.kind === 'rename'
          ? `头像框已重命名为「${frame.name}」。`
          : `头像框「${frame.name}」的图片已更新。`);
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) setSaveError(saveErrorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function runAction() {
    if (!pending || writing.current) return;
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      if (pending.kind === 'delete') {
        await deleteAvatarFrame(pending.frame.id);
        if (epoch !== permissionEpoch.current) return;
        setNotice(`头像框「${pending.frame.name}」已删除，引用它的账号已切换为无框。`);
      } else {
        const { frame } = await updateAvatarFrame(pending.frame.id, { disabled: true });
        if (epoch !== permissionEpoch.current) return;
        setNotice(`头像框「${frame.name}」已停用，玩家不会再看到这个选择。`);
      }
      setPending(null);
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) setActionError(actionErrorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function enableFrame(frame: AdminAvatarFrameDto) {
    if (writing.current) return;
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const { frame: updated } = await updateAvatarFrame(frame.id, { disabled: false });
      if (epoch !== permissionEpoch.current) return;
      setNotice(`头像框「${updated.name}」已启用，玩家可以重新选择。`);
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) setActionError(actionErrorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const actionsDisabled = busy || loading || !!loadError;
  const modalTitle = !editor ? '' : editor.kind === 'create' ? '新增头像框'
    : editor.kind === 'rename' ? `重命名「${editor.frame.name}」`
    : `更换「${editor.frame.name}」的图片`;
  const saveLabel = !editor ? '' : editor.kind === 'create' ? '创建头像框'
    : editor.kind === 'rename' ? '保存名称' : '更新图片';

  return <>
    <div className="invitation-toolbar">
      <div><h2>头像框素材</h2><p className="muted">上传并维护玩家可选择的头像框；停用只影响新选择，删除会清除账号引用。</p></div>
      <div className="admin-row-actions">
        <button type="button" className="button button--ghost" disabled={busy || loading} aria-busy={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新列表</button>
        <button type="button" className="button button--primary" disabled={busy} onClick={() => openEditor({ kind: 'create' })}><Plus size={17} />新增头像框</button>
      </div>
    </div>
    {notice && <p className="admin-notice text-success" role="status">{notice}</p>}
    {actionError && !pending && <p className="form-error" role="alert">{actionError}</p>}
    {!frames && !loadError && <p className="records-message" role="status"><LoaderCircle className="spin" size={18} />正在读取头像框素材…</p>}
    {loadError && <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {frames && (frames.length === 0
      ? <EmptyState title="还没有头像框" description="上传一张图片素材，作为玩家可选择的头像框。" />
      : <ul className="admin-list" aria-label="头像框素材列表" aria-busy={loading}>{frames.map(frame => <li key={frame.id}>
        <span className="avatar-frame-thumb" aria-hidden="true"><img src={frame.url} alt="" loading="lazy" /></span>
        <div className="admin-row-main">
          <strong>{frame.name}<span className="admin-status">{frameStatus(frame)}</span></strong>
          <span>素材 {frame.id}</span>
          <small>创建于 <Timestamp value={frame.createdAt} /> · 更新于 <Timestamp value={frame.updatedAt} /></small>
        </div>
        <div className="admin-row-actions">
          <button type="button" className="button button--ghost" disabled={actionsDisabled} onClick={() => openEditor({ kind: 'rename', frame })}>重命名</button>
          <button type="button" className="button button--ghost" disabled={actionsDisabled} onClick={() => openEditor({ kind: 'image', frame })}>更换图片</button>
          {frame.disabledAt === null
            ? <button type="button" className="button button--secondary" disabled={actionsDisabled} onClick={() => openAction({ kind: 'disable', frame })}>停用</button>
            : <button type="button" className="button button--secondary" disabled={actionsDisabled} onClick={() => void enableFrame(frame)}>启用</button>}
          <button type="button" className="button button--danger" disabled={actionsDisabled} onClick={() => openAction({ kind: 'delete', frame })}>删除</button>
        </div>
      </li>)}</ul>)}
    {editor && <Modal
      title={modalTitle}
      dismissible={!busy}
      onClose={() => setEditor(null)}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setEditor(null)}>取消</button><button type="submit" form={formId} className="button button--primary" disabled={busy}>{busy ? '正在保存…' : saveLabel}</button></>}
    >
      <form id={formId} noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
        {editor.kind === 'create' && <p>上传的图片会叠加在玩家头像上；建议使用带透明背景的正方形素材。</p>}
        {editor.kind === 'rename' && <p>只修改目录中的显示名称，不影响已经选用它的账号。</p>}
        {editor.kind === 'image' && <p>替换后素材地址会更新，已选用它的账号下次加载时显示新图片。</p>}
        {editor.kind !== 'image' && <Field label="头像框名称" error={nameError} hint={`最多 ${MAX_AVATAR_FRAME_NAME_LENGTH} 个字符，用于玩家选择时展示。`}>
          <input autoFocus maxLength={MAX_AVATAR_FRAME_NAME_LENGTH * 2} value={name} disabled={busy} onChange={event => { setName(event.target.value); setNameError(''); setSaveError(''); }} />
        </Field>}
        {editor.kind !== 'rename' && <>
          <div className="avatar-frame-preview">
            {image ? <img src={image} alt="头像框预览" /> : <span>选择图片后在此预览</span>}
          </div>
          <Field label="素材图片" error={imageError} hint={`PNG / WebP 支持透明背景；最大 ${MAX_MEGABYTES}MB，按原图保存。`}>
            <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" aria-label="素材图片" disabled={busy} onChange={event => { const file = event.target.files?.[0]; void chooseImage(file); event.target.value = ''; }} />
          </Field>
        </>}
        {saveError && <p className="form-error" role="alert">{saveError}</p>}
      </form>
    </Modal>}
    {pending && <Modal
      title={pending.kind === 'delete' ? '确认删除头像框？' : '确认停用头像框？'}
      dismissible={!busy}
      onClose={() => { if (!busy) setPending(null); }}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setPending(null)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void runAction()}>{busy ? '正在处理…' : pending.kind === 'delete' ? '确认删除' : '确认停用'}</button></>}
    >
      <p>{pending.kind === 'delete'
        ? `删除「${pending.frame.name}」后，仍选用它的账号会自动变为无框，图片也不能恢复。`
        : `停用「${pending.frame.name}」后，玩家不会再看到这个选择；已经选用它的账号暂时保留显示，重新启用即可恢复。`}</p>
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
    </Modal>}
  </>;
}
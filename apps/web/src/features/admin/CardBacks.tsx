import { useEffect, useId, useRef, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { MAX_CARD_BACK_NAME_LENGTH } from '@ticktale/protocol';
import type { AdminCardBackDto } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { HttpFailure } from '../../shared/network';
import { CARD_BACK_MAX_BYTES, measureCardBackImage, readCardBackFile, validateCardBackFile } from './cardBackImage';
import { createCardBack, deleteCardBack, listCardBacks, replaceCardBackImage, updateCardBack } from './remoteTransport';

type CardBackEditor =
  | { kind: 'create' }
  | { kind: 'rename'; cardBack: AdminCardBackDto }
  | { kind: 'image'; cardBack: AdminCardBackDto };
type PendingAction = { kind: 'delete' | 'disable'; cardBack: AdminCardBackDto };

const MAX_MEGABYTES = CARD_BACK_MAX_BYTES / 1024 / 1024;

function cardBackStatus(cardBack: AdminCardBackDto) {
  return cardBack.disabledAt !== null ? '已停用' : '可选用';
}

function ratioLabel(width: number, height: number) {
  return `${(height / width).toFixed(2)} : 1`;
}

function validateName(value: string) {
  const name = value.trim().normalize('NFC');
  if (!name) return '请输入卡背名称';
  if ([...name].length > MAX_CARD_BACK_NAME_LENGTH) return `名称不能超过 ${MAX_CARD_BACK_NAME_LENGTH} 个字符`;
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return '名称不能包含控制字符';
  return undefined;
}

function loadErrorMessage(error: unknown) {
  return error instanceof HttpFailure && error.status === 403
    ? '管理权限已失效，请重新登录管理员账号。'
    : '暂时无法读取卡背素材，请重试。';
}

function saveErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '卡背未能保存，请检查网络后重试。';
  if (error.code === 'invalid-card-back') return '名称或图片不符合要求：卡背只支持静态 PNG / WebP，且必须能解析出尺寸。';
  if (error.code === 'card-back-not-found') return '该卡背已不存在，请关闭弹窗并刷新列表。';
  if (error.status === 403) return '管理权限已失效，请重新登录管理员账号。';
  return '卡背未能保存，请重试。';
}

function actionErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '操作未完成，请检查网络后重试。';
  if (error.code === 'card-back-not-found') return '该卡背已不存在，请关闭弹窗并刷新列表。';
  if (error.status === 403) return '管理权限已失效，请重新登录管理员账号。';
  return '操作未完成，请重试。';
}

function Timestamp({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{new Date(value).toLocaleString('zh-CN')}</time>;
}

export function CardBacks() {
  const formId = useId();
  const [cardBacks, setCardBacks] = useState<AdminCardBackDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [editor, setEditor] = useState<CardBackEditor | null>(null);
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const [imageDims, setImageDims] = useState<{ width: number; height: number } | null>(null);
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
    setCardBacks(null);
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
    void listCardBacks().then(data => {
      if (!active || sequence !== loadSequence.current) return;
      setCardBacks(data.cardBacks);
      setLoading(false);
    }, error => {
      if (!active || sequence !== loadSequence.current) return;
      if (clearForbiddenData(error)) return;
      setLoadError(loadErrorMessage(error));
      setLoading(false);
    });
    return () => { active = false; };
  }, [revision]);

  function openEditor(next: CardBackEditor) {
    imageSequence.current++;
    readingImage.current = false;
    setEditor(next);
    setName(next.kind === 'create' ? '' : next.cardBack.name);
    setImage('');
    setImageDims(null);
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

  function discardImage() {
    setImage('');
    setImageDims(null);
  }

  async function chooseImage(file: File | undefined) {
    if (!file) return;
    const sequence = ++imageSequence.current;
    readingImage.current = false;
    const invalid = validateCardBackFile(file);
    if (invalid) { discardImage(); setImageError(invalid); return; }
    readingImage.current = true;
    setImageError('');
    try {
      const dataUrl = await readCardBackFile(file);
      if (sequence !== imageSequence.current) return;
      const dims = measureCardBackImage(dataUrl);
      if (!dims) { discardImage(); setImageError('无法读取卡背尺寸，请确认是静态 PNG 或 WebP'); return; }
      setImage(dataUrl);
      setImageDims(dims);
    } catch (error) {
      if (sequence === imageSequence.current) {
        discardImage();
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
    const nextImageError = editor.kind === 'rename' ? undefined : image ? undefined : '请选择卡背图片';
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
      const normalizedName = name.trim().normalize('NFC');
      const { cardBack } = editor.kind === 'create'
        ? await createCardBack({ name: normalizedName, image })
        : editor.kind === 'rename'
          ? await updateCardBack(editor.cardBack.id, { name: normalizedName })
          : await replaceCardBackImage(editor.cardBack.id, { image });
      if (epoch !== permissionEpoch.current) return;
      setEditor(null);
      setNotice(editor.kind === 'create'
        ? `卡背「${cardBack.name}」已创建，尺寸 ${cardBack.width} × ${cardBack.height}px。`
        : editor.kind === 'rename'
          ? `卡背已重命名为「${cardBack.name}」。`
          : `卡背「${cardBack.name}」的图片已更新，新尺寸 ${cardBack.width} × ${cardBack.height}px。`);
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
        await deleteCardBack(pending.cardBack.id);
        if (epoch !== permissionEpoch.current) return;
        setNotice(`卡背「${pending.cardBack.name}」已删除，引用它的账号已回落到内置卡背。`);
      } else {
        const { cardBack } = await updateCardBack(pending.cardBack.id, { disabled: true });
        if (epoch !== permissionEpoch.current) return;
        setNotice(`卡背「${cardBack.name}」已停用，玩家无法再新选它；已选用它的账号仍保留。`);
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

  async function enableCardBack(cardBack: AdminCardBackDto) {
    if (writing.current) return;
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const { cardBack: updated } = await updateCardBack(cardBack.id, { disabled: false });
      if (epoch !== permissionEpoch.current) return;
      setNotice(`卡背「${updated.name}」已启用。`);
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
  const existingImage = editor?.kind === 'image' ? editor.cardBack : null;
  const previewSource = image || existingImage?.url || '';
  const previewDims = imageDims ?? (existingImage ? { width: existingImage.width, height: existingImage.height } : null);
  const modalTitle = !editor ? '' : editor.kind === 'create' ? '新增卡背'
    : editor.kind === 'rename' ? `重命名「${editor.cardBack.name}」`
    : `更换「${editor.cardBack.name}」的图片`;
  const saveLabel = !editor ? '' : editor.kind === 'create' ? '创建卡背'
    : editor.kind === 'rename' ? '保存名称' : '更新图片';

  return <>
    <div className="invitation-toolbar">
      <div><h2>卡背素材</h2><p className="muted">上传并维护发牌时使用的卡背；停用只影响新选择，删除会清除账号引用并回落到内置卡背。</p></div>
      <div className="admin-row-actions">
        <button type="button" className="button button--ghost refresh-button" disabled={busy || loading} aria-busy={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新列表</button>
        <button type="button" className="button button--primary" disabled={busy} onClick={() => openEditor({ kind: 'create' })}><Plus size={17} />新增卡背</button>
      </div>
    </div>
    {notice && <p className="admin-notice text-success" role="status">{notice}</p>}
    {actionError && !pending && <p className="form-error" role="alert">{actionError}</p>}
    {!cardBacks && !loadError && <LoadingDots label="正在读取卡背素材…" />}
    {loadError && <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {cardBacks && (cardBacks.length === 0
      ? <EmptyState title="还没有卡背" description="上传一张竖版 PNG 或 WebP 素材，作为对局发牌时盖住角色牌的卡背。" />
      : <ul className="admin-list" aria-label="卡背素材列表" aria-busy={loading}>{cardBacks.map(cardBack => <li key={cardBack.id}>
        <span className="card-back-thumb" aria-hidden="true" style={{ aspectRatio: `${cardBack.width} / ${cardBack.height}` }}><img src={cardBack.url} alt="" loading="lazy" /></span>
        <div className="admin-row-main">
          <strong>{cardBack.name}<span className="admin-status">{cardBackStatus(cardBack)}</span></strong>
          <span>源图 {cardBack.width} × {cardBack.height}px · 高宽比 {ratioLabel(cardBack.width, cardBack.height)}</span>
          <small>素材 {cardBack.id}</small>
          <small>创建于 <Timestamp value={cardBack.createdAt} /> · 更新于 <Timestamp value={cardBack.updatedAt} /></small>
        </div>
        <div className="admin-row-actions">
          <button type="button" className="button button--ghost" disabled={actionsDisabled} onClick={() => openEditor({ kind: 'rename', cardBack })}>重命名</button>
          <button type="button" className="button button--ghost" disabled={actionsDisabled} onClick={() => openEditor({ kind: 'image', cardBack })}>更换图片</button>
          {cardBack.disabledAt === null
            ? <button type="button" className="button button--secondary" disabled={actionsDisabled} onClick={() => openAction({ kind: 'disable', cardBack })}>停用</button>
            : <button type="button" className="button button--secondary" disabled={actionsDisabled} onClick={() => void enableCardBack(cardBack)}>启用</button>}
          <button type="button" className="button button--danger" disabled={actionsDisabled} onClick={() => openAction({ kind: 'delete', cardBack })}>删除</button>
        </div>
      </li>)}</ul>)}
    {editor && <Modal
      title={modalTitle}
      dismissible={!busy}
      onClose={() => setEditor(null)}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setEditor(null)}>取消</button><button type="submit" form={formId} className="button button--primary" disabled={busy}>{busy ? '正在保存…' : saveLabel}</button></>}
    >
      <form id={formId} noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
        {editor.kind === 'create' && <p>卡背会盖在发牌动画中的角色牌上；建议使用竖版静态 PNG / WebP，比例与内置卡背一致（404 / 698）。</p>}
        {editor.kind === 'rename' && <p>只修改目录中的显示名称，不影响已经选用它的账号。</p>}
        {editor.kind === 'image' && <p>替换后素材地址会更新，已选用它的账号下次加载时显示新图片。</p>}
        {editor.kind !== 'image' && <Field label="卡背名称" error={nameError} hint={`最多 ${MAX_CARD_BACK_NAME_LENGTH} 个字符，用于玩家选择时展示。`}>
          <input autoFocus maxLength={MAX_CARD_BACK_NAME_LENGTH * 2} value={name} disabled={busy} onChange={event => { setName(event.target.value); setNameError(''); setSaveError(''); }} />
        </Field>}
        {editor.kind !== 'rename' && <>
          <div className="card-back-preview">
            {previewSource ? <img src={previewSource} alt="卡背预览" /> : <span>选择图片后在此预览</span>}
          </div>
          {previewDims && <p className="card-back-dims">源图尺寸 {previewDims.width} × {previewDims.height}px{imageDims ? '（上传预览，保存后以服务端解析为准）' : '（当前素材）'}</p>}
          <Field label="素材图片" error={imageError} hint={`仅支持静态 PNG / WebP；最大 ${MAX_MEGABYTES}MB，按原图保存，尺寸由服务端解析。`}>
            <input type="file" accept="image/png,image/webp" aria-label="素材图片" disabled={busy} onChange={event => { const file = event.target.files?.[0]; void chooseImage(file); event.target.value = ''; }} />
          </Field>
        </>}
        {saveError && <p className="form-error" role="alert">{saveError}</p>}
      </form>
    </Modal>}
    {pending && <Modal
      title={pending.kind === 'delete' ? '确认删除卡背？' : '确认停用卡背？'}
      dismissible={!busy}
      onClose={() => { if (!busy) setPending(null); }}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setPending(null)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void runAction()}>{busy ? '正在处理…' : pending.kind === 'delete' ? '确认删除' : '确认停用'}</button></>}
    >
      <p>{pending.kind === 'delete'
        ? `删除「${pending.cardBack.name}」后，仍选用它的账号会自动回落到内置卡背，图片也不能恢复。`
        : `停用「${pending.cardBack.name}」后，玩家无法再新选它；已经选用它的账号暂时保留显示，重新启用即可恢复。`}</p>
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
    </Modal>}
  </>;
}

import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { LoaderCircle, Plus, RefreshCw } from 'lucide-react';
import { BUBBLE_THEME_INT4_MAX, MAX_BUBBLE_THEME_NAME_LENGTH } from '@ticktale/protocol';
import type { AdminBubbleThemeDto } from '@ticktale/protocol';
import { EmptyState } from '../../shared/ui/EmptyState';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { HttpFailure } from '../../shared/network';
import { BUBBLE_THEME_MAX_BYTES, measureBubbleThemeImage, readBubbleThemeFile, validateBubbleThemeFile } from './bubbleThemeImage';
import { createBubbleTheme, deleteBubbleTheme, listBubbleThemes, replaceBubbleThemeImage, updateBubbleTheme } from './remoteTransport';

type Editor =
  | { kind: 'create' }
  | { kind: 'layout'; theme: AdminBubbleThemeDto }
  | { kind: 'image'; theme: AdminBubbleThemeDto };
type PendingAction = { kind: 'delete' | 'disable'; theme: AdminBubbleThemeDto };

interface Dims { width: number; height: number }
interface SliceValues { top: number; right: number; bottom: number; left: number }
interface FormState {
  name: string;
  image: string;
  imageDims: Dims | null;
  slice: { top: string; right: string; bottom: string; left: string };
  scale: string;
  textColor: string;
}

const MAX_MEGABYTES = BUBBLE_THEME_MAX_BYTES / 1024 / 1024;
/**
 * 预览排版：布局边框与内边距按固定像素，不随主题缩放变化（正文始终是 16px）；
 * 只有图案宽（border-image-width）按切片的 0.5 倍 × 缩放。
 * 左侧留白更宽，给左侧尾巴图案让出正文位置。
 */
const PREVIEW_LAYOUT_BORDER_PX = 8;
const PREVIEW_VISUAL_WIDTH_RATIO = 0.5;
const PREVIEW_PADDING_LEFT_PX = 16;
const PREVIEW_PADDING_RIGHT_PX = 12;
const PREVIEW_PADDING_Y_PX = 6;
/** 与聊天正文一致，避免预览行盒偏矮、把下边距显得过宽。 */
const PREVIEW_FONT_SIZE = 16;
const PREVIEW_LINE_HEIGHT_RATIO = 1.62;
const PREVIEW_LINE_HEIGHT = PREVIEW_FONT_SIZE * PREVIEW_LINE_HEIGHT_RATIO;
/** 至少留一个字符的正文宽；demo 的 66px 余量是它自己素材手工调出来的，不通用。 */
const PREVIEW_MIN_TEXT_WIDTH = PREVIEW_FONT_SIZE;
const PREVIEW_SAMPLES = [
  { id: 'short', label: '极短消息', text: '.' },
  { id: 'medium', label: '常见长度', text: '今晚的月亮真好看，我们去广场走走吧。' },
  { id: 'long', label: '长段落', text: '我在钟楼下面等了你很久。风从河面吹过来，把告示牌上的纸角掀起又放下。有人说是洗衣妇昨夜看见了什么，也有人说那只是路灯的影子。无论真相如何，天亮之前我们都得把话说清楚。' },
];
const SLICE_LABELS = { top: '上', right: '右', bottom: '下', left: '左' } as const;

function themeStatus(theme: AdminBubbleThemeDto) {
  return theme.disabledAt !== null ? '已停用' : '可选用';
}

function formatScale(scaleBp: number) {
  return String(scaleBp / 1000);
}

function emptyForm(theme: AdminBubbleThemeDto | null): FormState {
  if (!theme) {
    return {
      name: '', image: '', imageDims: null,
      slice: { top: '', right: '', bottom: '', left: '' },
      scale: '1', textColor: '#000000',
    };
  }
  return {
    name: theme.name,
    image: '',
    imageDims: null,
    slice: {
      top: String(theme.slice.top),
      right: String(theme.slice.right),
      bottom: String(theme.slice.bottom),
      left: String(theme.slice.left),
    },
    scale: formatScale(theme.scaleBp),
    textColor: theme.textColor,
  };
}

function validateName(value: string) {
  const name = value.trim().normalize('NFC');
  if (!name) return '请输入主题名称';
  if ([...name].length > MAX_BUBBLE_THEME_NAME_LENGTH) return `名称不能超过 ${MAX_BUBBLE_THEME_NAME_LENGTH} 个字符`;
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return '名称不能包含控制字符';
  return undefined;
}

function parseSliceNumber(value: string): number | undefined {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const number = Number(trimmed);
  return Number.isSafeInteger(number) && number <= BUBBLE_THEME_INT4_MAX ? number : undefined;
}

function parseSlice(form: FormState['slice']): SliceValues | undefined {
  const top = parseSliceNumber(form.top);
  const right = parseSliceNumber(form.right);
  const bottom = parseSliceNumber(form.bottom);
  const left = parseSliceNumber(form.left);
  return top === undefined || right === undefined || bottom === undefined || left === undefined
    ? undefined : { top, right, bottom, left };
}

function sliceGeometryError(slice: SliceValues, dims: Dims) {
  if (slice.left + slice.right >= dims.width) return `左 + 右切片必须小于源图宽度（${dims.width}px）`;
  if (slice.top + slice.bottom >= dims.height) return `上 + 下切片必须小于源图高度（${dims.height}px）`;
  return undefined;
}

/** 千分比整数入库；界面用小数展示（0.62 = 62%）。 */
function parseScaleBp(value: string): number | undefined {
  const number = Number(value);
  if (!value.trim() || !Number.isFinite(number) || number <= 0) return undefined;
  const scaleBp = Math.round(number * 1000);
  return scaleBp >= 1 && scaleBp <= BUBBLE_THEME_INT4_MAX ? scaleBp : undefined;
}

function normalizeColor(value: string): string | undefined {
  const color = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(color) ? color : undefined;
}

function geometryOf(dims: Dims, slice: SliceValues, scaleBp: number) {
  const scale = scaleBp / 1000;
  const visual = {
    top: slice.top * PREVIEW_VISUAL_WIDTH_RATIO * scale,
    right: slice.right * PREVIEW_VISUAL_WIDTH_RATIO * scale,
    bottom: slice.bottom * PREVIEW_VISUAL_WIDTH_RATIO * scale,
    left: slice.left * PREVIEW_VISUAL_WIDTH_RATIO * scale,
  };
  const layoutBorder = PREVIEW_LAYOUT_BORDER_PX;
  const paddingLeft = PREVIEW_PADDING_LEFT_PX;
  const paddingRight = PREVIEW_PADDING_RIGHT_PX;
  const paddingY = PREVIEW_PADDING_Y_PX;
  return {
    visual,
    layoutBorder,
    paddingLeft,
    paddingRight,
    paddingY,
    stretchWidth: (dims.width - slice.left - slice.right) * scale,
    /** 九宫格自身不能被压扁的下限；正文放不下时由内容自然撑开。 */
    minWidth: Math.ceil(Math.max(visual.left + visual.right, layoutBorder * 2 + paddingLeft + paddingRight + PREVIEW_MIN_TEXT_WIDTH)),
    minHeight: Math.ceil(Math.max(visual.top + visual.bottom, (layoutBorder + paddingY) * 2 + PREVIEW_LINE_HEIGHT)),
  };
}

function roundOne(value: number) {
  return Math.round(value * 10) / 10;
}

function loadErrorMessage(error: unknown) {
  return error instanceof HttpFailure && error.status === 403
    ? '管理权限已失效，请重新登录管理员账号。'
    : '暂时无法读取气泡主题素材，请重试。';
}

function saveErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '气泡主题未能保存，请检查网络后重试。';
  if (error.code === 'invalid-bubble-theme') return '名称、图片或切片不符合要求，请检查后重试。';
  if (error.code === 'bubble-theme-not-found') return '该气泡主题已不存在，请关闭弹窗并刷新列表。';
  if (error.status === 403) return '管理权限已失效，请重新登录管理员账号。';
  return '气泡主题未能保存，请重试。';
}

function actionErrorMessage(error: unknown) {
  if (!(error instanceof HttpFailure)) return '操作未完成，请检查网络后重试。';
  if (error.code === 'bubble-theme-not-found') return '该气泡主题已不存在，请关闭弹窗并刷新列表。';
  if (error.status === 403) return '管理权限已失效，请重新登录管理员账号。';
  return '操作未完成，请重试。';
}

function Timestamp({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{new Date(value).toLocaleString('zh-CN')}</time>;
}

function SliceMap({ source, dims, slice }: { source: string; dims: Dims; slice: SliceValues | undefined }) {
  return <div className="bubble-theme-slice-map">
    <img src={source} alt="气泡素材与切片位置" />
    {slice && <>
      <i className="bubble-theme-slice-line bubble-theme-slice-line--v" style={{ left: `${slice.left / dims.width * 100}%` }} title={`左切片 ${slice.left}px`} />
      <i className="bubble-theme-slice-line bubble-theme-slice-line--v" style={{ left: `${(dims.width - slice.right) / dims.width * 100}%` }} title={`右切片 ${slice.right}px`} />
      <i className="bubble-theme-slice-line bubble-theme-slice-line--h" style={{ top: `${slice.top / dims.height * 100}%` }} title={`上切片 ${slice.top}px`} />
      <i className="bubble-theme-slice-line bubble-theme-slice-line--h" style={{ top: `${(dims.height - slice.bottom) / dims.height * 100}%` }} title={`下切片 ${slice.bottom}px`} />
    </>}
  </div>;
}

function BubbleSample({ label, text, source, slice, scaleBp, textColor, dims }: {
  label: string; text: string; source: string; slice: SliceValues; scaleBp: number; textColor: string; dims: Dims;
}) {
  const geometry = geometryOf(dims, slice, scaleBp);
  const visualWidths = `${geometry.visual.top}px ${geometry.visual.right}px ${geometry.visual.bottom}px ${geometry.visual.left}px`;
  const style: CSSProperties = {
    borderStyle: 'solid',
    borderWidth: `${geometry.layoutBorder}px`,
    borderImageSource: `url("${source}")`,
    borderImageSlice: `${slice.top} ${slice.right} ${slice.bottom} ${slice.left} fill`,
    borderImageWidth: visualWidths,
    borderImageRepeat: 'stretch',
    borderColor: 'transparent',
    color: textColor,
    minWidth: `${geometry.minWidth}px`,
    minHeight: `${geometry.minHeight}px`,
    padding: `${geometry.paddingY}px ${geometry.paddingRight}px ${geometry.paddingY}px ${geometry.paddingLeft}px`,
  };
  return <div className="bubble-theme-preview__sample">
    <small>{label}</small>
    <span className="bubble-theme-bubble" style={style}>{text}</span>
  </div>;
}

export function BubbleThemes() {
  const formId = useId();
  const [themes, setThemes] = useState<AdminBubbleThemeDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm(null));
  const [nameError, setNameError] = useState('');
  const [imageError, setImageError] = useState('');
  const [sliceError, setSliceError] = useState('');
  const [scaleError, setScaleError] = useState('');
  const [colorError, setColorError] = useState('');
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
    setThemes(null);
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
    void listBubbleThemes().then(data => {
      if (!active || sequence !== loadSequence.current) return;
      setThemes(data.themes);
      setLoading(false);
    }, error => {
      if (!active || sequence !== loadSequence.current) return;
      if (clearForbiddenData(error)) return;
      setLoadError(loadErrorMessage(error));
      setLoading(false);
    });
    return () => { active = false; };
  }, [revision]);

  function openEditor(next: Editor) {
    imageSequence.current++;
    readingImage.current = false;
    setEditor(next);
    setForm(emptyForm(next.kind === 'create' ? null : next.theme));
    setNameError('');
    setImageError('');
    setSliceError('');
    setScaleError('');
    setColorError('');
    setSaveError('');
    setActionError('');
    setNotice('');
  }

  function openAction(next: PendingAction) {
    setPending(next);
    setActionError('');
    setNotice('');
  }

  function patchForm(patch: Partial<FormState>) {
    setForm(current => ({ ...current, ...patch }));
  }

  async function chooseImage(file: File | undefined) {
    if (!file) return;
    const invalid = validateBubbleThemeFile(file);
    if (invalid) { setImageError(invalid); return; }
    const sequence = ++imageSequence.current;
    readingImage.current = true;
    setImageError('');
    try {
      const dataUrl = await readBubbleThemeFile(file);
      if (sequence !== imageSequence.current) return;
      const dims = measureBubbleThemeImage(dataUrl);
      if (!dims) {
        setImageError('无法读取素材尺寸，请确认是静态 PNG 或 WebP');
        return;
      }
      patchForm({ image: dataUrl, imageDims: dims });
      setSliceError('');
    } catch (error) {
      if (sequence === imageSequence.current) {
        setImageError(error instanceof Error ? error.message : '无法读取这张图片，请重新选择');
      }
    } finally {
      if (sequence === imageSequence.current) readingImage.current = false;
    }
  }

  function currentDims(): Dims | null {
    if (!editor) return null;
    if (editor.kind === 'layout') return editor.theme;
    if (form.imageDims) return form.imageDims;
    return editor.kind === 'image' ? editor.theme : null;
  }

  function currentSource() {
    if (!editor) return '';
    if (form.image) return form.image;
    return editor.kind === 'layout' || editor.kind === 'image' ? editor.theme.url : '';
  }

  async function save() {
    if (!editor || writing.current) return;
    if (readingImage.current) { setImageError('正在读取图片，请稍候'); return; }
    const dims = currentDims();
    const nextNameError = editor.kind === 'image' ? undefined : validateName(form.name);
    const nextImageError = editor.kind === 'layout' ? undefined : form.image ? undefined : '请选择素材图片';
    const slice = parseSlice(form.slice);
    const nextSliceError = !slice ? '四条切片都必须是非负整数'
      : dims ? sliceGeometryError(slice, dims) : undefined;
    const scaleBp = parseScaleBp(form.scale);
    const nextScaleError = scaleBp === undefined ? '缩放必须大于 0，且不超过可存储范围' : undefined;
    const textColor = normalizeColor(form.textColor);
    const nextColorError = textColor === undefined ? '文字色必须是 #rrggbb' : undefined;
    setNameError(nextNameError ?? '');
    setImageError(nextImageError ?? '');
    setSliceError(nextSliceError ?? '');
    setScaleError(nextScaleError ?? '');
    setColorError(nextColorError ?? '');
    setSaveError('');
    setActionError('');
    if (nextNameError || nextImageError || nextSliceError || nextScaleError || nextColorError) return;

    const layout = { slice: slice!, scaleBp: scaleBp!, textColor: textColor! };
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { theme } = editor.kind === 'create'
        ? await createBubbleTheme({ name: form.name.trim().normalize('NFC'), image: form.image, ...layout })
        : editor.kind === 'layout'
          ? await updateBubbleTheme(editor.theme.id, { name: form.name.trim().normalize('NFC'), ...layout })
          : await replaceBubbleThemeImage(editor.theme.id, { image: form.image, ...layout });
      if (epoch !== permissionEpoch.current) return;
      setEditor(null);
      setNotice(editor.kind === 'create'
        ? `气泡主题「${theme.name}」已创建，服务端解析尺寸 ${theme.width} × ${theme.height}px。`
        : editor.kind === 'layout'
          ? `气泡主题「${theme.name}」的布局已更新。`
          : `气泡主题「${theme.name}」的图片已更新，新尺寸 ${theme.width} × ${theme.height}px。`);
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
        await deleteBubbleTheme(pending.theme.id);
        if (epoch !== permissionEpoch.current) return;
        setNotice(`气泡主题「${pending.theme.name}」已删除，引用它的账号已切换为原生气泡。`);
      } else {
        const { theme } = await updateBubbleTheme(pending.theme.id, { disabled: true });
        if (epoch !== permissionEpoch.current) return;
        setNotice(`气泡主题「${theme.name}」已停用，玩家不会再看到这个选择。`);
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

  async function enableTheme(theme: AdminBubbleThemeDto) {
    if (writing.current) return;
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const { theme: updated } = await updateBubbleTheme(theme.id, { disabled: false });
      if (epoch !== permissionEpoch.current) return;
      setNotice(`气泡主题「${updated.name}」已启用，玩家可以重新选择。`);
      setRevision(value => value + 1);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) setActionError(actionErrorMessage(error));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const dims = currentDims();
  const source = currentSource();
  const slice = parseSlice(form.slice);
  const scaleBp = parseScaleBp(form.scale);
  const textColor = normalizeColor(form.textColor);
  const geometryError = slice && dims ? sliceGeometryError(slice, dims) : undefined;
  const geometry = slice && dims && scaleBp !== undefined && !geometryError ? geometryOf(dims, slice, scaleBp) : null;
  const showPreview = !!source && !!dims;
  const actionsDisabled = busy || loading || !!loadError;
  const modalTitle = !editor ? '' : editor.kind === 'create' ? '新增气泡主题'
    : editor.kind === 'layout' ? `编辑「${editor.theme.name}」的布局`
    : `更换「${editor.theme.name}」的图片`;
  const saveLabel = !editor ? '' : editor.kind === 'create' ? '创建气泡主题'
    : editor.kind === 'layout' ? '保存布局' : '更新图片';

  return <>
    <div className="invitation-toolbar">
      <div><h2>气泡主题素材</h2><p className="muted">上传并维护玩家可选的聊天气泡；停用只影响新选择，删除会清除账号引用。</p></div>
      <div className="admin-row-actions">
        <button type="button" className="button button--ghost" disabled={busy || loading} aria-busy={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新列表</button>
        <button type="button" className="button button--primary" disabled={busy} onClick={() => openEditor({ kind: 'create' })}><Plus size={17} />新增气泡主题</button>
      </div>
    </div>
    {notice && <p className="admin-notice text-success" role="status">{notice}</p>}
    {actionError && !pending && <p className="form-error" role="alert">{actionError}</p>}
    {!themes && !loadError && <p className="records-message" role="status"><LoaderCircle className="spin" size={18} />正在读取气泡主题素材…</p>}
    {loadError && <div className="records-message" role="alert"><p>{loadError}</p><button type="button" className="button button--secondary" onClick={() => setRevision(value => value + 1)}>重新加载</button></div>}
    {themes && (themes.length === 0
      ? <EmptyState title="还没有气泡主题" description="上传一张 PNG 或 WebP 素材，作为玩家可选择的聊天气泡。" />
      : <ul className="admin-list" aria-label="气泡主题素材列表" aria-busy={loading}>{themes.map(theme => <li key={theme.id}>
        <span className="bubble-theme-thumb" aria-hidden="true"><img src={theme.url} alt="" loading="lazy" /></span>
        <div className="admin-row-main">
          <strong>{theme.name}<span className="admin-status">{themeStatus(theme)}</span></strong>
          <span>源图 {theme.width} × {theme.height}px · 缩放 {formatScale(theme.scaleBp)} · 文字色 {theme.textColor}</span>
          <small>切片 上 {theme.slice.top} / 右 {theme.slice.right} / 下 {theme.slice.bottom} / 左 {theme.slice.left} · 素材 {theme.id}</small>
          <small>创建于 <Timestamp value={theme.createdAt} /> · 更新于 <Timestamp value={theme.updatedAt} /></small>
        </div>
        <div className="admin-row-actions">
          <button type="button" className="button button--ghost" disabled={actionsDisabled} onClick={() => openEditor({ kind: 'layout', theme })}>编辑布局</button>
          <button type="button" className="button button--ghost" disabled={actionsDisabled} onClick={() => openEditor({ kind: 'image', theme })}>更换图片</button>
          {theme.disabledAt === null
            ? <button type="button" className="button button--secondary" disabled={actionsDisabled} onClick={() => openAction({ kind: 'disable', theme })}>停用</button>
            : <button type="button" className="button button--secondary" disabled={actionsDisabled} onClick={() => void enableTheme(theme)}>启用</button>}
          <button type="button" className="button button--danger" disabled={actionsDisabled} onClick={() => openAction({ kind: 'delete', theme })}>删除</button>
        </div>
      </li>)}</ul>)}
    {editor && <Modal
      title={modalTitle}
      dismissible={!busy}
      onClose={() => setEditor(null)}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setEditor(null)}>取消</button><button type="submit" form={formId} className="button button--primary" disabled={busy}>{busy ? '正在保存…' : saveLabel}</button></>}
    >
      <form id={formId} noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
        {editor.kind === 'create' && <p>气泡素材会显示在发送者的每条消息上；建议使用带透明背景的 PNG 或 WebP，并让中间区域只有纯色或直线。</p>}
        {editor.kind === 'layout' && <p>只修改名称、切片、缩放与文字色；换图请使用列表中的「更换图片」。</p>}
        {editor.kind === 'image' && <p>替换后素材地址会更新，已选用它的账号下次加载时显示新图片；可同时修正切片与缩放。</p>}
        {editor.kind !== 'image' && <Field label="主题名称" error={nameError} hint={`最多 ${MAX_BUBBLE_THEME_NAME_LENGTH} 个字符，用于玩家选择时展示。`}>
          <input autoFocus maxLength={MAX_BUBBLE_THEME_NAME_LENGTH * 2} value={form.name} disabled={busy} onChange={event => { patchForm({ name: event.target.value }); setNameError(''); setSaveError(''); }} />
        </Field>}
        {editor.kind !== 'layout' && <>
          <Field label="素材图片" error={imageError} hint={`PNG / WebP（静态、建议透明）；最大 ${MAX_MEGABYTES}MB。`}>
            <input type="file" accept="image/png,image/webp" aria-label="素材图片" disabled={busy} onChange={event => { const file = event.target.files?.[0]; void chooseImage(file); event.target.value = ''; }} />
          </Field>
          {source && dims && <p className="bubble-theme-dims">源图尺寸 {dims.width} × {dims.height}px{form.imageDims ? '（上传预览，保存后以服务端解析为准）' : '（服务端解析）'}</p>}
        </>}
        <div className="bubble-theme-slices">
          {(['top', 'right', 'bottom', 'left'] as const).map(key => <Field key={key} label={`切片·${SLICE_LABELS[key]}`}>
            <input type="number" min="0" step="1" inputMode="numeric" disabled={busy} value={form.slice[key]}
              onChange={event => { patchForm({ slice: { ...form.slice, [key]: event.target.value } }); setSliceError(''); setSaveError(''); }} />
          </Field>)}
        </div>
        {sliceError && <p className="form-error" role="alert">{sliceError}</p>}
        {!sliceError && geometryError && <p className="form-error" role="alert">{geometryError}</p>}
        <Field label="缩放" error={scaleError} hint="按素材原始像素的缩放倍率渲染。数字越大，装饰越宽。">
          <input type="number" min="0.001" step="0.001" inputMode="decimal" disabled={busy} value={form.scale}
            onChange={event => { patchForm({ scale: event.target.value }); setScaleError(''); setSaveError(''); }} />
        </Field>
        <Field label="文字色" error={colorError} hint="素材底色不同，文字色也不同；保存为小写 #rrggbb。">
          <input type="color" disabled={busy} value={/^#[0-9a-f]{6}$/i.test(form.textColor) ? form.textColor : '#000000'}
            onChange={event => { patchForm({ textColor: event.target.value }); setColorError(''); setSaveError(''); }} />
        </Field>
        {showPreview
          ? <div className="bubble-theme-preview">
            <div className="bubble-theme-preview__head"><strong>九宫格预览</strong><span>按当前参数实时渲染</span></div>
            <SliceMap source={source} dims={dims!} slice={slice && !geometryError ? slice : undefined} />
            {geometry && slice && scaleBp !== undefined && textColor
              ? <>
                <div className="bubble-theme-preview__stage">
                  {PREVIEW_SAMPLES.map(sample => <BubbleSample key={sample.id} label={sample.label} text={sample.text}
                    source={source} dims={dims!} slice={slice} scaleBp={scaleBp} textColor={textColor} />)}
                </div>
                <p className="bubble-theme-metrics">
                  左装饰 {roundOne(geometry.visual.left)}px · 右装饰 {roundOne(geometry.visual.right)}px · 可拉伸区 {roundOne(geometry.stretchWidth)}px
                  <br />最小气泡 {geometry.minWidth} × {geometry.minHeight}px（极短消息也不会塌陷）
                </p>
              </>
              : <p className="bubble-theme-preview__empty">填好四条切片、缩放与文字色后，这里会按 border-image 渲染长短消息。</p>}
          </div>
          : <p className="bubble-theme-preview__empty">上传素材后显示九宫格预览与切线位置。</p>}
        {saveError && <p className="form-error" role="alert">{saveError}</p>}
      </form>
    </Modal>}
    {pending && <Modal
      title={pending.kind === 'delete' ? '确认删除气泡主题？' : '确认停用气泡主题？'}
      dismissible={!busy}
      onClose={() => { if (!busy) setPending(null); }}
      footer={<><button type="button" className="button button--ghost" disabled={busy} onClick={() => setPending(null)}>取消</button><button type="button" className="button button--danger" disabled={busy} onClick={() => void runAction()}>{busy ? '正在处理…' : pending.kind === 'delete' ? '确认删除' : '确认停用'}</button></>}
    >
      <p>{pending.kind === 'delete'
        ? `删除「${pending.theme.name}」后，仍选用它的账号会自动回到原生气泡，图片也不能恢复。`
        : `停用「${pending.theme.name}」后，玩家不会再看到这个选择；已经选用它的账号暂时保留显示，重新启用即可恢复。`}</p>
      {actionError && <p className="form-error" role="alert">{actionError}</p>}
    </Modal>}
  </>;
}
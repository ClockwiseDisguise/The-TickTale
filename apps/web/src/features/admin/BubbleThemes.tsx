import { useId, useState } from 'react';
import { BUBBLE_THEME_INT4_MAX, MAX_BUBBLE_THEME_NAME_LENGTH } from '@ticktale/protocol';
import type { AdminBubbleThemeDto } from '@ticktale/protocol';
import { bubbleThemeGeometry, bubbleThemePreviewStyle } from '../../shared/bubbleThemeStyle';
import { Field } from '../../shared/ui/Field';
import { notify } from '../../shared/ui/useToast';
import { BUBBLE_THEME_MAX_BYTES, measureBubbleThemeImage, readBubbleThemeFile, validateBubbleThemeFile } from './bubbleThemeImage';
import { createBubbleTheme, deleteBubbleTheme, listBubbleThemes, replaceBubbleThemeImage, updateBubbleTheme } from './remoteTransport';
import { AssetAdminCollection, AssetAdminEditorModal, AssetAdminToolbar, AssetConfirmModal, AssetImageField, AssetNameField, AssetThumb, AssetTimeRange } from './AssetAdminShared';
import { createAssetErrorMessages, useAssetAdmin, validateAssetName } from './useAssetAdmin';
import type { AssetEditor } from './useAssetAdmin';

type Editor = AssetEditor<AdminBubbleThemeDto, 'layout'>;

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
const PREVIEW_SAMPLES = [
  { id: 'short', label: '极短消息', text: '.' },
  { id: 'medium', label: '常见长度', text: '今晚的月亮真好看，我们去广场走走吧。' },
  { id: 'long', label: '长段落', text: '我在钟楼下面等了你很久。风从河面吹过来，把告示牌上的纸角掀起又放下。有人说是洗衣妇昨夜看见了什么，也有人说那只是路灯的影子。无论真相如何，天亮之前我们都得把话说清楚。' },
];
const SLICE_LABELS = { top: '上', right: '右', bottom: '下', left: '左' } as const;
const messages = createAssetErrorMessages({
  label: '气泡主题',
  invalidCode: 'invalid-bubble-theme',
  invalidMessage: '名称、图片或切片不符合要求，请检查后重试。',
  notFoundCode: 'bubble-theme-not-found',
});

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
  return validateAssetName(value, '请输入主题名称', MAX_BUBBLE_THEME_NAME_LENGTH);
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

function roundOne(value: number) {
  return Math.round(value * 10) / 10;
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
  const style = bubbleThemePreviewStyle({
    url: source, width: dims.width, height: dims.height, slice, scaleBp, textColor,
  });
  return <div className="bubble-theme-preview__sample">
    <small>{label}</small>
    <span className="bubble-theme-bubble bubble-art" style={style}>
      <span className="bubble-art__text">{text}</span>
    </span>
  </div>;
}

export function BubbleThemes() {
  const formId = useId();
  const [form, setForm] = useState<FormState>(() => emptyForm(null));
  const [sliceError, setSliceError] = useState('');
  const [scaleError, setScaleError] = useState('');
  const [colorError, setColorError] = useState('');
  const {
    items: themes, loading, loadError, refresh,
    editor, setEditor, pending, setPending, busy,
    nameError, imageError, saveError, setNameError, setImageError, setSaveError,
    writing, readingImage, permissionEpoch,
    openEditor: beginEditor, openAction, pickImage, saveWrite, runAction, enable,
  } = useAssetAdmin<AdminBubbleThemeDto, 'layout'>({
    ...messages,
    invalidErrorCode: 'invalid-bubble-theme',
    load: async () => (await listBubbleThemes()).themes,
    deleteResource: theme => deleteBubbleTheme(theme.id),
    disableResource: async theme => (await updateBubbleTheme(theme.id, { disabled: true })).theme,
    enableResource: async theme => (await updateBubbleTheme(theme.id, { disabled: false })).theme,
    deletedMessage: theme => `气泡主题「${theme.name}」已删除，正在使用它的账号已切回默认气泡。`,
    disabledMessage: theme => `气泡主题「${theme.name}」已停用，玩家端将不再展示该选项。`,
    enabledMessage: theme => `气泡主题「${theme.name}」已启用，玩家可以重新选择。`,
  });

  function openEditor(next: Editor) {
    beginEditor(next, opened => {
      setForm(emptyForm(opened.kind === 'create' ? null : opened.resource));
      setSliceError('');
      setScaleError('');
      setColorError('');
    });
  }

  function patchForm(patch: Partial<FormState>) {
    setForm(current => ({ ...current, ...patch }));
  }

  function chooseImage(file: File | undefined) {
    return pickImage(file, {
      validate: validateBubbleThemeFile,
      read: readBubbleThemeFile,
      measure: measureBubbleThemeImage,
      measureErrorMessage: '无法读取素材尺寸，请确认是静态 PNG 或 WebP',
      resetBeforeValidate: true,
      clearImage: () => patchForm({ image: '', imageDims: null }),
      onSelected: (dataUrl, dims) => { patchForm({ image: dataUrl, imageDims: dims! }); setSliceError(''); },
    });
  }

  function currentDims(): Dims | null {
    if (!editor) return null;
    if (editor.kind === 'layout') return editor.resource;
    if (form.imageDims) return form.imageDims;
    return editor.kind === 'image' ? editor.resource : null;
  }

  function currentSource() {
    if (!editor) return '';
    if (form.image) return form.image;
    return editor.kind === 'layout' || editor.kind === 'image' ? editor.resource.url : '';
  }

  async function save() {
    if (!editor || writing.current) return;
    if (readingImage.current) { setImageError('正在读取图片，请稍候'); return; }
    const dims = currentDims();
    const nextNameError = editor.kind === 'image' ? undefined : validateName(form.name);
    const nextImageError = editor.kind === 'layout' ? undefined : form.image ? undefined : '请选择素材图片';
    const slice = parseSlice(form.slice);
    const nextSliceError = !slice ? '四条切片均须为 0 或正整数'
      : dims ? sliceGeometryError(slice, dims) : undefined;
    const scaleBp = parseScaleBp(form.scale);
    const nextScaleError = scaleBp === undefined ? '缩放倍率须大于 0 且在允许范围内' : undefined;
    const textColor = normalizeColor(form.textColor);
    const nextColorError = textColor === undefined ? '文字色须为有效的十六进制颜色值（如 #ffffff）' : undefined;
    setNameError(nextNameError ?? '');
    setImageError(nextImageError ?? '');
    setSliceError(nextSliceError ?? '');
    setScaleError(nextScaleError ?? '');
    setColorError(nextColorError ?? '');
    setSaveError('');
    if (nextNameError || nextImageError || nextSliceError || nextScaleError || nextColorError) return;

    const layout = { slice: slice!, scaleBp: scaleBp!, textColor: textColor! };
    await saveWrite(async epoch => {
      const { theme } = editor.kind === 'create'
        ? await createBubbleTheme({ name: form.name.trim().normalize('NFC'), image: form.image, ...layout })
        : editor.kind === 'layout'
          ? await updateBubbleTheme(editor.resource.id, { name: form.name.trim().normalize('NFC'), ...layout })
          : await replaceBubbleThemeImage(editor.resource.id, { image: form.image, ...layout });
      if (epoch !== permissionEpoch.current) return;
      setEditor(null);
      notify(editor.kind === 'create'
        ? `气泡主题「${theme.name}」已创建（尺寸 ${theme.width} × ${theme.height}px）。`
        : editor.kind === 'layout'
          ? `气泡主题「${theme.name}」的布局已更新。`
          : `气泡主题「${theme.name}」的图片已更新，新尺寸 ${theme.width} × ${theme.height}px。`, 'success');
      refresh();
    });
  }

  const dims = currentDims();
  const source = currentSource();
  const slice = parseSlice(form.slice);
  const scaleBp = parseScaleBp(form.scale);
  const textColor = normalizeColor(form.textColor);
  const geometryError = slice && dims ? sliceGeometryError(slice, dims) : undefined;
  const geometry = slice && dims && scaleBp !== undefined && !geometryError ? bubbleThemeGeometry(dims, slice, scaleBp) : null;
  const showPreview = !!source && !!dims;
  const actionsDisabled = busy || loading || !!loadError;
  const modalTitle = !editor ? '' : editor.kind === 'create' ? '新增气泡主题'
    : editor.kind === 'layout' ? `编辑「${editor.resource.name}」的布局`
    : `更换「${editor.resource.name}」的图片`;
  const saveLabel = !editor ? '' : editor.kind === 'create' ? '创建气泡主题'
    : editor.kind === 'layout' ? '保存布局' : '更新图片';

  return <>
    <AssetAdminToolbar title="气泡主题素材" description="上传并维护玩家可选的聊天气泡。" createLabel="新增气泡主题"
      loading={loading} busy={busy} onRefresh={refresh} onCreate={() => openEditor({ kind: 'create' })} />
    <AssetAdminCollection<AdminBubbleThemeDto, 'layout'>
      items={themes} loading={loading} loadError={loadError} actionsDisabled={actionsDisabled} refresh={refresh}
      loadingLabel="正在读取气泡主题素材…" ariaLabel="气泡主题素材列表"
      emptyTitle="还没有气泡主题" emptyDescription="上传一张 PNG 或 WebP 素材，作为玩家可选择的聊天气泡。"
      editKind="layout" editLabel="编辑布局" openEditor={openEditor} openAction={openAction} enable={enable}
      renderImage={theme => <AssetThumb className="bubble-theme-thumb" src={theme.url} />}
      renderDetails={theme => <>
        <span>源图 {theme.width} × {theme.height}px · 缩放 {formatScale(theme.scaleBp)} · 文字色 {theme.textColor}</span>
        <small>切片 上 {theme.slice.top} / 右 {theme.slice.right} / 下 {theme.slice.bottom} / 左 {theme.slice.left} · 素材 {theme.id}</small>
        <AssetTimeRange createdAt={theme.createdAt} updatedAt={theme.updatedAt} />
      </>}
    />
    {editor && <AssetAdminEditorModal
      title={modalTitle}
      saveLabel={saveLabel}
      busy={busy}
      formId={formId}
      saveError={saveError}
      onClose={() => setEditor(null)}
      onSubmit={() => save()}
    >
      {editor.kind === 'create' && <p>气泡素材会显示在发送者的每条消息上；建议使用带透明背景的 PNG 或 WebP，并让中间区域只有纯色或直线。</p>}
      {editor.kind === 'layout' && <p>只修改名称、切片、缩放与文字色；换图请使用列表中的「更换图片」。</p>}
      {editor.kind === 'image' && <p>替换后素材地址会更新，已选用它的账号下次加载时显示新图片；可同时修正切片与缩放。</p>}
      {editor.kind !== 'image' && <AssetNameField label="主题名称" maxLength={MAX_BUBBLE_THEME_NAME_LENGTH}
        value={form.name} busy={busy} error={nameError}
        onChange={value => { patchForm({ name: value }); setNameError(''); setSaveError(''); }} />}
      {editor.kind !== 'layout' && <>
        <AssetImageField
          error={imageError} busy={busy}
          hint={`PNG / WebP（静态、建议透明）；最大 ${MAX_MEGABYTES}MB。`}
          accept="image/png,image/webp"
          onChoose={file => chooseImage(file)} />
        {source && dims && <p className="bubble-theme-dims">源图尺寸 {dims.width} × {dims.height}px{form.imageDims ? '（本地预览，保存后以实际尺寸为准）' : ''}</p>}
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
      <Field label="文字色" error={colorError} hint="请根据气泡底色选择对比度清晰的文字颜色。">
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
            : <p className="bubble-theme-preview__empty">填好切片、缩放与文字色后，此处将预览长短消息的渲染效果。</p>}
        </div>
        : <p className="bubble-theme-preview__empty">上传素材后显示九宫格预览与切线位置。</p>}
    </AssetAdminEditorModal>}
    {pending && <AssetConfirmModal kind={pending.kind} resourceLabel="气泡主题" busy={busy}
      onClose={() => setPending(null)} onConfirm={() => void runAction()}>
      <p>{pending.kind === 'delete'
        ? `删除「${pending.resource.name}」后，仍选用它的账号会自动切回默认气泡，图片也不能恢复。`
        : `停用「${pending.resource.name}」后，玩家不会再看到这个选择；已经选用它的账号暂时保留显示，重新启用即可恢复。`}</p>
    </AssetConfirmModal>}
  </>;
}

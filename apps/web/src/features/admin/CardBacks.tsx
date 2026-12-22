import { useId, useState } from 'react';
import { MAX_CARD_BACK_NAME_LENGTH } from '@ticktale/protocol';
import type { AdminCardBackDto } from '@ticktale/protocol';
import { notify } from '../../shared/ui/useToast';
import { CARD_BACK_MAX_BYTES, measureCardBackImage, readCardBackFile, validateCardBackFile } from './cardBackImage';
import { createCardBack, deleteCardBack, listCardBacks, replaceCardBackImage, updateCardBack } from './remoteTransport';
import { AssetAdminCollection, AssetAdminEditorModal, AssetAdminToolbar, AssetConfirmModal, AssetImageField, AssetImagePreview, AssetNameField, AssetThumb, AssetTimeRange } from './AssetAdminShared';
import { createAssetErrorMessages, useAssetAdmin, validateAssetName } from './useAssetAdmin';
import type { AssetEditor } from './useAssetAdmin';

type CardBackEditor = AssetEditor<AdminCardBackDto, 'rename'>;

const MAX_MEGABYTES = CARD_BACK_MAX_BYTES / 1024 / 1024;
const messages = createAssetErrorMessages({
  label: '卡背',
  invalidCode: 'invalid-card-back',
  invalidMessage: '名称或图片不符合要求：卡背只支持静态 PNG / WebP，且必须能解析出尺寸。',
  notFoundCode: 'card-back-not-found',
});

function ratioLabel(width: number, height: number) {
  return `${(height / width).toFixed(2)} : 1`;
}

function validateName(value: string) {
  return validateAssetName(value, '请输入卡背名称', MAX_CARD_BACK_NAME_LENGTH);
}

export function CardBacks() {
  const formId = useId();
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const [imageDims, setImageDims] = useState<{ width: number; height: number } | null>(null);
  const {
    items: cardBacks, loading, loadError, refresh,
    editor, setEditor, pending, setPending, busy,
    nameError, imageError, saveError, setNameError, setImageError, setSaveError,
    writing, readingImage, permissionEpoch,
    openEditor: beginEditor, openAction, pickImage, saveWrite, runAction, enable,
  } = useAssetAdmin<AdminCardBackDto, 'rename'>({
    ...messages,
    invalidErrorCode: 'invalid-card-back',
    load: async () => (await listCardBacks()).cardBacks,
    deleteResource: cardBack => deleteCardBack(cardBack.id),
    disableResource: async cardBack => (await updateCardBack(cardBack.id, { disabled: true })).cardBack,
    enableResource: async cardBack => (await updateCardBack(cardBack.id, { disabled: false })).cardBack,
    deletedMessage: cardBack => `卡背「${cardBack.name}」已删除，引用它的账号已回落到内置卡背。`,
    disabledMessage: cardBack => `卡背「${cardBack.name}」已停用，玩家无法再新选它；已选用它的账号仍保留。`,
    enabledMessage: cardBack => `卡背「${cardBack.name}」已启用。`,
  });

  function openEditor(next: CardBackEditor) {
    beginEditor(next, opened => {
      setName(opened.kind === 'create' ? '' : opened.resource.name);
      setImage('');
      setImageDims(null);
    });
  }

  function discardImage() {
    setImage('');
    setImageDims(null);
  }

  function chooseImage(file: File | undefined) {
    return pickImage(file, {
      validate: validateCardBackFile,
      read: readCardBackFile,
      measure: measureCardBackImage,
      measureErrorMessage: '无法读取卡背尺寸，请确认是静态 PNG 或 WebP',
      resetBeforeValidate: true,
      clearImage: discardImage,
      onSelected: (dataUrl, dims) => { setImage(dataUrl); setImageDims(dims!); },
    });
  }

  async function save() {
    if (!editor || writing.current) return;
    if (readingImage.current) { setImageError('正在读取图片，请稍候'); return; }
    const nextNameError = editor.kind === 'image' ? undefined : validateName(name);
    const nextImageError = editor.kind === 'rename' ? undefined : image ? undefined : '请选择卡背图片';
    setNameError(nextNameError ?? '');
    setImageError(nextImageError ?? '');
    setSaveError('');
    if (nextNameError || nextImageError) return;

    await saveWrite(async epoch => {
      const normalizedName = name.trim().normalize('NFC');
      const { cardBack } = editor.kind === 'create'
        ? await createCardBack({ name: normalizedName, image })
        : editor.kind === 'rename'
          ? await updateCardBack(editor.resource.id, { name: normalizedName })
          : await replaceCardBackImage(editor.resource.id, { image });
      if (epoch !== permissionEpoch.current) return;
      setEditor(null);
      notify(editor.kind === 'create'
        ? `卡背「${cardBack.name}」已创建，尺寸 ${cardBack.width} × ${cardBack.height}px。`
        : editor.kind === 'rename'
          ? `卡背已重命名为「${cardBack.name}」。`
          : `卡背「${cardBack.name}」的图片已更新，新尺寸 ${cardBack.width} × ${cardBack.height}px。`, 'success');
      refresh();
    });
  }

  const actionsDisabled = busy || loading || !!loadError;
  const existingImage = editor?.kind === 'image' ? editor.resource : null;
  const previewSource = image || existingImage?.url || '';
  const previewDims = imageDims ?? (existingImage ? { width: existingImage.width, height: existingImage.height } : null);
  const modalTitle = !editor ? '' : editor.kind === 'create' ? '新增卡背'
    : editor.kind === 'rename' ? `重命名「${editor.resource.name}」`
    : `更换「${editor.resource.name}」的图片`;
  const saveLabel = !editor ? '' : editor.kind === 'create' ? '创建卡背'
    : editor.kind === 'rename' ? '保存名称' : '更新图片';

  return <>
    <AssetAdminToolbar title="卡背素材" description="上传并维护发牌时使用的卡背。" createLabel="新增卡背"
      loading={loading} busy={busy} onRefresh={refresh} onCreate={() => openEditor({ kind: 'create' })} />
    <AssetAdminCollection<AdminCardBackDto, 'rename'>
      items={cardBacks} loading={loading} loadError={loadError} actionsDisabled={actionsDisabled} refresh={refresh}
      loadingLabel="正在读取卡背素材…" ariaLabel="卡背素材列表"
      emptyTitle="还没有卡背" emptyDescription="上传一张竖版 PNG 或 WebP 素材，作为对局发牌时盖住角色牌的卡背。"
      editKind="rename" editLabel="重命名" openEditor={openEditor} openAction={openAction} enable={enable}
      renderImage={cardBack => <AssetThumb className="card-back-thumb" src={cardBack.url}
        aspectRatio={`${cardBack.width} / ${cardBack.height}`} />}
      renderDetails={cardBack => <>
        <span>源图 {cardBack.width} × {cardBack.height}px · 高宽比 {ratioLabel(cardBack.width, cardBack.height)}</span>
        <small>素材 {cardBack.id}</small>
        <AssetTimeRange createdAt={cardBack.createdAt} updatedAt={cardBack.updatedAt} />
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
      {editor.kind === 'create' && <p>卡背会盖在发牌动画中的角色牌上；建议使用竖版静态 PNG / WebP，比例与内置卡背一致（404 / 698）。</p>}
      {editor.kind === 'rename' && <p>只修改目录中的显示名称，不影响已经选用它的账号。</p>}
      {editor.kind === 'image' && <p>替换后素材地址会更新，已选用它的账号下次加载时显示新图片。</p>}
      {editor.kind !== 'image' && <AssetNameField label="卡背名称" maxLength={MAX_CARD_BACK_NAME_LENGTH}
        value={name} busy={busy} error={nameError}
        onChange={value => { setName(value); setNameError(''); setSaveError(''); }} />}
      {editor.kind !== 'rename' && <>
        <AssetImagePreview className="card-back-preview" src={previewSource} alt="卡背预览" />
        {previewDims && <p className="card-back-dims">源图尺寸 {previewDims.width} × {previewDims.height}px{imageDims ? '（上传预览，保存后以服务端解析为准）' : '（当前素材）'}</p>}
        <AssetImageField
          error={imageError} busy={busy}
          hint={`仅支持静态 PNG / WebP；最大 ${MAX_MEGABYTES}MB，按原图保存，尺寸由服务端解析。`}
          accept="image/png,image/webp"
          onChoose={file => chooseImage(file)} />
      </>}
    </AssetAdminEditorModal>}
    {pending && <AssetConfirmModal kind={pending.kind} resourceLabel="卡背" busy={busy}
      onClose={() => setPending(null)} onConfirm={() => void runAction()}>
      <p>{pending.kind === 'delete'
        ? `删除「${pending.resource.name}」后，仍选用它的账号会自动回落到内置卡背，图片也不能恢复。`
        : `停用「${pending.resource.name}」后，玩家无法再新选它；已经选用它的账号暂时保留显示，重新启用即可恢复。`}</p>
    </AssetConfirmModal>}
  </>;
}

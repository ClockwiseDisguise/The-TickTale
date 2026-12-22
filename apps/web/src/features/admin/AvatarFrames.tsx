import { useId, useState } from 'react';
import { MAX_AVATAR_FRAME_NAME_LENGTH } from '@ticktale/protocol';
import type { AdminAvatarFrameDto } from '@ticktale/protocol';
import { notify } from '../../shared/ui/useToast';
import { AVATAR_FRAME_MAX_BYTES, readAvatarFrameFile, validateAvatarFrameFile } from './avatarFrameImage';
import { createAvatarFrame, deleteAvatarFrame, listAvatarFrames, replaceAvatarFrameImage, updateAvatarFrame } from './remoteTransport';
import { AssetAdminCollection, AssetAdminEditorModal, AssetAdminToolbar, AssetConfirmModal, AssetImageField, AssetImagePreview, AssetNameField, AssetThumb, AssetTimeRange } from './AssetAdminShared';
import { createAssetErrorMessages, useAssetAdmin, validateAssetName } from './useAssetAdmin';
import type { AssetEditor } from './useAssetAdmin';

type FrameEditor = AssetEditor<AdminAvatarFrameDto, 'rename'>;

const MAX_MEGABYTES = AVATAR_FRAME_MAX_BYTES / 1024 / 1024;
const messages = createAssetErrorMessages({
  label: '头像框',
  invalidCode: 'invalid-avatar-frame',
  invalidMessage: '名称或图片不符合要求，请检查后重试。',
  notFoundCode: 'avatar-frame-not-found',
});

function validateName(value: string) {
  return validateAssetName(value, '请输入头像框名称', MAX_AVATAR_FRAME_NAME_LENGTH);
}

export function AvatarFrames() {
  const formId = useId();
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const {
    items: frames, loading, loadError, refresh,
    editor, setEditor, pending, setPending, busy,
    nameError, imageError, saveError, setNameError, setImageError, setSaveError,
    writing, readingImage, permissionEpoch,
    openEditor: beginEditor, openAction, pickImage, saveWrite, runAction, enable,
  } = useAssetAdmin<AdminAvatarFrameDto, 'rename'>({
    ...messages,
    invalidErrorCode: 'invalid-avatar-frame',
    load: async () => (await listAvatarFrames()).frames,
    deleteResource: frame => deleteAvatarFrame(frame.id),
    disableResource: async frame => (await updateAvatarFrame(frame.id, { disabled: true })).frame,
    enableResource: async frame => (await updateAvatarFrame(frame.id, { disabled: false })).frame,
    deletedMessage: frame => `头像框「${frame.name}」已删除，正在使用它的账号已切换为无框。`,
    disabledMessage: frame => `头像框「${frame.name}」已停用，玩家端将不再展示该选项。`,
    enabledMessage: frame => `头像框「${frame.name}」已启用，玩家可以重新选择。`,
  });

  function openEditor(next: FrameEditor) {
    beginEditor(next, opened => {
      setName(opened.kind === 'create' ? '' : opened.resource.name);
      setImage('');
    });
  }

  function chooseImage(file: File | undefined) {
    return pickImage(file, {
      validate: validateAvatarFrameFile,
      read: readAvatarFrameFile,
      onSelected: dataUrl => setImage(dataUrl),
    });
  }

  async function save() {
    if (!editor || writing.current) return;
    if (readingImage.current) { setImageError('正在读取图片，请稍候'); return; }
    const nextNameError = editor.kind === 'image' ? undefined : validateName(name);
    const nextImageError = editor.kind === 'rename' ? undefined : image ? undefined : '请选择素材图片';
    setNameError(nextNameError ?? '');
    setImageError(nextImageError ?? '');
    setSaveError('');
    if (nextNameError || nextImageError) return;

    await saveWrite(async epoch => {
      const { frame } = editor.kind === 'create'
        ? await createAvatarFrame({ name: name.trim(), image })
        : editor.kind === 'rename'
          ? await updateAvatarFrame(editor.resource.id, { name: name.trim() })
          : await replaceAvatarFrameImage(editor.resource.id, image);
      if (epoch !== permissionEpoch.current) return;
      setEditor(null);
      notify(editor.kind === 'create'
        ? `头像框「${frame.name}」已创建。`
        : editor.kind === 'rename'
          ? `头像框已重命名为「${frame.name}」。`
          : `头像框「${frame.name}」的图片已更新。`, 'success');
      refresh();
    });
  }

  const actionsDisabled = busy || loading || !!loadError;
  const modalTitle = !editor ? '' : editor.kind === 'create' ? '新增头像框'
    : editor.kind === 'rename' ? `重命名「${editor.resource.name}」`
    : `更换「${editor.resource.name}」的图片`;
  const saveLabel = !editor ? '' : editor.kind === 'create' ? '创建头像框'
    : editor.kind === 'rename' ? '保存名称' : '更新图片';

  return <>
    <AssetAdminToolbar title="头像框素材" description="上传并维护玩家可选的头像框。" createLabel="新增头像框"
      loading={loading} busy={busy} onRefresh={refresh} onCreate={() => openEditor({ kind: 'create' })} />
    <AssetAdminCollection<AdminAvatarFrameDto, 'rename'>
      items={frames} loading={loading} loadError={loadError} actionsDisabled={actionsDisabled} refresh={refresh}
      loadingLabel="正在读取头像框素材…" ariaLabel="头像框素材列表"
      emptyTitle="还没有头像框" emptyDescription="上传一张图片素材，作为玩家可选择的头像框。"
      editKind="rename" editLabel="重命名" openEditor={openEditor} openAction={openAction} enable={enable}
      renderImage={frame => <AssetThumb className="avatar-frame-thumb" src={frame.url} />}
      renderDetails={frame => <>
        <span>素材 {frame.id}</span>
        <AssetTimeRange createdAt={frame.createdAt} updatedAt={frame.updatedAt} />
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
      {editor.kind === 'create' && <p>上传的图片会叠加在玩家头像上；建议使用带透明背景的正方形素材。</p>}
      {editor.kind === 'rename' && <p>只修改目录中的显示名称，不影响已经选用它的账号。</p>}
      {editor.kind === 'image' && <p>替换后素材地址会更新，已选用它的账号下次加载时显示新图片。</p>}
      {editor.kind !== 'image' && <AssetNameField label="头像框名称" maxLength={MAX_AVATAR_FRAME_NAME_LENGTH}
        value={name} busy={busy} error={nameError}
        onChange={value => { setName(value); setNameError(''); setSaveError(''); }} />}
      {editor.kind !== 'rename' && <>
        <AssetImagePreview className="avatar-frame-preview" src={image} alt="头像框预览" />
        <AssetImageField
          error={imageError} busy={busy}
          hint={`PNG / WebP 支持透明背景；最大 ${MAX_MEGABYTES}MB，按原图保存。`}
          accept="image/png,image/jpeg,image/gif,image/webp"
          onChoose={file => chooseImage(file)} />
      </>}
    </AssetAdminEditorModal>}
    {pending && <AssetConfirmModal kind={pending.kind} resourceLabel="头像框" busy={busy}
      onClose={() => setPending(null)} onConfirm={() => void runAction()}>
      <p>{pending.kind === 'delete'
        ? `删除「${pending.resource.name}」后，仍选用它的账号会自动变为无框，图片也不能恢复。`
        : `停用「${pending.resource.name}」后，玩家端将隐藏该选项；已佩戴的账号暂时保留显示，重新启用即可恢复。`}</p>
    </AssetConfirmModal>}
  </>;
}

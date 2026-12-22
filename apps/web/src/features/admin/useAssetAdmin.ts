import { useEffect, useRef, useState } from 'react';
import { HttpFailure } from '../../shared/network';
import { notify } from '../../shared/ui/useToast';

export interface AssetResource {
  id: string;
  name: string;
  disabledAt: number | null;
}

export type AssetEditor<T, K extends string> =
  | { kind: 'create' }
  | { kind: K; resource: T }
  | { kind: 'image'; resource: T };

export type AssetPendingAction<T> = { kind: 'delete' | 'disable'; resource: T };

export interface AssetImageDims {
  width: number;
  height: number;
}

export const ASSET_FORBIDDEN_MESSAGE = '管理权限已失效，请重新登录管理员账号。';

export function createAssetErrorMessages({ label, invalidCode, invalidMessage, notFoundCode }: {
  label: string;
  invalidCode: string;
  invalidMessage: string;
  notFoundCode: string;
}) {
  const notFoundMessage = `该${label}已不存在，请关闭弹窗并刷新列表。`;
  function loadErrorMessage(error: unknown) {
    return error instanceof HttpFailure && error.status === 403
      ? ASSET_FORBIDDEN_MESSAGE
      : `暂时无法读取${label}素材，请重试。`;
  }
  function saveErrorMessage(error: unknown) {
    if (!(error instanceof HttpFailure)) return `${label}未能保存，请检查网络后重试。`;
    if (error.code === invalidCode) return invalidMessage;
    if (error.code === notFoundCode) return notFoundMessage;
    if (error.status === 403) return ASSET_FORBIDDEN_MESSAGE;
    return `${label}未能保存，请重试。`;
  }
  function actionErrorMessage(error: unknown) {
    if (!(error instanceof HttpFailure)) return '操作未完成，请检查网络后重试。';
    if (error.code === notFoundCode) return notFoundMessage;
    if (error.status === 403) return ASSET_FORBIDDEN_MESSAGE;
    return '操作未完成，请重试。';
  }
  return { loadErrorMessage, saveErrorMessage, actionErrorMessage };
}

export function validateAssetName(value: string, emptyMessage: string, maxLength: number) {
  const name = value.trim().normalize('NFC');
  if (!name) return emptyMessage;
  if ([...name].length > maxLength) return `名称不能超过 ${maxLength} 个字符`;
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return '名称不能包含控制字符';
  return undefined;
}

export interface AssetAdminConfig<T> {
  load: () => Promise<T[]>;
  loadErrorMessage: (error: unknown) => string;
  saveErrorMessage: (error: unknown) => string;
  actionErrorMessage: (error: unknown) => string;
  invalidErrorCode: string;
  deleteResource: (resource: T) => Promise<unknown>;
  disableResource: (resource: T) => Promise<T>;
  enableResource: (resource: T) => Promise<T>;
  deletedMessage: (resource: T) => string;
  disabledMessage: (resource: T) => string;
  enabledMessage: (resource: T) => string;
}

type PickImageOptions = {
  validate: (file: File) => string | undefined;
  read: (file: File) => Promise<string>;
  /** 卡背/气泡主题在读取前就递增序列并复位读取状态；头像框先校验，失败时保留已选图。 */
  resetBeforeValidate?: boolean;
  clearImage?: () => void;
  measure?: (dataUrl: string) => AssetImageDims | undefined;
  measureErrorMessage?: string;
  onSelected: (dataUrl: string, dims: AssetImageDims | undefined) => void;
};

export function useAssetAdmin<T extends AssetResource, K extends string = 'edit'>(config: AssetAdminConfig<T>) {
  const [items, setItems] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [editor, setEditor] = useState<AssetEditor<T, K> | null>(null);
  const [nameError, setNameError] = useState('');
  const [imageError, setImageError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [pending, setPending] = useState<AssetPendingAction<T> | null>(null);
  const [busy, setBusy] = useState(false);
  const readingImage = useRef(false);
  const imageSequence = useRef(0);
  const writing = useRef(false);
  const loadSequence = useRef(0);
  const permissionEpoch = useRef(0);

  function refresh() {
    setRevision(value => value + 1);
  }

  function clearForbiddenData(error: unknown) {
    if (!(error instanceof HttpFailure) || error.status !== 403) return false;
    loadSequence.current++;
    permissionEpoch.current++;
    imageSequence.current++;
    readingImage.current = false;
    setItems(null);
    setEditor(null);
    setPending(null);
    setSaveError('');
    setLoadError(config.loadErrorMessage(error));
    setLoading(false);
    return true;
  }

  useEffect(() => {
    let active = true;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError('');
    void config.load().then(data => {
      if (!active || sequence !== loadSequence.current) return;
      setItems(data);
      setLoading(false);
    }, error => {
      if (!active || sequence !== loadSequence.current) return;
      if (clearForbiddenData(error)) return;
      setLoadError(config.loadErrorMessage(error));
      setLoading(false);
    });
    return () => { active = false; };
  }, [revision]);

  function openEditor(next: AssetEditor<T, K>, reset?: (editor: AssetEditor<T, K>) => void) {
    imageSequence.current++;
    readingImage.current = false;
    setEditor(next);
    setNameError('');
    setImageError('');
    setSaveError('');
    reset?.(next);
  }

  function openAction(next: AssetPendingAction<T>) {
    setPending(next);
  }

  async function pickImage(file: File | undefined, options: PickImageOptions) {
    if (!file) return;
    let sequence: number;
    if (options.resetBeforeValidate) {
      sequence = ++imageSequence.current;
      readingImage.current = false;
      const invalid = options.validate(file);
      if (invalid) {
        options.clearImage?.();
        setImageError(invalid);
        return;
      }
    } else {
      const invalid = options.validate(file);
      if (invalid) { setImageError(invalid); return; }
      sequence = ++imageSequence.current;
    }
    readingImage.current = true;
    setImageError('');
    try {
      const dataUrl = await options.read(file);
      if (options.measure) {
        if (sequence !== imageSequence.current) return;
        const dims = options.measure(dataUrl);
        if (!dims) {
          options.clearImage?.();
          setImageError(options.measureErrorMessage!);
          return;
        }
        options.onSelected(dataUrl, dims);
      } else if (sequence === imageSequence.current) {
        options.onSelected(dataUrl, undefined);
      }
    } catch (error) {
      if (sequence === imageSequence.current) {
        options.clearImage?.();
        setImageError(error instanceof Error ? error.message : '无法读取这张图片，请重新选择');
      }
    } finally {
      if (sequence === imageSequence.current) readingImage.current = false;
    }
  }

  async function runWrite(task: (epoch: number) => Promise<void>, onError?: (error: unknown) => void) {
    const epoch = permissionEpoch.current;
    writing.current = true;
    setBusy(true);
    try {
      await task(epoch);
    } catch (error) {
      if (epoch !== permissionEpoch.current) return;
      if (!clearForbiddenData(error)) {
        if (onError) onError(error);
        else notify(config.actionErrorMessage(error), 'error');
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function saveWrite(task: (epoch: number) => Promise<void>) {
    await runWrite(task, error => {
      const message = config.saveErrorMessage(error);
      if (error instanceof HttpFailure && error.code === config.invalidErrorCode) setSaveError(message);
      else notify(message, 'error');
    });
  }

  async function runAction() {
    if (!pending || writing.current) return;
    const action = pending;
    await runWrite(async epoch => {
      if (action.kind === 'delete') {
        await config.deleteResource(action.resource);
        if (epoch !== permissionEpoch.current) return;
        notify(config.deletedMessage(action.resource), 'success');
      } else {
        const updated = await config.disableResource(action.resource);
        if (epoch !== permissionEpoch.current) return;
        notify(config.disabledMessage(updated), 'success');
      }
      setPending(null);
      refresh();
    });
  }

  async function enable(resource: T) {
    if (writing.current) return;
    await runWrite(async epoch => {
      const updated = await config.enableResource(resource);
      if (epoch !== permissionEpoch.current) return;
      notify(config.enabledMessage(updated), 'success');
      refresh();
    });
  }

  return {
    items, loading, loadError, refresh,
    editor, setEditor, pending, setPending, busy,
    nameError, imageError, saveError, setNameError, setImageError, setSaveError,
    writing, readingImage, permissionEpoch,
    openEditor, openAction, pickImage, saveWrite, runAction, enable,
  };
}

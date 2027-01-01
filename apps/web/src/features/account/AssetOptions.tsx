import { useCopy } from '../../shared/i18n';
import type { ReactNode } from 'react';
import { HttpFailure } from '../../shared/network';
import { compactCatalogOrder } from '../../shared/ui/CompactControls';

export interface AssetOptionItem {
  id: string;
  name: string;
  disabled?: boolean;
}

export interface AssetSaveErrorMessages {
  codePrefix: string;
  network: string;
  disabled: string;
  notFound: string;
  fallback: string;
}

/** 素材保存失败的统一文案映射：按 `<codePrefix>-disabled` / `<codePrefix>-not-found` 返回对应提示。 */
export function createAssetSaveError(messages: AssetSaveErrorMessages): (error: unknown) => string {
  return error => {
    if (!(error instanceof HttpFailure)) return messages.network;
    if (error.code === `${messages.codePrefix}-disabled`) return messages.disabled;
    if (error.code === `${messages.codePrefix}-not-found`) return messages.notFound;
    return messages.fallback;
  };
}

/** 装扮选项的公共骨架：原生项 + 素材目录项、紧凑排序与空目录提示由配置决定。 */
export function AssetOptions<T extends AssetOptionItem>({
  items, selected, busy, onChoose, limit,
  prefix, groupLabel, nativeLabel, emptyText, previewAriaHidden, renderNativePreview, renderItemPreview,
}: {
  items: readonly T[];
  selected: string | null;
  busy: boolean;
  onChoose(next: string | null): void;
  limit?: number;
  prefix: string;
  groupLabel: string;
  nativeLabel: string;
  emptyText: string;
  previewAriaHidden?: boolean;
  renderNativePreview(previewSize: number): ReactNode;
  renderItemPreview(item: T, previewSize: number): ReactNode;
}) {
  const { look } = useCopy();
  const previewSize = limit === undefined ? 64 : 40;
  const ariaHidden = previewAriaHidden ? true : undefined;
  const choices = [
    {
      selected: selected === null,
      node: <button key="native" type="button" role="radio" aria-checked={selected === null} disabled={busy}
        className={`${prefix}-option`} onClick={() => onChoose(null)}>
        <span className={`${prefix}-option__preview`} aria-hidden={ariaHidden}>{renderNativePreview(previewSize)}</span>
        <span>{nativeLabel}</span>
        {selected === null && <small className={`${prefix}-option__badge`}>{look.on}</small>}
      </button>,
    },
    ...items.map(item => ({
      selected: selected === item.id,
      node: <button key={item.id} type="button" role="radio" aria-checked={selected === item.id}
        disabled={busy || item.disabled} className={`${prefix}-option`} onClick={() => onChoose(item.id)}>
        <span className={`${prefix}-option__preview`} aria-hidden={ariaHidden}>{renderItemPreview(item, previewSize)}</span>
        <span>{item.name}</span>
        {item.disabled
          ? <small className={`${prefix}-option__badge ${prefix}-option__badge--off`}>{look.disabled}</small>
          : selected === item.id && <small className={`${prefix}-option__badge`}>{look.on}</small>}
      </button>,
    })),
  ];
  const shown = limit === undefined ? choices : compactCatalogOrder(choices, choice => choice.selected, limit);
  return <>
    <div className={`${prefix}-options${limit === undefined ? '' : ` ${prefix}-options--compact`}`} role="radiogroup" aria-label={groupLabel}>
      {shown.map(choice => choice.node)}
    </div>
    {items.length === 0 && <p className="muted">{emptyText}</p>}
  </>;
}

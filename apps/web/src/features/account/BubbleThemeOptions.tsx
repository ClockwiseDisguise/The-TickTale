import { useCopy } from '../../shared/i18n';
import type { BubbleThemeDto } from '@ticktale/protocol';
import { bubbleThemePreviewStyle } from '../../shared/bubbleThemeStyle';
import { AssetOptions, createAssetSaveError } from './AssetOptions';

export const bubbleThemeSaveError = createAssetSaveError({
  codePrefix: 'bubble-theme',
  network: '气泡主题更换失败，请检查网络后重试。',
  disabled: '这个气泡主题已停用，请选择其他主题。',
  notFound: '这个气泡主题已不存在，请重新选择。',
  fallback: '气泡主题更换失败，请稍后重试。',
});

export function BubbleThemeOptions({ themes, selected, busy, onChoose, limit }: {
  themes: readonly BubbleThemeDto[]; selected: string | null; busy: boolean;
  onChoose(next: string | null): void; limit?: number;
}) {
  const { look } = useCopy();
  return <AssetOptions items={themes} selected={selected} busy={busy} onChoose={onChoose} limit={limit}
    prefix="bubble-theme" groupLabel={look.bubbles} nativeLabel={look.defaultBubble} emptyText={look.emptyBubbles}
    previewAriaHidden
    renderNativePreview={() => <span className="bubble-theme-option__native">{look.sample}</span>}
    renderItemPreview={theme => <span className="bubble-theme-option__bubble bubble-art" style={bubbleThemePreviewStyle(theme)}>
      <span className="bubble-art__text">{look.sample}</span>
    </span>} />;
}

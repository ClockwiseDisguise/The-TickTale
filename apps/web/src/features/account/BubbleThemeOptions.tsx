import type { BubbleThemeDto } from '@ticktale/protocol';
import { bubbleThemePreviewStyle } from '../../shared/bubbleThemeStyle';
import { AssetOptions, createAssetSaveError } from './AssetOptions';

/** 预览只露一行短句，避免长文本把选项撑成多行高。 */
const SAMPLE_TEXT = '今晚月色真美';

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
  return <AssetOptions items={themes} selected={selected} busy={busy} onChoose={onChoose} limit={limit}
    prefix="bubble-theme" groupLabel="气泡主题" nativeLabel="原生气泡" emptyText="管理员还没有上传可用的气泡主题。"
    previewAriaHidden
    renderNativePreview={() => <span className="bubble-theme-option__native">{SAMPLE_TEXT}</span>}
    renderItemPreview={theme => <span className="bubble-theme-option__bubble bubble-art" style={bubbleThemePreviewStyle(theme)}>
      <span className="bubble-art__text">{SAMPLE_TEXT}</span>
    </span>} />;
}

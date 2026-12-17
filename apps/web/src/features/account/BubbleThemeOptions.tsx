import type { BubbleThemeDto } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { bubbleThemePreviewStyle } from '../../shared/bubbleThemeStyle';
import { compactCatalogOrder } from '../../shared/ui/CompactControls';

/** 预览只露一行短句，避免长文本把选项撑成多行高。 */
const SAMPLE_TEXT = '今晚月色真美';

export function bubbleThemeSaveError(error: unknown): string {
  if (!(error instanceof HttpFailure)) return '气泡主题更换失败，请检查网络后重试。';
  if (error.code === 'bubble-theme-disabled') return '这个气泡主题已停用，请选择其他主题。';
  if (error.code === 'bubble-theme-not-found') return '这个气泡主题已不存在，请重新选择。';
  return '气泡主题更换失败，请稍后重试。';
}

export function BubbleThemeOptions({ themes, selected, busy, onChoose, limit }: {
  themes: readonly BubbleThemeDto[]; selected: string | null; busy: boolean;
  onChoose(next: string | null): void; limit?: number;
}) {
  const choices = [
    {
      selected: selected === null,
      node: <button key="native" type="button" role="radio" aria-checked={selected === null} disabled={busy}
        className="bubble-theme-option" onClick={() => onChoose(null)}>
        <span className="bubble-theme-option__preview" aria-hidden="true">
          <span className="bubble-theme-option__native">{SAMPLE_TEXT}</span>
        </span>
        <span>原生气泡</span>
        {selected === null && <small className="bubble-theme-option__badge">使用中</small>}
      </button>,
    },
    ...themes.map(theme => ({
      selected: selected === theme.id,
      node: <button key={theme.id} type="button" role="radio" aria-checked={selected === theme.id}
        disabled={busy || theme.disabled} className="bubble-theme-option" onClick={() => onChoose(theme.id)}>
        <span className="bubble-theme-option__preview" aria-hidden="true">
          <span className="bubble-theme-option__bubble bubble-art" style={bubbleThemePreviewStyle(theme)}>
            <span className="bubble-art__text">{SAMPLE_TEXT}</span>
          </span>
        </span>
        <span>{theme.name}</span>
        {theme.disabled
          ? <small className="bubble-theme-option__badge bubble-theme-option__badge--off">已停用</small>
          : selected === theme.id && <small className="bubble-theme-option__badge">使用中</small>}
      </button>,
    })),
  ];
  const shown = limit === undefined ? choices : compactCatalogOrder(choices, choice => choice.selected, limit);
  return <>
    <div className={`bubble-theme-options${limit === undefined ? '' : ' bubble-theme-options--compact'}`} role="radiogroup" aria-label="气泡主题">
      {shown.map(choice => choice.node)}
    </div>
    {themes.length === 0 && <p className="muted">管理员还没有上传可用的气泡主题。</p>}
  </>;
}
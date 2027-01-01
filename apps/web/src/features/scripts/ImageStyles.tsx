import { useCopy } from '../../shared/i18n';
import { Check, Columns2, Printer, Rows2, RotateCcw } from 'lucide-react';
import { defaultImageOptions, imageThemes, type ScriptImageOptions } from './scriptImageOptions';

export function ImageStyles({ options, update, hasJinxes }: {
  options: ScriptImageOptions; update(changes: Partial<ScriptImageOptions>): void; hasJinxes: boolean;
}) {
  const { t } = useCopy();
  return <div className="script-design__styles">
    <div className="script-design__themes" role="group" aria-label="图片主题">
      {(Object.keys(imageThemes) as ScriptImageOptions['theme'][]).map(id => {
        const theme = imageThemes[id];
        return <button type="button" key={id} aria-pressed={id === options.theme} onClick={() => update({ theme: id })}>
          <span className="script-design__sample" aria-hidden="true" style={{ backgroundColor: theme.paper, color: theme.title }}>
            {'frame' in theme ? <img alt="" src={theme.frame} /> : <Printer size={22} />}
          </span>
          <span>{theme.name}</span>
          {id === options.theme && <Check size={14} strokeWidth={3} aria-hidden="true" />}
        </button>;
      })}
    </div>
    <div className="script-design__segments" role="group" aria-label="角色排版">
      <button type="button" aria-pressed={options.columns === 2} onClick={() => update({ columns: 2 })}>
        <Columns2 size={16} aria-hidden="true" />双栏
      </button>
      <button type="button" aria-pressed={options.columns === 1} onClick={() => update({ columns: 1 })}>
        <Rows2 size={16} aria-hidden="true" />单栏大字
      </button>
    </div>
    <div className="script-design__checks">
      <label><input type="checkbox" checked={options.showNights} onChange={e => update({ showNights: e.target.checked })} />两侧夜序</label>
      <label title={hasJinxes ? undefined : '当前剧本没有相克规则'}>
        <input type="checkbox" disabled={!hasJinxes} checked={hasJinxes && options.showJinxes}
          onChange={e => update({ showJinxes: e.target.checked })} />{t('相克规则')}
      </label>
    </div>
    <label className="script-design__author">署名<input value={options.author} maxLength={20}
      placeholder="选填，印在标题下方" onChange={e => update({ author: e.target.value })} /></label>
    <button type="button" className="text-button" onClick={() => update({ ...defaultImageOptions, grouped: options.grouped })}>
      <RotateCcw size={14} aria-hidden="true" />重置样式
    </button>
  </div>;
}

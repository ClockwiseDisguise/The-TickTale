import { useCopy, getCopy } from '../../shared/i18n';
import { WIKI_SCRIPTS, type ScriptPreset } from '../../shared/roles/catalog';
import { ScriptFavoriteButton } from '../scripts/ScriptFavoriteButton';
import type { useScriptPreferences } from '../scripts/useScriptPreferences';

export type WikiFavorites = ReturnType<typeof useScriptPreferences>;
export const scriptKinds = { base: '基础剧本', official: '官方剧本', featured: '精选剧本' };
const groups = Object.entries(scriptKinds).map(([kind, title]) => ({
  title, scripts: WIKI_SCRIPTS.filter(script => script.kind === kind),
}));

export function FavoriteError({ favorites }: { favorites: WikiFavorites }) {
  const { t } = useCopy();
  return favorites.error ? <p className="wiki-script-error" role="status">
    {favorites.error}
    <button type="button" className="button button--secondary" onClick={favorites.retry}>{t('重试')}</button>
  </p> : null;
}

export function ScriptStar({ script, favorites }: { script: ScriptPreset; favorites: WikiFavorites }) {
  if (script.previewOnly || !favorites.ids) return null;
  return <ScriptFavoriteButton script={script} favorites={favorites} />;
}

export function ScriptWikiIndex({ favorites, onOpenScript }: {
  favorites: WikiFavorites; onOpenScript(id: string): void;
}) {
  const { t } = useCopy();
  return <>
    <FavoriteError favorites={favorites} />
    {groups.map(({ title, scripts }) => scripts.length > 0 && <section className="wiki-group" key={title}>
      <h2>{getCopy().label(title)}<span>{scripts.length}</span></h2>
      <div className="wiki-group__list">
        {scripts.map(script => <article className="wiki-role wiki-script" key={script.id}>
          <button type="button" className="wiki-script__preview" aria-label={`查看${script.name}的剧本详情`} onClick={() => onOpenScript(script.id)}>
            <span className="wiki-role__header">
              <img src={script.icon} alt="" width={46} height={46} />
              <span className="wiki-role__identity">
                <strong>{getCopy().english && script.originalName ? script.originalName : getCopy().scriptName(script.id, script.name)}</strong>
                <span className="wiki-role__tags">
                  {script.roles.length > 0 && <small className="wiki-role__badge">{script.minPlayers}–{script.maxPlayers} {t('人')}</small>}
                  {script.roles.length > 0 && <small className="wiki-role__script">{script.roles.length} {getCopy().english ? 'characters' : '个角色'}</small>}
                  {script.previewOnly && <small className="wiki-role__badge">{t('仅供预览')}</small>}
                </span>
              </span>
            </span>
            <span className="wiki-role__text">{getCopy().label(script.subtitle)}{script.editionNote}</span>
          </button>
          <ScriptStar script={script} favorites={favorites} />
        </article>)}
      </div>
    </section>)}
  </>;
}

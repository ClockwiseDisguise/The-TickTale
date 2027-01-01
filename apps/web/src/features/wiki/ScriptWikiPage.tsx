import { useCopy } from '../../shared/i18n';
import { ArrowLeft, ExternalLink, Home } from 'lucide-react';
import { lazy, Suspense, useMemo } from 'react';
import { roleById, type Role, type ScriptPreset } from '../../shared/roles/catalog';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { backView } from '../../shared/viewHistory';
import { ScriptImageExport } from '../scripts/ScriptImageExport';
import { ScriptJsonExport } from '../scripts/ScriptJsonExport';
import { FavoriteError, scriptKinds, ScriptStar, type WikiFavorites } from './ScriptWikiIndex';

const ScriptInfo = lazy(() => import('../game/room/ScriptInfo').then(module => ({ default: module.ScriptInfo })));

const uncataloguedRoles: Record<string, Pick<Role, 'name' | 'category'>> = {
  Insomniac: { name: '失眠者', category: 'townsfolk' },
  Senator: { name: '参议员', category: 'minion' },
  Mole: { name: '内奸', category: 'townsfolk' },
  Beekeeper: { name: '养蜂人', category: 'townsfolk' },
  Scholar: { name: '学者', category: 'townsfolk' },
  Hwisp: { name: '低语者', category: 'demon' },
};

function previewRole(id: string): Role | undefined {
  const role = roleById(id);
  if (role) return role;
  const preview = uncataloguedRoles[id];
  return preview && { id, ...preview, icon: '', text: '当前版本未收录此角色。' };
}

export function ScriptWikiPage({ script, favorites, onOpenRole, onBack, onHome }: {
  script: ScriptPreset; favorites: WikiFavorites; onOpenRole(id: string): void; onBack(): void; onHome?(): void;
}) {
  const { t, label, scriptName, english } = useCopy();
  const roles = useMemo(() => script.roles.map(previewRole).filter(role => role !== undefined), [script]);
  const missing = script.previewOnly ? roles.filter(role => !roleById(role.id)).map(role => role.name) : [];
  function goBack() {
    backView(onBack);
  }
  return <main className="account-main wiki-page wiki-role-page wiki-script-page">
    <div className="wiki-role-nav">
      <button type="button" className="back-link" onClick={goBack}><ArrowLeft size={16} />{t('返回上一页')}</button>
      {onHome && <button type="button" className="back-link" onClick={onHome}><Home size={16} />{t('返回大厅')}</button>}
    </div>
    <header className="wiki-role-hero">
      <img src={script.icon} alt="" width={76} height={76} />
      <div className="wiki-role-hero__body">
        <p className="wiki-role-meta">
          {label(scriptKinds[script.kind])}
          {!english && script.originalName && ` · ${script.originalName}`}
          {roles.length > 0 && (english ? ` · ${script.minPlayers}–${script.maxPlayers} players` : ` · ${script.minPlayers}–${script.maxPlayers} 人`)}
          {script.previewOnly && ' · 仅供预览'}
        </p>
        <div className="wiki-script-title">
          <h1>{english && script.originalName ? script.originalName : scriptName(script.id, script.name)}</h1>
          <ScriptStar script={script} favorites={favorites} />
          {!script.previewOnly && <ScriptJsonExport script={script} />}
          {!script.previewOnly && <ScriptImageExport script={script} />}
        </div>
        <p className="wiki-role-ability">{label(script.subtitle)}</p>
        {missing.length > 0 && <p className="wiki-article__note">当前版本暂不支持{missing.join('、')}，仅供预览。</p>}
        {script.source && <a className="wiki-section-source" href={script.source} target="_blank" rel="noopener noreferrer">{t('查看剧本来源')}<ExternalLink size={13} aria-hidden="true" /></a>}
      </div>
    </header>
    {!script.previewOnly && <FavoriteError favorites={favorites} />}
    {roles.length > 0 && <Suspense fallback={<LoadingDots label="正在读取角色和行动顺序…" />}>
      <ScriptInfo snapshot={{ script, roles }} onOpenRole={onOpenRole} />
    </Suspense>}
  </main>;
}

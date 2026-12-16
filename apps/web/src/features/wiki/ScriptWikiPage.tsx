import { ArrowLeft, ExternalLink, Home } from 'lucide-react';
import { lazy, Suspense, useMemo } from 'react';
import { roleById, type Role, type ScriptPreset } from '../../shared/roles/catalog';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { hasPreviousView } from '../../shared/viewHistory';
import { FavoriteError, scriptKinds, ScriptStar, type WikiFavorites } from './ScriptWikiIndex';

const ScriptInfo = lazy(() => import('../game/room/ScriptInfo').then(module => ({ default: module.ScriptInfo })));

function previewRole(id: string): Role | undefined {
  return roleById(id) ?? (id === 'Amnesiac'
    ? { id, name: '失忆者', category: 'townsfolk', text: '当前版本未收录此角色。', icon: '' }
    : undefined);
}

export function ScriptWikiPage({ script, favorites, onOpenRole, onBack, onHome }: {
  script: ScriptPreset; favorites: WikiFavorites; onOpenRole(id: string): void; onBack(): void; onHome?(): void;
}) {
  const roles = useMemo(() => script.roles.map(previewRole).filter(role => role !== undefined), [script]);
  function goBack() {
    if (hasPreviousView()) history.back();
    else onBack();
  }
  return <main className="account-main wiki-page wiki-role-page wiki-script-page">
    <div className="wiki-role-nav">
      <button type="button" className="back-link" onClick={goBack}><ArrowLeft size={16} />返回上一页</button>
      {onHome && <button type="button" className="back-link" onClick={onHome}><Home size={16} />返回大厅</button>}
    </div>
    <header className="wiki-role-hero">
      <img src={script.icon} alt="" width={76} height={76} />
      <div className="wiki-role-hero__body">
        <p className="wiki-role-meta">
          {scriptKinds[script.kind]}
          {roles.length > 0 && ` · ${script.minPlayers}–${script.maxPlayers} 人`}
          {script.previewOnly && ' · 仅供预览'}
        </p>
        <div className="wiki-script-title">
          <h1>{script.name}</h1>
          <ScriptStar script={script} favorites={favorites} />
        </div>
        <p className="wiki-role-ability">{script.subtitle}</p>
        {script.previewNote && <p className="wiki-article__note">{script.previewNote}</p>}
        {script.source && <a className="wiki-section-source" href={script.source} target="_blank" rel="noopener noreferrer">查看剧本来源<ExternalLink size={13} aria-hidden="true" /></a>}
      </div>
    </header>
    {!script.previewOnly && <FavoriteError favorites={favorites} />}
    {roles.length > 0 && <Suspense fallback={<LoadingDots label="正在读取角色和行动顺序…" />}>
      <ScriptInfo snapshot={{ script, roles }} onOpenRole={onOpenRole} />
    </Suspense>}
  </main>;
}

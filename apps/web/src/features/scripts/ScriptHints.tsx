import { useMemo } from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { scriptFeasibility } from '@ticktale/core';
import { workshopRegistry, type WorkshopRole } from './roles';

export function ScriptHints({ roles, minPlayers, maxPlayers, unavailable }: {
  roles: readonly string[]; minPlayers: number; maxPlayers: number; unavailable: readonly WorkshopRole[];
}) {
  const feasibility = useMemo(() => (roles.length && !unavailable.length
    ? scriptFeasibility({ roles, minPlayers, maxPlayers }, workshopRegistry) : null),
  [roles, minPlayers, maxPlayers, unavailable.length]);
  const blocked = feasibility?.players.filter(entry => !entry.playable) ?? [];
  const gaps = feasibility?.requirementGaps ?? [];
  return <section className="script-hints" aria-label="开局提示">
    <h3>开局提示</h3>
    {unavailable.length > 0 ? <p className="script-hints__blocked" role="status">
      <strong>暂不可选用</strong>剧本含当前构建未注册的角色（{unavailable.map(role => role.name).join('、')}），移除后才能在房间中选用。
    </p> : !feasibility ? <p className="muted">选择角色后，这里会显示每个人数能否开局。</p> : <>
      <ol className="script-hints__counts">
        {feasibility.players.map(entry => <li key={entry.players} className={entry.playable ? 'is-playable' : 'is-blocked'}
          title={entry.playable ? `${entry.players} 人可开局，可落座 ${entry.roles.length} 个角色` : `${entry.players} 人：${entry.reason}`}>
          <span>{entry.players} 人</span>{entry.playable ? <CircleCheck size={14} aria-hidden="true" /> : <CircleAlert size={14} aria-hidden="true" />}
          <span className="sr-only">{entry.playable ? '可开局' : `不可开局：${entry.reason}`}</span>
        </li>)}
      </ol>
      {blocked.length > 0 && <ul className="script-hints__list">
        {blocked.map(entry => <li key={entry.players}><strong>{entry.players} 人</strong>{entry.reason}</li>)}
      </ul>}
      {gaps.length > 0 && <ul className="script-hints__list script-hints__list--gap">
        {gaps.map(gap => <li key={`${gap.role}:${gap.requirement}`}>{gap.prompt}</li>)}
      </ul>}
      {blocked.length === 0 && gaps.length === 0 && <p className="script-hints__ok">5–15 人均可开局，也没有缺失的角色需求。</p>}
    </>}
    <p className="script-hints__note">提示不影响保存；能否开局仍由房间准备阶段校验。</p>
  </section>;
}

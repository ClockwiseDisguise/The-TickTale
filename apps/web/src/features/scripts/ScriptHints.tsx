import { useEffect, useMemo, useState } from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { scriptFeasibility } from '@ticktale/core';
import { workshopRegistry, type WorkshopRole } from './roles';
import { limitedBluffCounts } from './bluffHints';

function formatPlayerRanges(counts: readonly number[]): string {
  if (!counts.length) return '';
  const ranges: string[] = [];
  let start = counts[0]!;
  let prev = start;
  for (let i = 1; i < counts.length; i++) {
    const cur = counts[i]!;
    if (cur === prev + 1) {
      prev = cur;
    } else {
      ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = prev = cur;
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}–${prev}`);
  return `${ranges.join('、')} 人`;
}

export function ScriptHints({ roles, minPlayers, maxPlayers, unavailable }: {
  roles: readonly string[]; minPlayers: number; maxPlayers: number; unavailable: readonly WorkshopRole[];
}) {
  const [inspected, setInspected] = useState<number | null>(null);
  const feasibility = useMemo(() => (roles.length && !unavailable.length
    ? scriptFeasibility({ roles, minPlayers, maxPlayers }, workshopRegistry) : null),
  [roles, minPlayers, maxPlayers, unavailable.length]);

  useEffect(() => {
    if (inspected === null) return;
    if (!feasibility?.players.some(entry => entry.players === inspected)) setInspected(null);
  }, [feasibility, inspected]);

  const playable = feasibility?.players.filter(entry => entry.playable) ?? [];
  const blocked = feasibility?.players.filter(entry => !entry.playable) ?? [];
  const gaps = feasibility?.requirementGaps ?? [];
  const limited = limitedBluffCounts(roles, playable);
  const inspectedEntry = inspected !== null ? feasibility?.players.find(entry => entry.players === inspected) ?? null : null;

  return <section className="script-hints" aria-label="开局提示">
    <h3>开局提示</h3>
    {unavailable.length > 0 ? <p className="script-hints__blocked" role="status">
      <strong>暂不可选用</strong>剧本含当前构建未注册的角色（{unavailable.map(role => role.name).join('、')}），移除后才能在房间中选用。
    </p> : !feasibility ? <p className="muted">选择角色后，这里会显示每个人数能否开局。</p> : <>
      <ol className="script-hints__counts">
        {feasibility.players.map(entry => {
          const active = inspected === entry.players;
          return <li key={entry.players}>
            <button
              type="button"
              className={`script-hints__pill ${entry.playable ? 'is-playable' : 'is-blocked'}${active ? ' is-active' : ''}`}
              aria-pressed={active}
              title={entry.playable ? `${entry.players} 人可开局，可落座 ${entry.roles.length} 个角色` : `${entry.players} 人：${entry.reason}`}
              onClick={() => setInspected(cur => (cur === entry.players ? null : entry.players))}
            >
              <span>{entry.players} 人</span>
              {entry.playable ? <CircleCheck size={13} aria-hidden="true" /> : <CircleAlert size={13} aria-hidden="true" />}
              <span className="sr-only">{entry.playable ? '可开局' : `不可开局：${entry.reason}`}</span>
            </button>
          </li>;
        })}
      </ol>

      {blocked.length === 0 && gaps.length === 0 ? (
        <p className="script-hints__ok">{formatPlayerRanges(playable.map(e => e.players))}均可开局，无缺失角色依赖。</p>
      ) : (
        <p className="script-hints__summary">
          {playable.length > 0
            ? `${formatPlayerRanges(playable.map(e => e.players))}可开局；点击红标人数查看具体缺口。`
            : `当前 ${formatPlayerRanges(blocked.map(e => e.players))}均未就绪，点击上方人数查看缺口。`}
        </p>
      )}

      {limited.length > 0 && <p className="script-hints__summary">
        按标准配比，{formatPlayerRanges(limited)}可能凑不齐 3 个伪装。可补充镇民或外来者，开局时有几个发几个，没有则跳过。
      </p>}
      {inspectedEntry && (
        <p className={`script-hints__detail ${inspectedEntry.playable ? 'is-playable' : 'is-blocked'}`} role="status">
          <strong>{inspectedEntry.players} 人</strong>
          {inspectedEntry.playable
            ? `可正常开局（可落座 ${inspectedEntry.roles.length} 个角色）。`
            : inspectedEntry.reason}
        </p>
      )}

      {gaps.length > 0 && <ul className="script-hints__list script-hints__list--gap">
        {gaps.map(gap => <li key={`${gap.role}:${gap.requirement}`}>{gap.prompt}</li>)}
      </ul>}
    </>}
    <p className="script-hints__note">提示不影响保存，能否开局只由房间准备阶段校验。</p>
  </section>;
}

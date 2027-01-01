import { useCopy } from '../../shared/i18n';
import { useState } from 'react';
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, Hand } from 'lucide-react';
import { baseSetupComposition, SETUP_TEAMS, type ScriptFeasibility, type ScriptFeasibilityPlayerCount, type SetupTeam } from '@ticktale/core';
import { CATEGORY_NAMES, workshopRole, type WorkshopRole } from './roles';

export function playableRange(feasibility: ScriptFeasibility | null) {
  const counts = feasibility?.players.filter(entry => entry.playable).map(entry => entry.players) ?? [];
  return playerCountLabel(counts);
}

export function playerCountLabel(counts: readonly number[]) {
  const ranges: string[] = [];
  for (let i = 0; i < counts.length; i++) {
    const start = counts[i];
    while (i + 1 < counts.length && counts[i + 1] === counts[i]! + 1) i++;
    ranges.push(start === counts[i] ? String(start) : `${start}–${counts[i]}`);
  }
  return ranges.length ? ranges.join('、') + ' 人' : '';
}

type PickTeam = (team: SetupTeam) => void;

function BaseComposition({ players }: { players: number }) {
  const base = baseSetupComposition(players);
  if (!base) return null;
  return <div className="script-hints__base">
    <span>{players} 人基础配比</span>
    <dl>{SETUP_TEAMS.map(team => <div key={team} data-category={team}>
      <dt>{CATEGORY_NAMES[team]}</dt><dd>{base[team]}</dd>
    </div>)}</dl>
  </div>;
}

function CountDetail({ entry, onPick }: { entry: ScriptFeasibilityPlayerCount; onPick: PickTeam }) {
  const candidates = entry.roles.map(workshopRole);
  return <div className="script-hints__detail">
    <strong>{entry.players} 人局 · {entry.playable ? '配比可行' : entry.manualOnly ? '手动配角' : '角色缺口'}</strong>
    {entry.playable ? <details className="script-hints__candidates">
      <summary>查看候选角色（{candidates.length} 种）</summary>
      {SETUP_TEAMS.map(team => {
        const names = candidates.filter(role => role.category === team).map(role => role.name);
        return names.length > 0 && <p key={team} data-category={team}><strong>{CATEGORY_NAMES[team]}</strong>{names.join('、')}</p>;
      })}
    </details>
      : entry.shortages?.length ? <ul>{entry.shortages.map(({ team, available, required }) =>
        <li key={team}>
          <div><span>{CATEGORY_NAMES[team]}角色不足</span><small>可分配 {available} 名，至少还缺 {required - available} 名</small></div>
          <button type="button" className="text-button" onClick={() => onPick(team)}>补选{CATEGORY_NAMES[team]}<ChevronRight size={15} /></button>
        </li>)}</ul>
      : !entry.manualOnly && <p>{entry.reason}</p>}
    <BaseComposition players={entry.players} />
  </div>;
}

export function ScriptHints({ feasibility, minPlayers, unavailable, onPick }: {
  feasibility: ScriptFeasibility | null; minPlayers: number | null; unavailable: readonly WorkshopRole[]; onPick: PickTeam;
}) {
  const { t } = useCopy();
  const [inspected, setInspected] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  const limit = feasibility?.playerLimit;
  const counts = feasibility?.players.filter(entry => minPlayers !== null && entry.players >= minPlayers) ?? [];
  const ceiling = limit ?? minPlayers;
  const more = ceiling !== null && counts.some(row => row.players > ceiling);
  const showMore = expanded || (inspected !== undefined && ceiling !== null && inspected > ceiling);
  const visible = counts.filter(row => showMore || ceiling === null || row.players <= ceiling);
  const current = visible.find(row => row.players === inspected) ?? visible.find(row => !row.playable) ?? visible.at(-1);
  const range = playableRange(feasibility);
  const gaps = feasibility?.requirementGaps ?? [];

  return <section className="script-hints" aria-label="开局提示">
    <h3>开局提示</h3>
    {unavailable.length > 0 ? <p className="script-hints__blocked" role="status">
      <strong>暂不可选用</strong>请先移除{unavailable.map(role => '「' + role.name + '」').join('、')}。
    </p> : minPlayers === null ? <p>最少人数可填 5–15 人。</p>
      : !current ? <>
        <BaseComposition players={minPlayers} />
        <button type="button" className="button button--secondary" onClick={() => onPick('townsfolk')}>从镇民开始选角</button>
      </> : <>
        {range && <p className="script-hints__summary" role="status">{range}可配</p>}
        {gaps.length > 0 && <div className="script-hints__blocked">
          <strong>以下角色缺少候选身份</strong>
          <ul>{gaps.map(gap => <li key={gap.role + ':' + gap.requirement}>{gap.prompt}</li>)}</ul>
        </div>}
        <div className="script-hints__options">
          <ol className="script-hints__counts" aria-label="按人数查看配比">
            {visible.map(entry => {
              const Icon = entry.playable ? CircleCheck : entry.manualOnly ? Hand : CircleAlert;
              const label = entry.playable ? '可配' : entry.manualOnly ? '需手动核对' : '配比未就绪';
              return <li key={entry.players}>
                <button type="button" className={'script-hints__pill ' + (entry.playable ? 'is-playable' : entry.manualOnly ? 'is-manual' : 'is-blocked')}
                  aria-pressed={current === entry} aria-label={entry.players + ' 人' + label}
                  onClick={() => setInspected(entry.players)}>
                  <span>{entry.players} {t('人')}</span><Icon size={14} aria-hidden="true" />
                </button>
              </li>;
            })}
          </ol>
          {more && <button type="button" className="text-button script-hints__more" aria-expanded={showMore}
            onClick={() => {
              if (showMore && ceiling !== null && current.players > ceiling) setInspected(undefined);
              setExpanded(!showMore);
            }}>{showMore ? '收起更多人数' : '试算更多人数'}<ChevronDown size={15} /></button>}
        </div>
        <CountDetail entry={current} onPick={team => { setInspected(current.players); onPick(team); }} />
      </>}
  </section>;
}

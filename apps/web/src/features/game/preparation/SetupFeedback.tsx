import { Check } from 'lucide-react';
import { CATEGORY_NAMES, roleById } from '../../../shared/roles/catalog';
import type { Category, RoomSnapshot } from '../model';
import { playerName } from '../text/playerName';

export const readyToDistribute = (snapshot: RoomSnapshot) => snapshot.phase === 'setup' && !snapshot.rolesDealt
  && !!snapshot.script && !!snapshot.scriptId
  && snapshot.checklist.length > 0 && snapshot.checklist.every(item => item.done);

export function AllocationCounts({ snapshot }: { snapshot: RoomSnapshot }) {
  const distribution = snapshot.distribution;
  if (!distribution || !snapshot.scriptId) return null;
  return <div className="allocation-counts" aria-label="角色配比">{(Object.keys(CATEGORY_NAMES) as Category[]).map(category => {
    const current = distribution.current[category]; const target = distribution.target?.[category];
    return <span key={category} className={target === current ? 'is-valid' : target !== undefined && current > target ? 'is-invalid' : ''}>
      {CATEGORY_NAMES[category]}<strong>{current}<small> / {target ?? '—'}</small></strong>{current === target && <Check size={12} />}
    </span>;
  })}</div>;
}

function describeIssue(issue: NonNullable<RoomSnapshot['setupIssues']>[number], snapshot: RoomSnapshot) {
  const role = roleById(issue.role)?.name ?? '角色';
  const seat = issue.seat ? `${playerName(issue.seat, snapshot.seats.find(seat => seat.number === issue.seat)?.name)} · ` : '';
  if (issue.code === 'team-count-mismatch' && issue.team && issue.team in CATEGORY_NAMES) return `${CATEGORY_NAMES[issue.team as Category]}需要 ${issue.expected} 名，当前 ${issue.actual} 名`;
  if (issue.code === 'duplicate-role') return `${role}重复预设，请为每个座位选择不同角色`;
  if (issue.code === 'setup-choice-required' || issue.code === 'invalid-setup-choice' || issue.code === 'unsatisfiable-setup-requirement') return `${seat}${role}的设置选项尚未完成，请重新选择`;
  if (issue.code === 'unknown-role' || issue.code === 'role-not-in-script') return `${seat}${role}不在当前可用剧本中，请更换`;
  if (issue.code === 'invalid-composition') return '设置能力与当前人数不兼容，请调整角色配置';
  return `${seat}角色配置不符合剧本规则，请调整预设与设置选项`;
}

export function SetupIssues({ snapshot }: { snapshot: RoomSnapshot }) {
  const issues = [...new Set(snapshot.setupIssues?.map(issue => describeIssue(issue, snapshot)) ?? [])];
  const pending = snapshot.setupChoices.filter(choice => !choice.value);
  if (!issues.length && !pending.length) return null;
  return <div className="game-callout game-callout--warning" role="status"><div>
    {issues.map(text => <p key={text}>{text}</p>)}
    {pending.map(choice => <p key={`${choice.seat}:${choice.id}`}>{playerName(choice.seat, snapshot.seats.find(seat => seat.number === choice.seat)?.name)} · {choice.prompt}：尚未选择</p>)}
  </div></div>;
}

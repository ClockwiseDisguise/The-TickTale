import { Check } from 'lucide-react';
import { CATEGORY_NAMES, roleById } from '../../../shared/roles/catalog';
import { guestAiRestricted, isStoryteller, type Category, type RoomSnapshot } from '../model';
import { playerName } from '../text/playerName';
import { setupBluffWarning } from '../../scripts/bluffHints';

const mustClearAi = (snapshot: RoomSnapshot) => guestAiRestricted(snapshot) && snapshot.roomMembers.some(member => member.aiControlled);
export const readyToDistribute = (snapshot: RoomSnapshot) => snapshot.phase === 'setup' && !snapshot.rolesDealt && !mustClearAi(snapshot)
  && !!snapshot.script && !!snapshot.scriptId
  && snapshot.checklist.length > 0 && snapshot.checklist.every(item => item.done);

export function AllocationCounts({ snapshot }: { snapshot: RoomSnapshot }) {
  const hasScript = !!snapshot.scriptId;
  const counts: Record<Category, number> = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  if (hasScript) {
    if (snapshot.distribution) {
      Object.assign(counts, snapshot.distribution.current);
    } else if (isStoryteller(snapshot)) {
      for (const secret of snapshot.secretSeats) {
        const category = roleById(secret.trueRole ?? secret.presetRole)?.category;
        if (category && category in counts) counts[category]++;
      }
    }
  }
  const targetMap = hasScript ? snapshot.distribution?.target : undefined;
  return <div className="allocation-counts" aria-label="角色配比">{(Object.keys(CATEGORY_NAMES) as Category[]).map(category => {
    const current = counts[category];
    const target = targetMap?.[category];
    const state = hasScript && target === current ? 'is-valid' : hasScript && target !== undefined && current > target ? 'is-invalid' : '';
    return <span key={category} className={`allocation-counts__item--${category}${state ? ` ${state}` : ''}`}>
      <span className={`game-text game-text--${category}`}>{CATEGORY_NAMES[category]}</span>
      {hasScript
        ? <><strong>{current}{target !== undefined && <small> / {target}</small>}</strong>{target !== undefined && current === target && <Check size={12} />}</>
        : <strong>-<small> / -</small></strong>}
    </span>;
  })}</div>;
}

function describeIssue(issue: NonNullable<RoomSnapshot['setupIssues']>[number], snapshot: RoomSnapshot) {
  const role = roleById(issue.role)?.name ?? '角色';
  const seat = issue.seat ? `${playerName(issue.seat, snapshot.seats.find(seat => seat.number === issue.seat)?.name)} · ` : '';
  if (issue.code === 'team-count-mismatch' && issue.team && issue.team in CATEGORY_NAMES) return `${CATEGORY_NAMES[issue.team as Category]}需要 ${issue.expected} 名，当前 ${issue.actual} 名`;
  if (issue.code === 'duplicate-role') return `${role}已达到人数上限，请更换角色`;
  if (issue.code === 'missing-extra-role' && issue.role && isStoryteller(snapshot)) {
    const id = snapshot.seats.find(item => item.number === issue.seat)?.id;
    const owner = roleById(snapshot.secretSeats.find(item => item.id === id)?.presetRole)?.name;
    const remedy = snapshot.script?.roles.includes(issue.role)
      ? `请为另一名玩家预设${role}` : `请先将${role}加入剧本，再为另一名玩家预设该角色`;
    return `${seat}${owner ?? '本局'}需要${role}在场。${remedy}。`;
  }
  if (issue.code === 'setup-interaction-conflict' && isStoryteller(snapshot)) return issue.message;
  if (issue.code === 'setup-choice-required' || issue.code === 'invalid-setup-choice' || issue.code === 'unsatisfiable-setup-requirement') return `${seat}${role}的设置选项尚未完成，请重新选择`;
  if (issue.code === 'unknown-role' || issue.code === 'role-not-in-script') return `${seat}${role}不在当前可用剧本中，请更换`;
  if (issue.code === 'invalid-composition') return '设置能力与当前人数不兼容，请调整角色配置';
  return `${seat}角色配置不符合剧本规则，请调整预设与设置选项`;
}

export function SetupIssues({ snapshot }: { snapshot: RoomSnapshot }) {
  const issues = [...new Set(snapshot.setupIssues?.map(issue => describeIssue(issue, snapshot)) ?? [])];
  const pending = snapshot.setupChoices.filter(choice => !choice.value);
  const missing: string[] = [];
  if (mustClearAi(snapshot)) missing.push('游客主持真人局，请先在房间成员中清除 AI 玩家。');
  if (!snapshot.scriptId) {
    missing.push('尚未选择剧本');
  } else {
    const emptySeats = snapshot.seats.filter(seat => !seat.playerId).length;
    if (emptySeats > 0) missing.push(`尚有 ${emptySeats} 个空座位`);
    if (isStoryteller(snapshot)) {
      const unsetSeats = snapshot.seats.filter(seat => !snapshot.secretSeats.find(secret => secret.id === seat.id)?.presetRole).length;
      if (unsetSeats > 0) missing.push(`尚有 ${unsetSeats} 个座位未预设角色`);
      else if (snapshot.script && !issues.length) {
        const warning = setupBluffWarning(snapshot.script.roles, snapshot.secretSeats.flatMap(seat => seat.presetRole ?? []));
        if (warning) issues.push(warning);
      }
    }
  }
  if (!issues.length && !pending.length && !missing.length) return null;
  return <div className="game-callout game-callout--warning" role="status"><div>
    {missing.map(text => <p key={text}>{text}</p>)}
    {issues.map(text => <p key={text}>{text}</p>)}
    {pending.map(choice => <p key={`${choice.seat}:${choice.id}`}>{playerName(choice.seat, snapshot.seats.find(seat => seat.number === choice.seat)?.name)} · {choice.prompt}：尚未选择</p>)}
  </div></div>;
}

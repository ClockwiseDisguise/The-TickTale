import { useCopy, getCopy } from '../../../shared/i18n';
import { Check } from 'lucide-react';
import { CATEGORY_NAMES, roleById } from '../../../shared/roles/catalog';
import { playerRange } from '../../scripts/roles';
import { guestAiRestricted, isStoryteller, type Category, type RoomSnapshot } from '../model';
import { playerName } from '../text/playerName';
import { regularSeats } from '../table-extras/table';

const mustClearAi = (snapshot: RoomSnapshot) => guestAiRestricted(snapshot) && snapshot.roomMembers.some(member => member.aiControlled);
export const readyToDistribute = (snapshot: RoomSnapshot) => snapshot.phase === 'setup' && !snapshot.rolesDealt && !mustClearAi(snapshot)
  && !!snapshot.script && !!snapshot.scriptId
  && snapshot.checklist.length > 0 && snapshot.checklist.every(item => item.done);

export function AllocationCounts({ snapshot, pool, target }: { snapshot: RoomSnapshot; pool?: string[]; target?: Record<Category, number> | null }) {
  const { t } = useCopy();
  const hasScript = !!snapshot.scriptId;
  const counts: Record<Category, number> = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  if (hasScript) {
    if (pool) {
      for (const id of pool) {
        const category = roleById(id)?.category;
        if (category) counts[category]++;
      }
    } else if (snapshot.distribution) {
      Object.assign(counts, snapshot.distribution.current);
    } else if (isStoryteller(snapshot)) {
      for (const secret of snapshot.secretSeats) {
        const category = roleById(secret.trueRole ?? secret.presetRole)?.category;
        if (category && category in counts) counts[category]++;
      }
    }
  }
  const targetMap = pool ? target : hasScript ? snapshot.distribution?.target : undefined;
  return <div className="allocation-counts" aria-label={t('角色配比')}>{(Object.keys(CATEGORY_NAMES) as Category[]).map(category => {
    const current = counts[category];
    const target = targetMap?.[category];
    const state = hasScript && target === current ? 'is-valid' : hasScript && target !== undefined && current > target ? 'is-invalid' : '';
    return <span key={category} className={`allocation-counts__item--${category}${state ? ` ${state}` : ''}`}>
      <span className={`game-text game-text--${category}`}>{getCopy().label(CATEGORY_NAMES[category])}</span>
      {hasScript
        ? <><strong>{current}{target !== undefined && <small> / {target}</small>}</strong>{target !== undefined && current === target && <Check size={12} />}</>
        : <strong>-<small> / -</small></strong>}
    </span>;
  })}</div>;
}

function describeIssue(issue: NonNullable<RoomSnapshot['setupIssues']>[number], snapshot: RoomSnapshot) {
  const role = roleById(issue.role)?.name ?? getCopy().t('角色');
  const seat = issue.seat ? `${playerName(issue.seat, snapshot.seats.find(seat => seat.number === issue.seat)?.name)} · ` : '';
  if (issue.code === 'team-count-mismatch') {
    if (issue.team && issue.team in CATEGORY_NAMES && issue.expected != null && issue.actual != null) {
      return `${CATEGORY_NAMES[issue.team as Category]}需要 ${issue.expected} 名，当前 ${issue.actual} 名`;
    }
    return '当前角色配比无法开局，请核对会改变各类角色人数的能力和开局选项。';
  }
  if (issue.code === 'duplicate-role') return `${seat}${role}已达到人数上限，请更换角色。`;
  if (issue.code === 'demon-neighbor-required') return `${seat}${role}必须与恶魔相邻，请调整座位或更换预设角色。`;
  if (issue.code === 'seat-topology') return `${seat}所有爪牙和恶魔必须连坐，${role}的两侧都要有邪恶角色。`;
  if (issue.code === 'majority-role-required') return `军团人数必须过半，本局至少需要 ${Math.floor(regularSeats(snapshot).length / 2) + 1} 名军团。`;
  if (issue.code === 'replacement-role-required') return '军团以外的座位只能预设镇民或外来者，请替换其他恶魔和爪牙。';
  if (issue.code === 'conflicting-setup-rules') return '多个角色的开局配比规则冲突，请更换其中一个角色。';
  if (issue.code === 'missing-extra-role' && issue.role && isStoryteller(snapshot)) {
    const id = snapshot.seats.find(item => item.number === issue.seat)?.id;
    const owner = roleById(snapshot.secretSeats.find(item => item.id === id)?.presetRole)?.name;
    const remedy = snapshot.script?.roles.includes(issue.role)
      ? `请为另一名玩家预设${role}` : `请先将${role}加入剧本，再为另一名玩家预设该角色`;
    return `${seat}${owner ?? '本局'}需要${role}在场。${remedy}。`;
  }
  if (issue.code === 'setup-interaction-conflict' && isStoryteller(snapshot)) return issue.message;
  if (issue.code === 'unsatisfiable-setup-requirement') return `${seat}${role}没有可用的开局选项，请更换预设角色或调整剧本。`;
  if (issue.code === 'setup-choice-required') return `${seat}请完成${role}的开局选择。`;
  if (issue.code === 'invalid-setup-choice') return `${seat}${role}的开局选择已失效，请重新选择。`;
  if (issue.code === 'unknown-role' || issue.code === 'role-not-in-script') return `${seat}${role}不在当前可用剧本中，请更换`;
  if (issue.code === 'unsupported-role-team' || issue.code === 'invalid-character-contract') return `${seat}${role}不能作为开局身份，请更换角色。`;
  if (issue.code === 'invalid-composition') return '当前人数无法满足所选角色的开局配比，请调整人数或更换影响配比的角色。';
  if (issue.code === 'invalid-script') return '剧本的角色列表或人数范围无效，请编辑或更换剧本。';
  if (issue.code === 'invalid-seat' || issue.code === 'duplicate-seat') return `${seat}座位编号无效或重复，请重新排座。`;
  if (issue.code === 'unsupported-player-count') return '开局需要 5–15 名玩家，请调整座位人数。';
  return `${seat}无法分发角色，请核对座位人数、角色配比和开局选项。`;
}

function seatCountHint(snapshot: RoomSnapshot) {
  const { script } = snapshot;
  if (!script) return;
  const { minPlayers, maxPlayers, name } = script;
  const count = regularSeats(snapshot).length;
  if (count >= minPlayers && count <= maxPlayers) return;
  const change = count < minPlayers ? `增加 ${minPlayers - count}` : `减少 ${count - maxPlayers}`;
  return `《${name}》需要 ${playerRange(minPlayers, maxPlayers)}，当前 ${count} 人。请${change} 个座位或更换剧本。`;
}

export function SetupIssues({ snapshot, seatsDirty = false }: { snapshot: RoomSnapshot; seatsDirty?: boolean }) {
  const { t } = useCopy();
  // 改人数会重新计算配比，先提示确认人数，避免按旧座位数指导选角。
  const countHint = seatsDirty ? '座位人数尚未生效，请在人数框旁点击「确认」或「取消」。' : seatCountHint(snapshot);
  if (countHint) return <div className="game-callout game-callout--warning" role="status"><p>{countHint}</p></div>;
  const pending = snapshot.setupChoices.filter(choice => !choice.optional && !choice.value && choice.candidates.length > 0);
  const issues = [...new Set(snapshot.setupIssues
    ?.filter(issue => issue.code !== 'setup-choice-required' || !pending.some(choice => choice.seat === issue.seat))
    .map(issue => describeIssue(issue, snapshot)))];
  const missing: string[] = [];
  if (mustClearAi(snapshot)) missing.push('游客主持真人局，请先在「房间管理」中清除 AI 玩家。');
  if (!snapshot.scriptId) {
    missing.push('尚未选择剧本');
  } else {
    const seats = regularSeats(snapshot);
    const emptySeats = seats.filter(seat => !seat.playerId).length;
    if (emptySeats > 0) missing.push(`尚有 ${emptySeats} 个空座位`);
    if (isStoryteller(snapshot)) {
      const unset = seats.filter(seat => !snapshot.secretSeats.find(secret => secret.id === seat.id)?.presetRole);
      if (unset.length && unset.length === seats.length) {
        missing.push(snapshot.canRandomize === false
          ? '当前无法随机预设，请点击座位逐一选择角色。'
          : t('尚未分配角色。请点「随机预设角色」，或点击座位逐一选择。'));
      } else if (unset.length) {
        missing.push(`${unset.map(seat => seat.number).join('、')} 号尚未预设角色，请点击对应座位选择。`);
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

import { publicRoleDescription } from '@ticktale/content/roles';
import { roleSummaries } from './role-summaries.js';
import type { PlayerHistoryGroup, PromptPublicChatEntry } from './history.js';
import type { PlayerContext, PlayerTask, PublicRoleCard } from './types.js';

export class PlayerPromptOverflow extends Error {
  constructor(readonly size: number, readonly limit: number) {
    super('Player prompt exceeds ' + limit + ' characters');
  }
}

export function promptLimit(task: PlayerTask) {
  return task.kind === 'speech' ? 12_000 : task.kind === 'nominate' ? 8_000 : 7_000;
}

export function excerpt(text: string, max: number) {
  return text.length <= max ? text : [...text].slice(0, max - 1).join('') + '…';
}

export function normalizeAbility(text: string) {
  return text.replaceAll('每个夜晚*', '在每个除了首夜的其他夜晚').replaceAll('在夜晚*', '在除了首夜的其他夜晚');
}

export function abilitySummary({ id, ability }: PublicRoleCard) {
  const summary = roleSummaries[id];
  if (summary && normalizeAbility(publicRoleDescription(id)?.text ?? '') === ability) return summary;
  return excerpt(ability.split(/(?<=。)/u)[0]!, 36);
}

export function stableLedger({ publicLedger, day }: PlayerContext) {
  const { yesterdayNominations } = publicLedger;
  const days = publicLedger.days.filter(row => row.day < day);
  const today = publicLedger.days.find(row => row.day === day);
  days.push({ day, nightDeaths: today?.nightDeaths ?? [] });
  const ledgerSize = JSON.stringify({ days, yesterdayNominations }).length;
  const longHistory = ledgerSize >= 800;
  // A late-game board can be large even when yesterday had only one or two votes.
  // Use the same lossless ballot columns for every seat before trimming any public events.
  if (!longHistory && (ledgerSize < 600 || !yesterdayNominations?.length)) return { ...publicLedger, days };
  // Long games retain every outcome and voter. The same encoding applies to every seat all day.
  return {
    days: longHistory ? days.map(row => ({ ...row, publicEvents: row.publicEvents?.slice(-3).map(line => excerpt(line, 60)) })) : days,
    yesterdayColumns: '提名者,被提名者,票数,赞成者,结果',
    yesterdayRounds: yesterdayNominations?.map(row => [row.nominator, row.nominee, row.votes, row.yesVoters ?? null, row.outcome]),
  };
}

/** Include the exact wording where the index doesn't cover a relevant ability. */
export function relevantAbilities(roles: readonly PublicRoleCard[], context: PlayerContext, task: PlayerTask) {
  const priority = [context.self.role, context.strategy.bluff?.roleId];
  const recent = context.publicChat.slice(-40).map(row => row.text).join('\n');
  const alerts = 'riskAlerts' in task ? task.riskAlerts?.join('\n') : '';
  const candidates = roles.filter(row => row.ability !== abilitySummary(row));
  const ordered = [...candidates.filter(row => priority.includes(row.id)),
    ...candidates.filter(row => alerts?.includes(row.name)),
    ...candidates.filter(row => recent.includes(row.name))];
  return [...new Set(ordered)].slice(0, 5).map(({ id, ability }) => ({ id, ability }));
}

/** Charge whole rows to a seat-independent prefix. Overflow is shown in the recent tail. */
export function publicWindow(groups: readonly PlayerHistoryGroup<PromptPublicChatEntry>[], budget: number) {
  const shared: PlayerHistoryGroup<PromptPublicChatEntry>[] = [];
  const overflow: PlayerHistoryGroup<PromptPublicChatEntry>[] = [];
  for (const group of groups) {
    const entries = group.entries.map(row => ({ ...row, text: excerpt(row.text, 120) }));
    let count = 0;
    budget -= 40;
    for (const row of entries) {
      budget -= JSON.stringify(row).length + 1;
      if (budget < 0) break;
      count++;
    }
    if (count) shared.push({ ...group, entries: entries.slice(0, count) });
    if (count < entries.length) overflow.push({ ...group, entries: entries.slice(count) });
  }
  return { shared, overflow };
}

export function recentGroups<T extends { readonly text: string }>(
  groups: readonly PlayerHistoryGroup<T>[], rows: number, length: number,
) {
  const kept: PlayerHistoryGroup<T>[] = [];
  for (let i = groups.length - 1; i >= 0 && rows > 0; i--) {
    const group = groups[i]!;
    const entries = group.entries.slice(-rows).map(row => ({ ...row, text: excerpt(row.text, length) }));
    kept.unshift({ ...group, entries });
    rows -= entries.length;
  }
  return kept;
}

/** Encode only a verified Cartesian product. Arbitrary host option IDs must stay literal. */
export function roleGuessMatrix(task: PlayerTask) {
  if (task.kind !== 'ability' || task.options.length < 20) return;
  const seats = new Set<number>();
  const roles = new Set<number>();
  const ids = new Set<string>();
  for (const { id, description, targetSeats } of task.options) {
    const match = /^g([1-9]\d*)r(0|[1-9]\d*)$/.exec(id);
    if (!match || description !== match[1] + '号·R' + match[2] || targetSeats?.length !== 1
      || targetSeats[0] !== Number(match[1]) || ids.has(id)) return;
    ids.add(id);
    seats.add(Number(match[1]));
    roles.add(Number(match[2]));
  }
  if (seats.size * roles.size === ids.size) return {
    seats: [...seats], roles: [...roles], optionId: 'g{座号}r{角色编号}，两列任意组合，数字不带括号',
  };
}

/** Public projection only. The acting seat is already anchored by self.seat later in the message. */
export function leanBoard({ board }: PlayerContext, minimal: boolean) {
  return board.map(({ seat, name, alive, deadVoteUsed, nominatedToday, wasNominatedToday, diedOn, revivedOnDay, publicFlags }) => ({
    seat, alive, ...(minimal ? { diedOn: diedOn && [diedOn.day, diedOn.cause] } : { name, diedOn }),
    revivedOnDay, publicFlags, ...(deadVoteUsed && { deadVoteUsed }),
    ...(nominatedToday && { nominatedToday }), ...(wasNominatedToday && { wasNominatedToday }),
  }));
}

export function leanCourt(court: PlayerContext['dayCourt']) {
  if (!court?.rounds.length) return court;
  return {
    ...court,
    rounds: court.rounds.map(row =>
      [row.nominator, row.nominee, row.votes, row.threshold, row.yesVoters ?? null, row.outcome]),
  };
}

export function leanMemory({ memory, dayCourt, strategy }: PlayerContext, task: PlayerTask, minimal: boolean) {
  const priority = [dayCourt?.onBlock, dayCourt?.active?.nominee, dayCourt?.active?.nominator, strategy.push?.target,
    ...(task.kind === 'vote' ? [task.nominator, task.nominee] : [])];
  const reads = Object.entries(memory.reads).flatMap(([seat, row]) => {
    if (priority.includes(Number(seat))) return [[seat, row]];
    if (minimal) return [];
    const { lean, claim, vote } = row;
    return lean || claim || vote ? [[seat, { lean, claim, vote }]] : [];
  });
  return { thesis: memory.thesis, reads: Object.fromEntries(reads) };
}

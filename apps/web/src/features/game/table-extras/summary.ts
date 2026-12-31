import { tableClaim, type JournalEntry, type JournalEvent } from '@ticktale/core';

type Choice = Extract<JournalEvent, { type: 'choice.made' }>;
type Receipt = Extract<JournalEvent, { type: 'information.received' }>;

function refusalTarget(event: Receipt) {
  if (event.displayRole !== 'harlot' || event.actualMessage.type !== 'tableNotice') return;
  const match = /^(\d+) 号拒绝了你的拜访。$/.exec(event.actualMessage.text);
  return match ? Number(match[1]) : undefined;
}

export function visitSummary(receipt: Receipt, choices: Choice[], prefix: string) {
  const target = refusalTarget(receipt);
  const choice = choices.length === 1 && choices[0];
  if (target && choice && 'seats' in choice.selection && choice.selection.seats[0] === target)
    return prefix + '，得知对方拒绝了拜访。';
}

/** 仅折叠相邻且目标一致的原选与公开结果。保留两条底层事件供筛选与详情使用。 */
export function tableDuplicate(previous: readonly JournalEntry[], current: readonly JournalEntry[]) {
  if (current.length !== 1) return;
  const next = current[0]!;
  const event = next.event;
  if (event.type === 'group-choice.resolved' && event.visibility === 'sealed'
    && event.value === 'no' && next.actionId && previous.some(item => item.actionId === next.actionId
      && item.event.type === 'information.received' && refusalTarget(item.event) === event.seat)) return 'previous';
  if (event.type !== 'ability.announced' || !event.fact || previous.length !== 1) return;
  const { key, seat, value } = event.fact;
  const before = previous[0]!.event;
  if (before.type === 'public.claim' && key === 'voteTokenDonated') {
    const claim = tableClaim(before.claim);
    if (before.seat === seat && claim?.kind === 'beggar' && claim.target === value) return 'current';
  }
  if (before.type !== 'choice.made' || !('seats' in before.selection) || before.grantedByOther) return;
  const targets = before.selection.seats;
  if (key === 'table.swap' && before.displayRole === 'matron' && targets.length === 2
    && targets[0] === seat && targets[1] === value) return 'current';
  if (key === 'table.shot' && before.displayRole === 'gunslinger' && targets.length === 1 && targets[0] === seat)
    return 'previous';
}

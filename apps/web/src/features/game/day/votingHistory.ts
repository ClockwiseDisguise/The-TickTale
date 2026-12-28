import { STORYTELLER_SEAT, type JournalEntry } from '@ticktale/core';
import { isStoryteller, type RoomSnapshot } from '../model';

/** Use the threshold and ruling at the time of the vote when its journal page is available. */
export function votingHistory(snapshot: RoomSnapshot, threshold: number) {
  const settled = new Map<number, Extract<JournalEntry['event'], { type: 'vote.settled' }>>();
  for (const { day, event } of snapshot.journal) {
    if (day === snapshot.round && event.type === 'vote.settled') settled.set(event.nominee, event);
  }
  const host = isStoryteller(snapshot);
  const rows = snapshot.voteResults.flatMap((item, index) => {
    if (item.votes === undefined || (!host && item.tallyConcealed)) return [];
    const target = snapshot.seats.find(seat => seat.id === item.targetId);
    const ruling = item.targetId === String(STORYTELLER_SEAT) ? settled.get(STORYTELLER_SEAT) : target && settled.get(target.number);
    return [{ ...item, actorId: item.actorId ?? snapshot.nominators[index], votes: item.votes,
      ruling, threshold: ruling?.threshold ?? threshold }];
  });
  let highest = -1;
  return rows.map(item => {
    const { votes, ruling, targetId } = item;
    const passed = (ruling?.result ?? item.result) === 'passed';
    const tied = ruling?.tied ?? (!passed && votes >= item.threshold && votes === highest);
    const label = ruling?.invalidated ? '提名作废'
      : snapshot.dayStage !== 'complete' && targetId === snapshot.candidateId ? '待处决'
      : tied ? '最高票持平'
      : passed ? '曾领先'
      : votes < item.threshold ? '未达门槛'
      : votes < highest ? '未超过最高票'
      : item.result === 'rejected' ? '未通过' : '曾领先';
    if (!ruling?.invalidated && (passed || tied || item.result === undefined && votes >= item.threshold)) {
      highest = Math.max(highest, votes);
    }
    return { ...item, label };
  });
}

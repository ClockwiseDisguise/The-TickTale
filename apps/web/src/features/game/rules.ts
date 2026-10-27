export type Category = 'townsfolk' | 'outsider' | 'minion' | 'demon';
export type Distribution = Record<Category, number>;
export function clockwiseOrder(ids: string[], target: string): string[] {
  const start = ids.indexOf(target) + 1;
  return [...ids.slice(start), ...ids.slice(0, start)];
}
export function executionCandidate(results: { targetId: string; votes: number }[], alive: number): string | null {
  const highest = Math.max(0, ...results.map(item => item.votes));
  const leaders = results.filter(item => item.votes === highest);
  return highest >= Math.ceil(alive / 2) && leaders.length === 1 ? leaders[0]?.targetId ?? null : null;
}
export function acceptVote(alive: boolean, used: boolean, yes: boolean, useDeadVote: boolean) {
  const counted = yes && (alive || (!used && useDeadVote));
  return { counted, consumed: counted && !alive };
}
export function validateSelection(selected: string[], eligible: string[], min: number, max: number): boolean {
  return selected.length >= min && selected.length <= max && new Set(selected).size === selected.length && selected.every(id => eligible.includes(id));
}
export function baseDistribution(count: number): Distribution {
  const table: number[][] = [[3, 0, 1, 1], [3, 1, 1, 1], [5, 0, 1, 1], [5, 1, 1, 1], [5, 2, 1, 1], [7, 0, 2, 1], [7, 1, 2, 1], [7, 2, 2, 1], [9, 0, 3, 1], [9, 1, 3, 1], [9, 2, 3, 1]];
  const row = table[count - 5] ?? table[0]!;
  return { townsfolk: row[0]!, outsider: row[1]!, minion: row[2]!, demon: row[3]! };
}
export function detectWinner(alive: number, demons: number, saintExecuted: boolean): 'good' | 'evil' | null {
  if (demons === 0) return 'good';
  return alive <= 2 || saintExecuted ? 'evil' : null;
}

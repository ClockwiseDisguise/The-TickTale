import type { ActionCandidateHint, PlayerActionTask, PlayerContext } from './types.js';

export function buildActionCandidateHints(context: PlayerContext, task: PlayerActionTask): ActionCandidateHint[] {
  const candidates = task.kind === 'choosePlayers' ? task.candidates : task.kind === 'ability'
    ? task.options.flatMap(option => option.targetSeats ?? []) : [];
  const table = new Map(context.self.table.map(row => [row.seat, row]));
  const recognition = context.information.findLast(row => row.recognition)?.recognition;
  const teammates = new Map<number, 'demon' | 'minion'>();
  if (context.self.alignment === 'evil' && recognition
    && (recognition.demon === context.self.seat || recognition.minions.includes(context.self.seat))) {
    teammates.set(recognition.demon, 'demon');
    for (const seat of recognition.minions) teammates.set(seat, 'minion');
    teammates.delete(context.self.seat);
  }
  const previous = new Map<number, Set<number>>();
  for (const row of context.actions) {
    if (row.phase !== 'night') continue;
    for (const seat of row.targetSeats ?? []) {
      const days = previous.get(seat) ?? new Set<number>();
      days.add(row.day + 1);
      previous.set(seat, days);
    }
  }
  return [...new Set(candidates)].flatMap(seat => {
    const player = table.get(seat);
    if (!player) return [];
    const knownTeammate = teammates.get(seat);
    const days = previous.get(seat);
    return [{ seat, alive: player.alive,
      ...(seat === context.self.seat ? { isSelf: true as const } : {}),
      ...(knownTeammate ? { knownTeammate } : {}),
      ...(days?.size ? { priorTargetDays: [...days].sort((a, b) => a - b) } : {}),
    }];
  });
}

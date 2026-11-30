import type { PlayerTask } from './types.js';

export function isLightweightDecisionTask(task: PlayerTask): boolean {
  return task.kind === 'vote' || task.kind === 'nominate';
}

import type { PlayerTask } from './types.js';

export function isLightweightDecisionTask(task: PlayerTask): boolean {
  return (task.kind === 'vote' || task.kind === 'nominate') && !task.riskAlerts?.length;
}

export function isCourtSpeech(task: PlayerTask): boolean {
  return task.kind === 'speech' && task.channel === 'public' && (task.trigger === 'prosecute' || task.trigger === 'defense');
}

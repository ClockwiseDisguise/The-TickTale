import type { SessionDayStage, SessionLifecycle } from './game-session.js';

export type AutomaticCommand = 'enterNight' | 'enterDay' | 'execute' | 'startVote';

/** Called only when the engine has no outstanding action or decision. */
export function nextAutomaticCommand(lifecycle: SessionLifecycle, phase: string, dayStage: SessionDayStage): AutomaticCommand | undefined {
  if (lifecycle === 'ready') return 'enterNight';
  if (lifecycle !== 'running') return;
  if (phase === 'night') return 'enterDay';
  if (dayStage === 'execution') return 'execute';
  if (dayStage === 'complete') return 'enterNight';
}

import { HttpFailure } from '../../../shared/http';

// 在打开存档时，这些错误来自历史步骤回放。实际提交配置和决策时仍显示对应的操作提示。
const replayErrors = new Set([
  'invalid-game-setup', 'invalid-game', 'invalid-script', 'invalid-player-count', 'invalid-role-assignment',
  'invalid-decision', 'invalid-decision-answer', 'decision-not-found', 'invalid-game-command', 'stale-vote',
]);

export function isSaveRestoreFailure(error: unknown) {
  return error instanceof HttpFailure && !!error.code && replayErrors.has(error.code);
}

import type { GameState } from '@ticktale/core';

/** 判断失败命令是否改写了对局。权威日志只追加冻结条目，长度可以代表历史，
 * 封卷标记等独立字段仍需参与比较。若以后支持修改既有条目，需同步调整此处。 */
export function commandStateMarker(state: GameState): string {
  const { journal } = state;
  return JSON.stringify({ ...state, journal: { ...journal, entries: journal.entries.length } });
}

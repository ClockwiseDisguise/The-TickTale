/** 基础配比与所有入口共享的四种角色类型。旅行者不计入基础人数。 */
export const SETUP_TEAMS = Object.freeze(['townsfolk', 'outsider', 'minion', 'demon'] as const);
export type SetupTeam = (typeof SETUP_TEAMS)[number];
export type SetupComposition = Readonly<Record<SetupTeam, number>>;

const BASE_COMPOSITION = [
  [3, 0, 1, 1], [3, 1, 1, 1], [5, 0, 1, 1], [5, 1, 1, 1], [5, 2, 1, 1],
  [7, 0, 2, 1], [7, 1, 2, 1], [7, 2, 2, 1], [9, 0, 3, 1], [9, 1, 3, 1], [9, 2, 3, 1],
] as const;

/** 返回独立副本；不支持的人数返回 null，调用方不能改写共享人数表。 */
export function baseSetupComposition(playerCount: number): SetupComposition | null {
  if (!Number.isSafeInteger(playerCount)) return null;
  const row = BASE_COMPOSITION[playerCount - 5];
  return row ? { townsfolk: row[0], outsider: row[1], minion: row[2], demon: row[3] } : null;
}

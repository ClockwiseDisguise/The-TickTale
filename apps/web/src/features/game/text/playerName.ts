/** Omit the simulator's default nickname only when it duplicates this seat number. */
export function selectionNickname(number: number, name?: string): string | undefined {
  return name === `玩家 ${number}` ? '' : name;
}

/** 仅传入当前视角可见的昵称；不读取角色或其他秘密信息。 */
export function playerName(number: number, nickname?: string | null): string {
  return `${number}号${nickname?.trim() ? ` ${nickname.trim()}` : ''}`;
}

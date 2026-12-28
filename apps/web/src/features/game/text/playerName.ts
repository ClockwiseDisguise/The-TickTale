import { STORYTELLER_SEAT } from '@ticktale/core';

export const STORYTELLER_ID = String(STORYTELLER_SEAT);

/** 仅传入当前视角可见的昵称；不读取角色或其他秘密信息。 */
export function playerName(number: number, nickname?: string | null): string {
  if (number === STORYTELLER_SEAT) return '说书人';
  return `${number}号${nickname?.trim() ? ` ${nickname.trim()}` : ''}`;
}

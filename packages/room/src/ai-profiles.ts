import type { RandomSource } from '@ticktale/core';
import type { AiSeatProfile } from './lobby.js';
import type { RoomMember } from './room.js';

/** 每次从使用次数最少的候选中随机选取，分批补位与目录耗尽后仍尽量均匀。 */
function balancedDraw<T, K>(choices: readonly T[], used: readonly K[], key: (choice: T) => K, random: RandomSource): () => T | undefined {
  const counts = new Map<K, number>();
  for (const value of used) counts.set(value, (counts.get(value) ?? 0) + 1);
  return () => {
    if (!choices.length) return undefined;
    const minimum = Math.min(...choices.map(choice => counts.get(key(choice)) ?? 0));
    const chosen = random.pick(choices.filter(choice => (counts.get(key(choice)) ?? 0) === minimum));
    const id = key(chosen);
    counts.set(id, minimum + 1);
    return chosen;
  };
}

export function aiSeatProfiles(members: readonly RoomMember[], count: number, personas: readonly { readonly id: string; readonly nickname: string }[], avatarIds: readonly number[], random: RandomSource): AiSeatProfile[] {
  const bots = members.filter(member => member.ai);
  const persona = balancedDraw(personas, bots.flatMap(member => member.personaId ? [member.personaId] : []), item => item.id, random);
  const avatar = balancedDraw(avatarIds, bots.flatMap(member => member.aiAvatarId === undefined ? [] : [member.aiAvatarId]), id => id, random);
  return Array.from({ length: count }, () => {
    const selectedPersona = persona();
    const aiAvatarId = avatar();
    return {
      ...(selectedPersona ? { personaId: selectedPersona.id, nickname: selectedPersona.nickname } : {}),
      ...(aiAvatarId !== undefined ? { aiAvatarId } : {}),
    };
  });
}

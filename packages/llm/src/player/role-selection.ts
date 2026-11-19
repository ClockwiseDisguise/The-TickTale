import type { PlayerContext, PlayerRoleAdviceQuery } from './types.js';

type Role = NonNullable<PlayerContext['scriptRoles']>[number];

export function hasPublicAbility(role: Role) {
  return !role.missingPublicAbility && !/^(?:[^。]+。)?暂无公开能力说明。?$/u.test(role.ability);
}

export interface SpeechRolePlan {
  readonly coverCandidateIds: readonly string[];
  readonly queries: readonly PlayerRoleAdviceQuery[];
}

export function planSpeechRoles(input: PlayerContext, claimedRoleId?: string): SpeechRolePlan {
  const roles = input.scriptRoles ?? [];
  const own = roles.find(role => role.id === input.self.role);
  const queries: PlayerRoleAdviceQuery[] = own && hasPublicAbility(own) ? [{ roleId: own.id, kind: 'play' }] : [];
  if (claimedRoleId) {
    const claimed = roles.find(role => role.id === claimedRoleId);
    if (claimed && claimed !== own && hasPublicAbility(claimed)) queries.push({ roleId: claimed.id, kind: 'bluff' });
    return { coverCandidateIds: [], queries };
  }
  const choices = roles.filter(role => role !== own && hasPublicAbility(role) && /^(镇民|外来者)。/u.test(role.ability))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  let seed = 0;
  for (const char of input.gameId) seed = (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0;
  const start = (seed + input.seat) % Math.max(1, choices.length);
  const rotated = [...choices.slice(start), ...choices.slice(0, start)];
  const information = (role: Role) => /得知|获知|知道|学习|查看/u.test(role.ability) ||
    (role.mechanics !== undefined && role.mechanics !== 'execution-loss');
  const [first, ...rest] = rotated;
  const second = first && (rest.find(role => information(role) !== information(first)) ?? rest[0]);
  const coverCandidateIds = [first, second].flatMap(role => role ? [role.id] : []);
  for (const roleId of coverCandidateIds) queries.push({ roleId, kind: 'bluff' });
  return { coverCandidateIds, queries };
}

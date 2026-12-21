import { publicRoleAssetId } from '@ticktale/content/roles';
import { baseSetupComposition, type ScriptFeasibilityPlayerCount } from '@ticktale/core';
import { workshopRegistry } from './roles';

function goodRoles(roles: readonly string[]) {
  return new Set(roles.map(publicRoleAssetId).filter(id => {
    const team = workshopRegistry.get(id)?.team;
    return team === 'townsfolk' || team === 'outsider';
  }));
}

function needsBluffs(roles: readonly string[], players: number) {
  return roles.some(id => {
    const role = workshopRegistry.get(id);
    return id === 'summoner' || id === 'snitch'
      || (players >= 7 && role?.team === 'demon' && role.recognition?.bluffs !== false);
  });
}

/** 工坊没有实际座位，按标准配比预警。特殊配比、重复身份以房间预设为准。 */
export function limitedBluffCounts(roles: readonly string[], playable: readonly ScriptFeasibilityPlayerCount[]) {
  const total = goodRoles(roles).size;
  return playable.flatMap(entry => {
    const base = baseSetupComposition(entry.players);
    return base && total - base.townsfolk - base.outsider < 3 && needsBluffs(entry.roles, entry.players)
      ? [entry.players] : [];
  });
}

export function setupBluffWarning(roles: readonly string[], presets: readonly string[]) {
  const ids = presets.map(publicRoleAssetId);
  if (!needsBluffs(ids, ids.length)) return;
  const available = goodRoles(roles);
  for (const id of ids) available.delete(id);
  if (available.size >= 3) return;
  if (ids.some(id => workshopRegistry.get(id)?.setup?.deferredMinionSetup)) {
    return '分配爪牙后若场外善良角色不足 3 个，将按实际数量发放伪装。';
  }
  return available.size
    ? `按当前预设，只有 ${available.size} 个不在场的善良角色，首夜将发放 ${available.size} 个伪装。`
    : '按当前预设，没有不在场的善良角色，首夜将跳过伪装发放。';
}

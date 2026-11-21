export { editionRoles } from './edition-roles.js';
import type { GameInformation } from '@ticktale/core';
import { publicRoleDescription } from './public-role-descriptions.js';

export { publicRoleDescription, publicRoleDescriptions, roleCategoryNames, type Category } from './public-role-descriptions.js';

const roleMechanics = {
  Washerwoman: 'first-night-pair-townsfolk',
  Librarian: 'first-night-pair-outsider',
  Investigator: 'first-night-pair-minion',
  Chef: 'first-night-count',
  Clockmaker: 'first-night-count',
  Grandmother: 'first-night-single-role',
  Empath: 'living-neighbor-count',
  Fortuneteller: 'two-player-demon',
  Undertaker: 'executed-role',
  Ravenkeeper: 'night-death-role',
  Saint: 'execution-loss',
} as const;

export type PublicRoleMechanic = typeof roleMechanics[keyof typeof roleMechanics];

/** A known role's public ability can constrain how a player reports using it. */
export function publicRoleMechanic(id: string): PublicRoleMechanic | undefined {
  const role = publicRoleDescription(id);
  const mechanics: Readonly<Partial<Record<string, PublicRoleMechanic>>> = roleMechanics;
  return role ? mechanics[role.id] : undefined;
}

const roleName = (id: string) => publicRoleDescription(id)?.name ?? id;
const faction = (value: 'good' | 'evil') => value === 'good' ? '善良' : '邪恶';
const defaultName = (seat: number) => `${seat}号`;

/** The receipt records what was delivered, independently of any mechanism reference or current role. */
export function renderInformation(message: GameInformation, name = defaultName): string {
  switch (message.type) {
    case 'identity': return `你的角色是${roleName(message.role)}，阵营为${faction(message.alignment)}。`;
    case 'evilNeighborPairs': return `相邻邪恶玩家有 ${message.count} 对。`;
    case 'evilNeighborCount': return `相邻存活玩家中有 ${message.count} 名邪恶玩家。`;
    case 'demonMinionDistance': return `恶魔与最近的爪牙距离为 ${message.count}。`;
    case 'deadEvilCount': return `死亡玩家中有 ${message.count} 名邪恶玩家。`;
    case 'twoPlayersOneRole': return `${message.players.map(p => name(p.seat)).join('与')}中有一人是${roleName(message.role)}。`;
    case 'demonAmongTwo': return `${message.players.map(p => name(p.seat)).join('与')}中${message.yes ? '有' : '没有'}恶魔。`;
    case 'playerRole': return `${name(message.player.seat)}的角色是${roleName(message.role)}。`;
    case 'executedRole': return `今天死于处决的${name(message.player.seat)}是${roleName(message.role)}。`;
    case 'noTownsfolk': return '没有可告知的镇民。';
    case 'noOutsiders': return '没有外来者在场。';
    case 'noMinions': return '没有可告知的爪牙。';
    case 'noExecutionToday': return '今天没有玩家死于处决。';
    case 'evilRecognition': return `恶魔：${name(message.demon.seat)}；爪牙：${message.minions.map(p => name(p.seat)).join('、') || '无'}。`;
    case 'demonBluffs': return `恶魔伪装：${message.bluffs.map(roleName).join('、') || '无'}。`;
    default: {
      const unexpected: never = message;
      throw new Error(`未覆盖的信息：${JSON.stringify(unexpected)}`);
    }
  }
}

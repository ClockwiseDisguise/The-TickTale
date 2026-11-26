import { publicRoleDescription } from '@ticktale/content/roles';
import type { GameInformation } from '@ticktale/core';

const roleName = (id: string) => publicRoleDescription(id)?.name ?? id;
const faction = (value: 'good' | 'evil') => value === 'good' ? '善良' : '邪恶';
const defaultName = (seat: number) => `${seat}号`;

/** The receipt records what was delivered, independently of any mechanism reference or current role. */
export function renderInformation(message: GameInformation, name = defaultName): string {
  switch (message.type) {
    case 'identity': return `你的角色是${roleName(message.role)}，阵营为${faction(message.alignment)}。`;
    case 'wokeCount': return `你选择的玩家中有 ${message.count} 人在当晚因自身能力被唤醒。`;
    case 'outsiderRoles': return `在场外来者角色：${message.roles.map(roleName).join('、') || '无'}。`;
    case 'lunaticChoice': return `${name(message.player.seat)}是疯子${message.targets.length ? `，本次选择：${message.targets.map(player => name(player.seat)).join('、')}` : ''}。`;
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

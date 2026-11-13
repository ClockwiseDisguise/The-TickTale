import type {
  Alignment,
  JsonObject,
  LearnQuery,
  NightContext,
  IdentityRegistrationEvent,
  RegisteredIdentity,
  PluginContext,
  RoleId,
  Team,
} from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { registerAsRole } from '../ability/register-as-role.js';
import { learnInformation } from '../ability/ability.js';

export interface GrimoirePlayer extends JsonObject {
  readonly seat: number;
  readonly role: RoleId;
  readonly roleName: string;
  readonly team: Team;
  readonly alignment: Alignment;
  readonly alive: boolean;
  readonly drunk: boolean;
  readonly poisoned: boolean;
}

/** 间谍看到的魔典：每个座位的真相，附一条可直接读的文字摘要。 */
export interface GrimoireInfo extends LearnQuery {
  readonly type: 'grimoire';
  readonly text: string;
  readonly players: readonly GrimoirePlayer[];
}

/**
 * 魔典读取 `ctx.players` 的真实身份与状态，不套登记。间谍自己醉毒时，
 * 本角色显式请求说书人提供假魔典。
 */
async function openGrimoire(ctx: NightContext): Promise<void> {
  const players: GrimoirePlayer[] = [];
  for (const player of ctx.players) {
    const seen = player;
    const status = player.status;
    players.push({
      seat: player.seat,
      role: seen.role,
      roleName: characterName(seen.role) ?? seen.role,
      team: seen.team,
      alignment: seen.alignment,
      alive: status.alive,
      drunk: status.drunk,
      poisoned: status.poisoned,
    });
  }

  const text = players
    .map((player) => {
      const ailments = [
        player.drunk ? '醉' : null,
        player.poisoned ? '毒' : null,
      ].filter((ailment): ailment is string => ailment !== null);
      return (
        `${player.seat}号 ${player.roleName}（${player.team}/${player.alignment}，` +
        `${player.alive ? '存活' : '死亡'}${ailments.length ? `，${ailments.join('、')}` : ''}）`
      );
    })
    .join('\n');

  await learnInformation(ctx, { type: 'grimoire', text, players });
}

/**
 * 与陌客对称，按查询面分开裁定：
 *
 * - 有人查阵营：说书人只决定"善良/邪恶"，角色与队伍仍是间谍/爪牙。
 * - 有人查角色（含查是不是镇民/外来者）：说书人决定这次被当作间谍、
 *   某名镇民或某名外来者；阵营仍是真相里的邪恶，不参与这次裁定。
 *
 * 死亡不影响应答。被当作镇民/外来者时必须点名一名具体角色，候选由
 * `registerAsRole` 从当前剧本里取。
 */
async function registerAsGood(
  ctx: PluginContext,
  event: IdentityRegistrationEvent,
): Promise<RegisteredIdentity> {
  return registerAsRole(ctx, event, {
    prompt: '间谍这次被当作什么角色？',
    rolePrompt: '间谍具体被当作哪名镇民或外来者？',
    alignmentPrompt: '间谍这次被当作什么阵营？',
    teams: ['townsfolk', 'outsider'],
    alignment: 'good',
  });
}

/** 间谍：每个夜晚查看魔典，且可能被当作善良阵营、镇民或外来者。 */
export const spy = defineCharacter('spy', '间谍', {
  team: 'minion',
  firstNightOrder: 294,
  order: 294,
  hooks: {
    onFirstNight: openGrimoire,
    onNight: openGrimoire,
    onIdentityRegistration: registerAsGood,
  },
});

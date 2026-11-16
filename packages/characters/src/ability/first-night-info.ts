import { learnInformation } from './ability.js';
import { pairInformationSchema } from '../validation/pair-information.js';
import type { GameInformation, PairInformationForm, NightContext, RoleId, Team, } from '@ticktale/core';
/**
* 洗衣妇 / 图书管理员 / 调查员共用的信息形状：两名玩家与一个角色，
* 两名玩家中至少有一名持有该角色。
*
* `players` 是无主次的一对，不标记谁是命中者；`role` 取登记结果而非真相。
*/
export type TwoPlayersOneRoleInfo = Extract<GameInformation, {
  type: 'twoPlayersOneRole';
}>;
/** 指定阵营无人可指时的信息形状。 */
export type FirstNightAbsentInfo = Extract<GameInformation, {
  type: 'noTownsfolk' | 'noOutsiders' | 'noMinions';
}>;
const TEAM_LABEL: Readonly<Record<Team, string>> = {
  townsfolk: '镇民',
  outsider: '外来者',
  minion: '爪牙',
  demon: '恶魔',
  traveler: '旅行者',
  fabled: '传奇',
};
export interface LearnTwoPlayersOneRoleOptions {
  readonly team: Team;
  readonly absentType: FirstNightAbsentInfo['type'];
  readonly roleName: string;
}
/**
* 首夜"两名玩家之一是该角色"的共用流程。
*
* 候选来自登记层（`registration.candidates`），因此间谍/陌客一类"被当作"的结果
* 会自然进入候选。所有两人/角色组合由插件计算，通过 learn 出口的一次
* 自由格式问题整体裁定；醉毒时本插件的信息助手显式请求假信息候选。
*/
export async function learnTwoPlayersOneRole(ctx: NightContext, options: LearnTwoPlayersOneRoleOptions): Promise<void> {
  return ctx.action.run('information', async () => {
    // 候选与玩家池都包含本人：本人是否算作该阵营的角色持有者由登记阵营决定，
    // 洗衣妇因此可以展示自己；图书管理员 / 调查员本人是镇民，不会成为角色持有者，
    // 但仍可能作为两名玩家之一被展示。
    const targets = await ctx.registration.candidates({
      team: options.team, purpose: 'firstNightInformation'
    });
    const players = await ctx.registration.candidates({});
    const registered = new Map<number, RoleId>();
    for (const target of targets)
      registered.set(target.seat, (await ctx.registration.identity(target, 'role', 'firstNightInformation')).role);
    const pairs: PairInformationForm['pairs'][number][] = [];
    for (let first = 0; first < players.length; first++) {
      for (let second = first + 1; second < players.length; second++) {
        const a = players[first]!;
        const b = players[second]!;
        const roles = [...new Set([registered.get(a.seat), registered.get(b.seat)].filter((role): role is RoleId => role !== undefined))];
        if (roles.length)
          pairs.push({
            first: a.seat, second: b.seat, roles
          });
      }
    }
    if (targets.length && !pairs.length)
      throw new Error(options.roleName + ': no decoy candidate');
    const form: PairInformationForm = {
      type: 'pairInformation', pairs, allowNone: targets.length === 0, noneType: options.absentType
    };
    const selected = pairs[0];
    const truth: GameInformation = selected ? {
      type: 'twoPlayersOneRole',
      players: [{
          seat: selected.first
        }, {
          seat: selected.second
        }],
      role: selected.roles[0]!,
    } : {
      type: options.absentType
    };
    await learnInformation(ctx, truth, {
      question: {
        type: 'freeform', prompt: options.roleName + '：选择两名玩家与一个' + TEAM_LABEL[options.team] + '角色，或允许的无人信息',
        form, schema: pairInformationSchema(form, players),
      },
      deception: {
        type: 'pairInformation', team: options.team, noneType: options.absentType, exclude: [ctx.self.seat]
      },
    });
  });
}

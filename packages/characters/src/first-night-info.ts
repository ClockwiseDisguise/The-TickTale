import type {
  LearnQuery,
  NightContext,
  PlayerRef,
  RoleId,
  Team,
} from '@ticktale/core';

/**
 * 洗衣妇 / 图书管理员 / 调查员共用的信息形状：两名玩家与一个角色，
 * 两名玩家中至少有一名持有该角色。
 *
 * `players` 的顺序由角色随机化，避免"第一位总是角色持有者"成为免费情报；
 * `role` 取命中玩家经登记层得到的角色，不是真相。
 */
export interface TwoPlayersOneRoleInfo extends LearnQuery {
  readonly type: 'twoPlayersOneRole';
  readonly players: readonly [PlayerRef, PlayerRef];
  readonly role: RoleId;
}

/** 指定阵营无人可指时的信息形状。 */
export type FirstNightAbsentInfo =
  | { readonly type: 'noTownsfolk' }
  | { readonly type: 'noOutsiders' }
  | { readonly type: 'noMinions' };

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
 * 候选来自登记层（`query.candidates`），因此间谍/陌客一类"被当作"的结果
 * 会自然进入候选。命中玩家与陪衬玩家都由说书人经 `choosePlayer` 决策点挑，
 * 角色取命中玩家的登记结果；醉/毒时本流程照常跑完，`learn` 由状态修饰层
 * 替换成说书人的假信息。
 */
export async function learnTwoPlayersOneRole(
  ctx: NightContext,
  options: LearnTwoPlayersOneRoleOptions,
): Promise<void> {
  const candidates = await ctx.query.candidates({
    team: options.team,
    exclude: [ctx.self.seat],
  });
  if (candidates.length === 0) {
    await ctx.learn({ type: options.absentType });
    return;
  }

  const target = await chooseOne(
    ctx,
    candidates,
    `${options.roleName}：选择一名被视为${TEAM_LABEL[options.team]}的玩家（他会在信息中作为该角色的持有者）`,
  );
  const { role } = await ctx.query.perceive(target);

  const decoyCandidates = await ctx.query.candidates({
    exclude: [ctx.self.seat, target.seat],
  });
  if (decoyCandidates.length === 0) {
    throw new Error(
      `${options.roleName}: no decoy candidate; first night requires at least two other players`,
    );
  }
  const decoy = await chooseOne(
    ctx,
    decoyCandidates,
    `${options.roleName}：选择另一名玩家作为陪衬（信息中的两名玩家之一仍是刚才那位）`,
  );

  const [first, second] =
    ctx.random.next() < 0.5 ? [target, decoy] : [decoy, target];
  await ctx.learn({
    type: 'twoPlayersOneRole',
    players: [first, second],
    role,
  });
}

async function chooseOne(
  ctx: NightContext,
  candidates: readonly PlayerRef[],
  prompt: string,
): Promise<PlayerRef> {
  const [picked] = await ctx.storyteller.decide({
    type: 'choosePlayer',
    prompt,
    candidates,
    count: { min: 1, max: 1 },
  });
  if (!picked) {
    throw new Error('storyteller returned no player for a one-player choice');
  }
  return picked;
}

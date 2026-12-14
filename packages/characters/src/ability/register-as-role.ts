import type { Alignment, IdentityRegistrationEvent, RegisteredIdentity, PluginContext, RegistrationOption, Role, RoleId, Team, } from '@ticktale/core';
import { characterName } from '../define-character.js';
import { impaired } from './ability.js';
export interface RegisterAsRoleOptions {
  /** 角色查询的主问题：这次被当作什么角色？ */
  readonly prompt: string;
  /** 答案只给了队伍时，追问该队伍里的具体角色。 */
  readonly rolePrompt: string;
  /** 阵营查询的问题：这次被当作什么阵营？ */
  readonly alignmentPrompt: string;
  /** 角色查询可登记成的队伍；候选角色从当前剧本的对应队伍里取。 */
  readonly teams: readonly Team[];
  /** 阵营查询可登记成的另一阵营。 */
  readonly alignment: Alignment;
}
function characterQueryPrompt(prompt: string, event: IdentityRegistrationEvent): string {
  const stage = event.query?.purpose === 'balloonistPrevious' ? '上次告知的玩家'
    : event.query?.purpose === 'balloonistCandidate' ? '本次候选玩家' : undefined;
  return stage ? `气球驾驶员判定${stage}：${prompt}` : prompt;
}
/** The same legal identities as the interactive path, without decisions, state or journal writes. */
export function registerAsRoleCandidates(ctx: PluginContext, event: IdentityRegistrationEvent,
  options: Pick<RegisterAsRoleOptions, 'teams' | 'alignment'>,
): readonly RegisteredIdentity[] {
  const truth = event.truth;
  if (impaired(ctx)) return [truth];
  if (event.reading === 'alignment') return options.alignment === truth.alignment ? [truth] : [truth, { ...truth, alignment: options.alignment }];
  if (event.reading === 'team') return [truth, ...options.teams.filter(team => team !== truth.team).map(team => ({ ...truth, team }))];
  return [truth, ...ctx.scriptRoles.filter(role => options.teams.includes(role.team)).map(role => ({ ...truth, role: role.id, team: role.team }))];
}
/**
* 间谍 / 陌客共用的登记流程。
*
* 登记按查询面分开裁定，对应两条独立的规则口径：
*
* - 查阵营（`reading: 'alignment'`）：说书人只决定善良/邪恶，角色与队伍
*   保持真相。菜单只有"真相 + 另一阵营"两项。
* - 查角色/队伍（`reading: 'role'`）：说书人决定这次被当作谁——真相角色，
*   或 `options.teams` 里的某个具体角色（陌客：爪牙/恶魔；间谍：镇民/
*   外来者）。阵营保持真相，不参与这次裁定。
*
* 两条路径各自独立：同一次能力里先查阵营再查角色，可以是"邪恶的陌客"
* 与"被当作小恶魔"两个互不相干的结果。说书人只答了队伍时，再开一个
* `chooseRole` 让他从该队伍里点名具体角色。
*/
export async function registerAsRole(ctx: PluginContext, event: IdentityRegistrationEvent, options: RegisterAsRoleOptions): Promise<RegisteredIdentity> {
  if (impaired(ctx))
    return event.truth;
  if (event.reading === 'alignment') return registerAlignment(ctx, event, options);
  if (event.reading === 'team') return registerTeam(ctx, event, options);
  return registerCharacter(ctx, event, options);
}
async function registerTeam(ctx: PluginContext, event: IdentityRegistrationEvent, options: RegisterAsRoleOptions): Promise<RegisteredIdentity> {
  const truth = event.truth;
  const allowed: RegistrationOption[] = [
    { team: truth.team },
    ...options.teams.filter(team => team !== truth.team).map(team => ({ team })),
  ];
  const chosen = await ctx.storyteller.decide({
    type: 'registerPlayer',
    ...(event.query ? { registrationQuery: event.query } : {}),
    prompt: options.prompt,
    player: { seat: ctx.self.seat, alive: ctx.self.alive },
    allowed,
  });
  return {
    seat: truth.seat,
    role: truth.role,
    team: chosen.team ?? truth.team,
    alignment: truth.alignment,
  };
}
async function registerAlignment(ctx: PluginContext, event: IdentityRegistrationEvent, options: RegisterAsRoleOptions): Promise<RegisteredIdentity> {
  const truth = event.truth;
  const allowed: RegistrationOption[] = [
    {
      role: truth.role, team: truth.team, alignment: truth.alignment
    },
    ...(options.alignment === truth.alignment
      ? []
      : [{
          role: truth.role, team: truth.team, alignment: options.alignment
        }]),
  ];
  const chosen = await ctx.storyteller.decide({
    type: 'registerPlayer',
    ...(event.query ? {registrationQuery: event.query} : {}),
    prompt: options.alignmentPrompt,
    player: {
      seat: ctx.self.seat, alive: ctx.self.alive
    },
    allowed,
  });
  return {
    seat: truth.seat,
    role: truth.role,
    team: truth.team,
    alignment: chosen.alignment ?? truth.alignment,
  };
}
async function registerCharacter(ctx: PluginContext, event: IdentityRegistrationEvent, options: RegisterAsRoleOptions): Promise<RegisteredIdentity> {
  const truth = event.truth;
  const rolesByTeam = new Map<Team, readonly RoleId[]>();
  const teamByRole = new Map<RoleId, Team>();
  for (const team of options.teams) {
    const roles = ctx.scriptRoles.filter(role => role.team === team).map(role => role.id);
    rolesByTeam.set(team, roles);
    for (const role of roles)
      teamByRole.set(role, team);
  }
  const allowed: RegistrationOption[] = [
    {
      role: truth.role, team: truth.team
    },
    ...options.teams.flatMap((team) => (rolesByTeam.get(team) ?? []).map((role) => ({
      role, team
    }))),
  ];
  const compared = event.query?.comparedRole;
  if (compared && !allowed.some(option => option.role === compared)) return truth;
  const chosen = await ctx.storyteller.decide({
    type: 'registerPlayer',
    ...(event.query ? {registrationQuery: event.query} : {}),
    prompt: characterQueryPrompt(options.prompt, event),
    player: {
      seat: ctx.self.seat, alive: ctx.self.alive
    },
    allowed,
  });
  if (chosen.role !== undefined) {
    return {
      seat: truth.seat,
      role: chosen.role,
      team: chosen.team ?? teamByRole.get(chosen.role) ?? truth.team,
      alignment: truth.alignment,
    };
  }
  // 只答了队伍时，只在该队伍里追问具体角色。队伍没变就是保留真相。
  if (chosen.team === undefined || chosen.team === truth.team) {
    return {
      ...truth
    };
  }
  const candidates: Role[] = (rolesByTeam.get(chosen.team) ?? []).map((role) => ({
    id: role,
    name: characterName(role) ?? role,
    team: chosen.team!,
  }));
  const picked = await ctx.storyteller.decide({
    type: 'chooseRole',
    ...(event.query ? {registrationQuery: event.query} : {}),
    prompt: characterQueryPrompt(options.rolePrompt, event),
    candidates,
  });
  return {
    seat: truth.seat,
    role: picked.id,
    team: teamByRole.get(picked.id) ?? chosen.team,
    alignment: truth.alignment,
  };
}

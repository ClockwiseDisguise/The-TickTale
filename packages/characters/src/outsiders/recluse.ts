import type { IdentityRegistrationEvent, RegisteredIdentity, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { registerAsRole, registerAsRoleCandidates } from '../ability/register-as-role.js';
/**
* 陌客的登记按查询面分开裁定：
*
* - 有人查阵营：说书人只决定"善良/邪恶"，角色与队伍仍是陌客/外来者。
* - 有人查角色（含查是不是爪牙/恶魔）：说书人决定这次被当作陌客、某名
*   爪牙或某名恶魔；阵营仍是真相里的善良，不参与这次裁定。
*
* 与间谍对称。死亡不影响应答。说书人只答了队伍时，`registerAsRole`
* 会在该队伍里追问具体角色，避免"队伍是恶魔、角色还是陌客"的错位快照。
*/
async function registerAsEvil(ctx: PluginContext, event: IdentityRegistrationEvent): Promise<RegisteredIdentity> {
  if (event.reading === 'role' && event.query?.abilityRole === 'sage' && event.query.purpose === 'demonKillerInformation') {
    const [truth, demon] = registerAsRoleCandidates(ctx, event, { teams: ['demon'], alignment: 'evil' });
    if (!demon) return event.truth;
    const chosen = await ctx.storyteller.decide({ type: 'registerPlayer', registrationQuery: event.query,
      prompt: `这次向贤者提供信息时，要把${ctx.self.seat}号视为恶魔吗？`, player: { seat: ctx.self.seat, alive: ctx.self.alive },
      allowed: [truth!, demon].map(({ role, team }) => ({ role, team })) });
    return chosen.team === 'demon' || chosen.role === demon.role ? demon : event.truth;
  }
  if (event.reading === 'alignment' && event.truth.alignment === 'evil') return event.truth;
  return registerAsRole(ctx, event, {
    prompt: '陌客这次被当作什么角色？',
    rolePrompt: '陌客具体被当作哪名爪牙或恶魔？',
    alignmentPrompt: '陌客这次被当作什么阵营？',
    teams: ['minion', 'demon'],
    alignment: 'evil',
  });
}
/** 陌客：可能被当作邪恶阵营、爪牙或恶魔，即使已经死亡。 */
export const recluse = defineCharacter('recluse', '陌客', {
  team: 'outsider',
  hooks: {
    onIdentityRegistration: registerAsEvil,
    onIdentityRegistrationOptions: (ctx, event) => registerAsRoleCandidates(ctx, event, { teams: ['minion', 'demon'], alignment: 'evil' }),
  },
});

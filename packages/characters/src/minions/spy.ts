import type { GrimoireSeat, NightContext, IdentityRegistrationEvent, RegisteredIdentity, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { registerAsRole } from '../ability/register-as-role.js';
import { drunkDisguiseCandidates } from '../outsiders/drunk.js';

/** The host owns this temporary display. No grimoire is delivered through learn. */
async function openGrimoire(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive) return;
  return ctx.action.run('grimoire', async () => {
  const editable = ctx.self.status.drunk || ctx.self.status.poisoned;
  // The room host replaces these seed rows with its authoritative seat projection
  // before publishing the preparation question, including perception and votes.
  const players: GrimoireSeat[] = ctx.players.map(player => ({ seat: player.seat, role: player.role,
    alignment: player.alignment, alive: player.alive, drunk: player.status.drunk, poisoned: player.status.poisoned,
    perceivedRole: null, deadVoteAvailable: true }));
  const roles = ctx.scriptRoles.map(role => role.id);
  // Empty placement yields Drunk's existing supported catalogue; a legitimate
  // disguise can be outside a custom script and must still be displayable.
  const perceivedRoles = drunkDisguiseCandidates({ seats: [] });
  await ctx.storyteller.decide({ type: 'freeform', prompt: '向 ' + ctx.self.seat + ' 号展示魔典',
    form: { type: 'grimoire', editable, players, roles, perceivedRoles },
    schema: { parse(value: unknown) {
      const answer = value as { confirmed?: boolean; players?: typeof players } | null;
      if (!answer || answer.confirmed !== true) throw new Error('请确认展示');
      if (!editable) {
        if (answer.players !== undefined) throw new Error('健康魔典不可编辑');
        return { confirmed: true as const };
      }
      if (!Array.isArray(answer.players) || answer.players.length !== players.length) throw new Error('请准备所有座位');
      const copy = players.map(player => {
        const row = answer.players!.find(candidate => candidate.seat === player.seat);
        if (!row || !roles.includes(row.role) || !['good','evil'].includes(row.alignment)
          || ['alive','drunk','poisoned','deadVoteAvailable'].some(key => typeof row[key as 'alive'] !== 'boolean')
          || (row.role === 'drunk' ? typeof row.perceivedRole !== 'string' || !perceivedRoles.includes(row.perceivedRole)
            : row.perceivedRole !== null)) throw new Error('无效展示座位');
        return { seat: row.seat, role: row.role, alignment: row.alignment, alive: row.alive, drunk: row.drunk, poisoned: row.poisoned,
          perceivedRole: row.perceivedRole, deadVoteAvailable: row.deadVoteAvailable };
      });
      return { confirmed: true as const, players: copy };
    } },
  });
  ctx.action.resolve({ outcome: editable ? 'ineffective' : 'effective' });
  });
}

/** Passive registration survives death; it never grants another role's ability. */
async function registerAsGood(ctx: PluginContext, event: IdentityRegistrationEvent): Promise<RegisteredIdentity> {
  return registerAsRole(ctx, event, {
    prompt: '间谍这次被当作什么角色？', rolePrompt: '间谍具体被当作哪名镇民或外来者？', alignmentPrompt: '间谍这次被当作什么阵营？',
    teams: ['townsfolk', 'outsider'], alignment: 'good',
  });
}
export const spy = defineCharacter('spy', '间谍', {
  team: 'minion', firstNightOrder: 294, order: 294,
  hooks: { onFirstNight: openGrimoire, onNight: openGrimoire, onIdentityRegistration: registerAsGood },
});

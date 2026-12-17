import type { AbilityGranter, PlayerRef, PluginContext } from '@ticktale/core';
import { playerRef } from '../../ability/ability.js';
import { characterName } from '../../define-character.js';
import { concealedMagicians } from '../magician/legion.js';

const TRANSFER = ['fearmonger', 'goblin', 'scarlet-woman', 'spy', 'wraith'];

function adjacentDemons(ctx: PluginContext, seat: number) {
  const seats = ctx.players.map(player => player.seat).sort((a, b) => a - b);
  const i = seats.indexOf(seat);
  return ctx.demons().filter(demon => (demon.actualAlive ?? demon.alive)
    && (demon.seat === seats[(i + 1) % seats.length] || demon.seat === seats[(i + seats.length - 1) % seats.length]));
}

async function replaceCharacter(ctx: PluginContext, target: PlayerRef, nextRole: string) {
  // Only the resulting perceived identity may be sent, even for a hidden replacement.
  const identities = await ctx.changeRoles([{ seat: target.seat, nextRole }]);
  const known = identities.get(target.seat);
  if (known) await ctx.informPlayer(target, { type: 'identity', ...known });
  if (nextRole !== 'marionette' || !ctx.players.some(p => p.seat === target.seat && p.role === nextRole)) return;
  if (concealedMagicians(ctx).size || ctx.abilityProviders('poppygrower').some(p =>
    p.alive && ctx.abilityIsEffective(p, 'poppygrower'))) return;
  // Only disclose the new neighbor. Replaying team recognition would reveal unrelated players.
  for (const demon of adjacentDemons(ctx, target.seat)) {
    if (demon.team === 'demon' && demon.role !== 'legion') {
      await ctx.informPlayer(playerRef(demon), { type: 'playerRole', player: { seat: target.seat }, role: nextRole });
    }
  }
}

/** These jinxes change who receives the ability, rather than the Plague Doctor's character. */
export async function applyPlagueDoctorGrantJinx(ctx: PluginContext, role: string, granter?: AbilityGranter): Promise<boolean> {
  if (TRANSFER.includes(role)) {
    const candidates = ctx.players.filter(p => p.team === 'minion');
    if (!candidates.length) return true;
    const name = characterName(role);
    const [chosen] = candidates.length === 1 ? candidates : await ctx.storyteller.decide({ type: 'choosePlayer',
      choiceContext: `说书人选定的${name ?? '能力'}接收者`, prompt: `请选择一名爪牙，让其获得${name ? name + '的' : '这项'}能力。`, candidates: candidates.map(playerRef), count: { min: 1, max: 1 } });
    if (chosen && ctx.players.some(player => player.seat === chosen.seat && player.team === 'minion')) {
      const grant = await ctx.grantAbility!({ seat: chosen.seat, role, impairmentMode: 'owner', persistAfterGranterDeath: true, ...(granter ? { granter } : {}) });
      // Acquisition hooks can revoke or redirect a grant before it returns.
      if (grant.mode === 'actual' && ctx.grantedAbilities?.some(current => current.id === grant.id)) {
        await ctx.informPlayer(chosen, { type: 'abilityGrant', role: grant.role, direction: 'received' });
      }
    }
    return true;
  }
  if (role === 'baron') {
    const available = () => ctx.scriptRoles.filter(r => r.team === 'outsider' && !ctx.players.some(p => p.role === r.id));
    const candidates = ctx.players.filter(p => p.seat !== ctx.self.seat && available().some(r => ctx.interactions.allowsRoleChange(p, r.id)));
    const max = Math.min(2, candidates.length, available().length);
    if (!max) return true;
    const targets = await ctx.storyteller.decide({ type: 'choosePlayer', choiceContext: '男爵选定的换角对象', prompt: `男爵 · 请选择至多${max === 1 ? '一' : '两'}名玩家变成外来者，也可以不选。`, candidates: candidates.map(playerRef), count: { min: 0, max } });
    for (const [index, target] of targets.entries()) {
      const pool = available().filter(r => ctx.interactions.allowsRoleChange(target, r.id));
      if (!pool.length) continue;
      const chosen = await ctx.storyteller.decide({ type: 'chooseRole', choiceIndex: index + 1, choiceTotal: targets.length,
        choiceContext: `为${target.seat}号指定的外来者`, prompt: `要让${target.seat}号变成哪位外来者？`, candidates: pool.map(r => ({ ...r, name: characterName(r.id) ?? r.id })) });
      await replaceCharacter(ctx, target, chosen.id);
    }
    return true;
  }
  if (role === 'boomdandy' || role === 'eviltwin' || role === 'marionette') {
    let candidates = ctx.players.filter(p => p.seat !== ctx.self.seat && p.role !== role && ctx.interactions.allowsRoleChange(p, role));
    if (role === 'marionette') {
      candidates = candidates.filter(p => p.alignment === 'good' && adjacentDemons(ctx, p.seat).length > 0);
    }
    if (!candidates.length) return true;
    const prompt = role === 'marionette' ? '请选择恶魔的一名善良邻座，让其成为提线木偶。' : `要让谁变成${characterName(role) ?? '这个角色'}？`;
    const [chosen] = candidates.length === 1 ? candidates : await ctx.storyteller.decide({ type: 'choosePlayer',
      choiceContext: `说书人指定变为${characterName(role) ?? '新角色'}的玩家`, prompt, candidates: candidates.map(playerRef), count: { min: 1, max: 1 } });
    if (chosen) await replaceCharacter(ctx, chosen, role);
    return true;
  }
  return false;
}

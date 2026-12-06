import type { NightContext, PlayerRef } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { characterName, defineCharacter } from '../define-character.js';
import { scheduleDemonSetup } from './first-night.js';

/** 仅脚本确有可在一夜多杀的恶魔时，允许不在场分支伪装多刀。 */
const MULTI_KILL_DEMONS = new Set(['shabaloth', 'po', 'alhadikhia', 'al-hadikhia', 'yaggababble']);

async function killCharacter(ctx: NightContext): Promise<void> {
  if (!ctx.ability.active) return;
  await ctx.action.run('kill', async () => {
    const chosen = await ctx.choose.role({ prompt: '奥赫：选择一个角色；在场时该角色死亡，不在场时由说书人决定死亡玩家', candidates: ctx.scriptRoles.map(role => ({ ...role, name: characterName(role.id) ?? role.id })) });
    if (impaired(ctx) || !ctx.ability.active) {
      ctx.attack.record({ kind: 'attack', targets: [], selectedRole: chosen.id });
      await confirmAction(ctx, { action: 'kill-character', chosenRole: chosen.id, impaired: true }, { confirmationPolicy: 'routine' });
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired' });
      return;
    }
    const matches: PlayerRef[] = [];
    for (const player of ctx.players) {
      if ((await ctx.registration.identity(player, 'role', 'selectedRole')).role === chosen.id) matches.push(playerRef(player));
    }
    const targets = matches.length === 1 ? matches : await ctx.storyteller.decide({
      type: 'choosePlayer', prompt: matches.length ? '奥赫：同角色有多名玩家，选择其中一名死亡' : '奥赫：所选角色不在场，由说书人选择死亡玩家',
      candidates: matches.length ? matches : ctx.players.map(playerRef),
      count: { min: 1, max: matches.length || !ctx.scriptRoles.some(role => role.team === 'demon' && MULTI_KILL_DEMONS.has(role.id)) ? 1 : ctx.players.length },
    });
    ctx.attack.record({ kind: 'attack', targets: targets.map(target => target.seat), selectedRole: chosen.id });
    let deaths = 0;
    for (const target of targets) {
      if (matches.length === 1) await confirmAction(ctx, { action: 'kill-character', chosenRole: chosen.id, targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target, { tags: ['demon-ability'] }) }, { confirmationPolicy: 'routine' });
      if (impaired(ctx) || !ctx.ability.active) break;
      const result = await ctx.kill(target, { tags: ['demon-ability'] });
      deaths += result.actuallyDied.length;
    }
    ctx.action.resolve({ outcome: deaths ? 'effective' : 'noChange' });
  });
}

export const ojo = defineCharacter('ojo', '奥赫', { team: 'demon', order: 172, hooks: { onNight: killCharacter, onNightSchedule: scheduleDemonSetup } });

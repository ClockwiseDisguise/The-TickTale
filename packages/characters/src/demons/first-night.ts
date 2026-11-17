import type { NightContext, PlayerRef } from '@ticktale/core';
import { playerRef } from '../ability/ability.js';
import { characterName } from '../define-character.js';
/** Team recognition and bluff knowledge remain available even when the Demon is impaired. */
export async function learnDemonSetup(ctx: NightContext): Promise<void> {
  return ctx.action.run('recognition', async () => {
    const minions: PlayerRef[] = [];
    const inPlay = new Set<string>();
    for (const player of ctx.players) {
      const truth = player;
      inPlay.add(truth.role);
      if (truth.team === 'minion')
        minions.push(playerRef(player));
    }
    const demon = playerRef(ctx.self);
    for (const audience of ['minions', 'demon'] as const) {
      if (audience === 'minions' && !minions.length)
        continue;
      await ctx.storyteller.decide({
        type: 'freeform',
        prompt: audience === 'minions' ? '向爪牙展示恶魔与其他爪牙' : '向恶魔展示爪牙',
        form: {
          type: 'recognition', audience, demon, minions
        },
        schema: {
          parse(answer: unknown) {
            if (answer !== true)
              throw new Error('confirm recognition before sending');
            return true;
          },
        },
      });
      for (const recipient of audience === 'minions' ? minions : [demon]) {
        await ctx.informPlayer(recipient, {
          type: 'evilRecognition', demon: {
            seat: demon.seat
          }, minions: minions.map(p => ({
            seat: p.seat
          }))
        });
      }
    }
    const roles = ctx.scriptRoles
      .filter(role => (role.team === 'townsfolk' || role.team === 'outsider') && !inPlay.has(role.id))
      .map(role => ({
        id: role.id, name: characterName(role.id) ?? role.id, team: role.team
      }));
    const bluffs = await ctx.storyteller.decide({
      type: 'freeform',
      prompt: '恶魔首夜：选择三个不在场的善良角色作为伪装',
      form: {
        type: 'bluffs', roles, count: 3
      },
      schema: {
        parse(answer: unknown): readonly string[] {
          if (!Array.isArray(answer) || answer.length !== 3 || new Set(answer).size !== 3 ||
            !answer.every(id => typeof id === 'string' && roles.some(role => role.id === id))) {
            throw new Error('choose three distinct non-in-play good bluff roles');
          }
          return [...answer];
        },
      },
    });
    await ctx.informPlayer(demon, {
      type: 'demonBluffs', bluffs: [...bluffs]
    });
    ctx.action.resolve({
      outcome: 'effective'
    });
  });
}

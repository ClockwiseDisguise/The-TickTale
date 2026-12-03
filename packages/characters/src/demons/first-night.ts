import type { NightContext, NightSchedulePlanner } from '@ticktale/core';
import { playerRef } from '../ability/ability.js';
import { characterName } from '../define-character.js';
/** Team recognition and bluff knowledge remain available even when the Demon is impaired. */
async function learnRecognition(ctx: NightContext, audience: 'minions' | 'demon'): Promise<void> {
  return ctx.action.run('recognition', async () => {
    const minions = ctx.players.filter(player => player.team === 'minion').map(playerRef);
    const demon = playerRef(ctx.self);
    if (audience !== 'minions' || minions.length) {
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
    ctx.action.resolve({ outcome: 'effective' });
  });
}

async function learnBluffs(ctx: NightContext): Promise<void> {
  return ctx.action.run('recognition', async () => {
    const inPlay = new Set(ctx.players.map(player => player.role));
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
    await ctx.informPlayer(playerRef(ctx.self), {
      type: 'demonBluffs', bluffs: [...bluffs]
    });
    ctx.action.resolve({
      outcome: 'effective'
    });
  });
}

/** Every delivery has its own authoritative queue entry, including each Demon's bluffs. */
export const scheduleDemonSetup: NightSchedulePlanner = view => {
  if (view.nightNumber !== 1) return [];
  const minions = view.players.filter(player => player.team === 'minion').map(player => player.seat);
  return [
    ...(minions.length ? [{ order: 14, action: (ctx: NightContext) => learnRecognition(ctx, 'minions'),
      setup: { kind: 'minionRecognition' as const, recipientSeats: minions } }] : []),
    { order: 14, action: ctx => learnRecognition(ctx, 'demon'), setup: { kind: 'demonRecognition', recipientSeats: [view.self.seat] } },
    { order: 14, action: learnBluffs, setup: { kind: 'demonBluffs', recipientSeats: [view.self.seat] } },
  ];
};

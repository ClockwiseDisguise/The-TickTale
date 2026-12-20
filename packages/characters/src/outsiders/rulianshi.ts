import type { DeathEvent, PluginContext, SystemAbility } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { countLivingPlayers } from '../ability/living-players.js';
import { defineCharacter } from '../define-character.js';

export function eligibleMortician(ctx: PluginContext, event: DeathEvent) {
  const nominator = event.executionNominator;
  return !!nominator && nominator.alive && event.tags.includes('execution') && countLivingPlayers(ctx) >= 4
    && ctx.abilityIsEffective(nominator, 'rulianshi');
}

// Win checks need the new Demon immediately. The seat learns the two facts at night.
export const successionInformation: SystemAbility = {
  id: 'system-succession',
  plan: view => view.requests.filter(r => r.systemId === 'system-succession' && r.night === view.nightNumber)
    .map(request => {
      const [seat, role, care] = request.key.split('/');
      const actorSeat = Number(seat);
      // A new caretaker may inherit a role that acts before the normal succession slot.
      return { key: request.id, actorSeat, order: care ? 1 : 136, run: async ctx => {
        const current = ctx.players.find(p => p.seat === actorSeat);
        if (!current || current.role !== role) return;
        await ctx.inform([actorSeat], { type: 'alignment', alignment: current.alignment });
        await ctx.inform([actorSeat], { type: 'identity', role, alignment: current.alignment });
        if (care) await ctx.inform([actorSeat], { type: 'permanentCaretaker' });
      } };
    }),
};

export const rulianshi = defineCharacter('rulianshi', '入殓师', {
  team: 'outsider', order: 136,
  hooks: {
    onOtherDeath: async (ctx, event) => {
      if (event.executionNominator?.seat !== ctx.self.seat || !ctx.self.alive || impaired(ctx)
          || !eligibleMortician(ctx, event)) return;
      const caretaker = ctx.demonHolder()?.seat === event.player.seat
        && ctx.interactions.informationPrerequisite('rulianshi.caretaker');
      const hosts = ctx.gameFlags.get('lleech.hosts') as Record<string, {owner:number;host:number}> | undefined;
      const leech = Object.values(hosts ?? {}).find(h => h.host === event.player.seat &&
        ctx.players.some(p => p.seat === h.owner && p.alive && ctx.abilityIsEffective(p, 'lleech')));
      const host = leech && ctx.interactions.informationPrerequisite('rulianshi.host');
      if (!caretaker && !host && event.deceasedIdentity?.team !== 'demon') return;
      const role = host ? 'lleech' : event.deceasedIdentity?.role;
      if (!role) return;
      await ctx.action.run('takeover', async () => {
        const seat = ctx.self.seat;
        if (host && leech) await ctx.gameFlags.set('rulianshi.host', { original: leech.owner, seat, night: ctx.clock.nightNumber });
        ctx.systems.request(successionInformation.id, [seat, role, caretaker ? 'care' : ''].join('/'), ctx.clock.nightNumber);
        await ctx.changeRoles([{ seat, nextRole: role, alignment: 'evil' }]);
        if (caretaker) {
          ctx.setDemonHolder(seat);
          await ctx.gameFlags.set('lil-monsta.permanentHolder', seat);
        }
        ctx.action.resolve({ outcome: 'effective', targetSeat: seat });
      });
    },
  },
});

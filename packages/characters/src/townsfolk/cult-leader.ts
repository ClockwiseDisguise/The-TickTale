import type {PluginContext, PublicClaim} from '@ticktale/core';
import {defineCharacter} from '../define-character.js';
import {confirmAction,impaired} from '../ability/ability.js';
import {actualDayUse} from '../ability/day-knowledge.js';
import {livingNeighbors} from './empath.js';

async function align(ctx: PluginContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
  const neighbors = livingNeighbors(ctx.players, ctx.self.seat);
  const options = new Set<string>();
  for (const neighbor of neighbors) options.add((await ctx.registration.identity(neighbor, 'alignment', 'evilNeighborCount')).alignment);
  // A borrowed ability may have no legal way to leave the current alignment.
  const alternative = ctx.self.alignment === 'evil' ? 'good' : 'evil';
  if (!options.has(alternative) || !ctx.interactions.allowsAlignmentChange(ctx.self, alternative)) return;
  const alignment = options.size === 1 ? [...options][0] : await ctx.storyteller.decide({type: 'chooseAlignment', prompt: '异教领袖：选择其中一名存活邻居的阵营'});
  if (alignment !== 'good' && alignment !== 'evil' || !options.has(alignment) || alignment === ctx.self.alignment) return;
  if (options.size === 1) await confirmAction(ctx, {action: 'changeAlignment', targets: [ctx.self.seat], alignment});
  if (!ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
  const currentOptions = new Set<string>();
  for (const neighbor of livingNeighbors(ctx.players, ctx.self.seat)) currentOptions.add((await ctx.registration.identity(neighbor, 'alignment', 'evilNeighborCount')).alignment);
  if (!currentOptions.has(alignment)) return;
  await ctx.changeAlignment(ctx.self, alignment);
  ctx.awakenSelf();
  await ctx.informPlayer(ctx.self, {type: 'alignment', alignment});
}

async function ceremony(ctx: PluginContext, _claim: PublicClaim): Promise<void> {
  const publicContext = ctx.simulate('cultleader', ['publicCultCeremony']);
  const answers = await publicContext.collectChoices({seats: ctx.players.map(p => p.seat), mode: 'parallel', visibility: 'public',
    choiceContext: '加入邪教', prompt: `是否加入${ctx.self.seat}号的邪教？`, questionFor: () => ({type: 'option', options: [{id: 'join', label: '是'}, {id: 'decline', label: '否'}]})});
  await ctx.triggerAbility(ctx.self, 'cultleader', {kind: 'cultJoin', source: ctx.self,
    data: [...answers].filter(([, answer]) => answer === 'join').map(([seat]) => seat)});
}

export const cultLeader = defineCharacter('cultleader', '异教领袖', {
  team: 'townsfolk', firstNightOrder: 360, order: 360,
  dayAbilities: {declarations: [{id: 'cultleader', matches: claim => claim.type === 'custom' && claim.tag === 'cultleader',
    stages: ['chat', 'nominations', 'debate'], interrupts: ['debate'], quota: {key: 'cultleader', limit: 1}, perform: ceremony}],
    actual: (ctx, id) => id === 'cultleader' ? actualDayUse(ctx, 1) : undefined,
  },
  hooks: {
    onFirstNight: align, onNight: align,
    onAbilityTriggered: async (ctx, event) => {
      if (event.kind !== 'cultJoin' || event.source.seat !== ctx.self.seat || !ctx.self.alive || !ctx.ability.active || impaired(ctx) || !Array.isArray(event.data)) return;
      const joined = new Set(event.data);
      for (const player of ctx.players) if ((await ctx.registration.identity(player, 'alignment', 'selectedRole')).alignment === 'good' && !joined.has(player.seat)) return;
      await ctx.update(d => { d.state.cultVictory = {claim: ctx.history.claims.length, winner: ctx.self.alignment}; });
    },
    winClaim: (ctx, event) => {
      const victory = ctx.state.cultVictory as {claim: number; winner: 'good' | 'evil'} | undefined;
      return event.trigger === 'publicClaim' && victory?.claim === ctx.history.claims.length ? {winner: victory.winner, reason: 'cult-joined'} : null;
    },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.cultVictory; }); },
  },
});

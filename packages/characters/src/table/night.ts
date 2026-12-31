import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, learnInformation, playerRef } from '../ability/ability.js';
import { knowledgeWindow } from '../ability/day-knowledge.js';
import { booleanRuling } from '../ability/storyteller-questions.js';
import { characterName } from '../define-character.js';
import { unrestrictedTargets } from './rules.js';
import { active, decide, declaration, onceToday, participant, removeGrants, roleChoices, ruling, targetOf, type TableAbility } from './support.js';

async function train(ctx: NightContext) {
  if (ctx.state.trained || !ctx.ability.active) return;
  const team = ctx.self.alignment === 'good' ? 'townsfolk' : 'minion';
  const candidates = roleChoices(ctx, r => r.team === team && !ctx.character(r.id)?.setup?.virtual);
  if (!candidates.length) return;
  await ctx.action.run('gainAbility', async () => {
    const role = await ctx.storyteller.decide({ type: 'chooseRole', candidates,
      prompt: '为 ' + ctx.self.seat + ' 号学徒选择一项' + (team === 'townsfolk' ? '镇民' : '爪牙') + '能力。' });
    await ctx.update(d => { d.state.trained = true; });
    await ctx.inform({ type: 'abilityGrant', role: role.id, direction: 'received' });
    if (!active(ctx)) return;
    await ctx.grantAbility?.({ role: role.id, impairmentMode: 'owner', hiddenFromOwner: true });
  });
}

const apprentice: TableAbility = {
  firstNightOrder: 5, order: 5,
  dayAbilities: {
    project(view) {
      const { entries, since } = knowledgeWindow(view);
      const origin = since.findLast(e => e.event.type === 'information.received' && e.event.recipientSeat === view.seat
        && e.event.actualMessage.type === 'abilityGrant' && e.event.actualMessage.direction === 'received');
      if (origin?.event.type !== 'information.received' || origin.event.actualMessage.type !== 'abilityGrant') return { abilities: [] };
      return view.project({ origin, entries, role: origin.event.actualMessage.role });
    },
  },
  hooks: {
    onFirstNight: train, onNight: train,
    onAbilityLost: async ctx => {
      await removeGrants(ctx);
      await ctx.update(d => { delete d.state.trained; });
    },
  },
};

const bonecollector: TableAbility = {
  order: 7,
  hooks: {
    passive: { abilitySpent: ctx => ctx.state.usesRemaining?.bonecollector === 0 },
    async onNight(ctx) {
      const dead = ctx.players.filter(p => !ctx.publiclyAlive.includes(p.seat));
      if ((!dead.length && !unrestrictedTargets(ctx)) || ctx.state.usesRemaining?.bonecollector === 0) return;
      await ctx.action.run('gainAbility', async () => {
        const target = await ctx.choose.player({ candidates: dead.map(playerRef), optional: true,
          prompt: '集骨者可以让一名死者恢复能力，直到下个黄昏。每局限一次，也可以放弃。' });
        if (!target) return;
        await confirmAction(ctx, { action: 'gainAbility', targets: [target.seat], impaired: impaired(ctx) });
        await ctx.update(d => { (d.state.usesRemaining ??= {}).bonecollector = 0; });
        const owner = ctx.players.find(p => p.seat === target.seat);
        if (!active(ctx) || !owner || owner.alive) return;
        await ctx.retainAbility(target, [owner.team], { untilDusk: true });
        await ctx.update(d => { d.state.restored = target.seat; });
        if (ctx.abilitySpent?.(target) && owner.role !== ctx.ability.role)
          await ctx.grantAbility?.({ role: owner.role, seat: owner.seat, impairmentMode: 'both',
            persistAfterOwnerDeath: true, hiddenFromOwner: true });
        else ctx.night.awaken(target, { revived: true });
      });
    },
    onDusk: removeGrants,
    async onAbilityLost(ctx) {
      await removeGrants(ctx);
      const owner = ctx.players.find(p => p.seat === ctx.state.restored);
      if (owner) await ctx.releaseRetainedAbility(owner);
    },
  },
};

const harlot: TableAbility = {
  order: 203,
  hooks: {
    async onNight(ctx) {
      const candidates = ctx.players.filter(p => ctx.publiclyAlive.includes(p.seat)).map(playerRef);
      if (!candidates.length) return;
      await ctx.action.run('visit', async () => {
        const target = await ctx.choose.player({ prompt: '流莺拜访一名存活玩家，对方可以拒绝。', candidates });
        const accepts = active(ctx) ? await decide(ctx, target.seat, '是否向流莺展示你的角色？同意后你们两人都有死亡风险。',
          [['yes', '同意拜访'], ['no', '拒绝拜访']]) === 'yes'
          : await ctx.storyteller.decide(booleanRuling('流莺能力失效，是否模拟对方接受拜访？', '同意', '拒绝'));
        if (!accepts) {
          await ctx.inform({ type: 'tableNotice', text: target.seat + ' 号拒绝了你的拜访。' });
          return;
        }
        const role = (await ctx.registration.identity(target, 'role', 'selectedRole')).role;
        await learnInformation(ctx, { type: 'playerRole', player: { seat: target.seat }, role });
        if (!active(ctx)) return;
        const die = await ctx.storyteller.decide(booleanRuling(
          '是否让流莺与接受拜访的 ' + target.seat + ' 号一起死亡？', '一起死亡', '无人死亡'));
        if (die) await ctx.killTogether(target.seat === ctx.self.seat ? [target] : [target, ctx.self]);
      });
    },
  },
};

const cacklejack: TableAbility = {
  order: 13,
  dayAbilities: { declarations: [declaration('cacklejack', { target: true })] },
  hooks: {
    async onPublicClaim(ctx, { player, claim }) {
      if (claim.type !== 'custom' || claim.tag !== 'cacklejack' || player.seat !== ctx.self.seat) return;
      const target = targetOf(ctx, claim);
      if (target && await onceToday(ctx)) await ctx.update(d => {
        d.state.exempt = target.seat;
        d.state.changeNight = ctx.clock.nightNumber;
      });
    },
    async onNight(ctx) {
      if (ctx.state.changeNight !== ctx.nightNumber || !active(ctx)) return;
      const eligible = ctx.players.filter(p => p.team !== 'traveler' && p.seat !== ctx.state.exempt);
      const target = await ruling(ctx, '笑匠已选定免除对象，请选择另一名将改变角色的玩家。', eligible);
      const owner = eligible.find(p => p.seat === target?.seat);
      if (!owner) return;
      const candidates = ctx.scriptRoles.filter(role => role.id !== owner.role && !ctx.character(role.id)?.setup?.virtual
        && !ctx.character(role.id)?.setup?.rules?.includes('replace-good-with-self') && ctx.interactions.allowsRoleChange(owner, role.id))
        .map(role => ({ ...role, name: characterName(role.id) ?? role.id }));
      if (!candidates.length) return;
      const role = await ctx.storyteller.decide({ type: 'chooseRole', candidates, prompt: '请选择 ' + owner.seat + ' 号的新角色。' });
      const identity = await ctx.changeRole(owner, role.id);
      if (identity) await ctx.informPlayer(owner, { type: 'identity', ...identity });
    },
  },
};

const jiaohuazi: TableAbility = {
  dayAbilities: { declarations: [declaration('jiaohuazi', { target: true })] },
  hooks: {
    async onPublicClaim(ctx, { player, claim }) {
      if (claim.type !== 'custom' || claim.tag !== 'jiaohuazi' || player.seat !== ctx.self.seat) return;
      const target = targetOf(ctx, claim);
      if (!target || target.seat === ctx.self.seat || !await onceToday(ctx)) return;
      const candidates = roleChoices(ctx, r => r.team !== 'demon' && !ctx.character(r.id)?.setup?.virtual);
      if (!candidates.length) return;
      const role = await ctx.chooseFor(target).role({ candidates, prompt: '为叫花子选择一个非恶魔角色。' });
      if (!active(ctx)) return;
      const grant = await ctx.storyteller.decide(booleanRuling('是否让叫花子获得' + role.name + '的能力，直到下一个黎明？',
        '授予', '不授予'));
      if (grant) await ctx.grantAbility?.({ role: role.id, hiddenFromOwner: true });
    },
    onDawn: removeGrants, onAbilityLost: removeGrants,
  },
};

async function clearCoffee(ctx: PluginContext) {
  await removeGrants(ctx);
  const target = ctx.players.find(p => p.seat === ctx.state.sober);
  if (!target) return;
  await ctx.gameFlags.set('accurateInformation:' + target.seat, false);
  await ctx.update(d => { delete d.state.sober; delete d.state.recipient; });
  await ctx.update(d => {
    for (const effect of ctx.effectsFor(target)) {
      if (effect.suspensions.some(s => s.by === ctx.ability.instanceId && s.reason === 'coffee'))
        d.effects.resume(effect.id, { reason: 'coffee' });
    }
  });
}

async function coffee(ctx: NightContext) {
  if (!active(ctx)) return;
  const candidates = ctx.players.filter(p => p.role !== ctx.ability.role);
  const chosen = await ruling(ctx, '请选择今晚受到咖啡师影响的玩家。', candidates);
  const target = candidates.find(p => p.seat === chosen?.seat);
  if (!target) return;
  const sober = await ctx.storyteller.decide(booleanRuling('选择 ' + target.seat + ' 号得到的咖啡师效果。', '清醒健康且信息正确', '额外使用能力'));
  await ctx.informAbilityPlayer(target, { type: 'tableNotice', text: '咖啡师让你在下个黄昏之前' +
    (sober ? '保持清醒健康，并获得正确信息。' : '可以额外使用一次能力。') }, { revealSource: true });
  if (!sober) {
    if (!ctx.character(target.role)?.setup?.rules?.includes('replace-good-with-self'))
      await ctx.grantAbility?.({ role: target.role, seat: target.seat, hiddenFromOwner: true, impairmentMode: 'both',
        currentNight: true });
    return;
  }
  await ctx.gameFlags.set('accurateInformation:' + target.seat, {
    seat: ctx.self.seat, role: ctx.ability.role, instance: ctx.ability.instanceId, entry: ctx.table?.entry(target.seat) ?? 0,
  });
  await ctx.update(d => {
    d.state.sober = target.seat;
    d.state.recipient = participant(ctx, target.seat);
    for (const effect of ctx.effectsFor(target)) if (effect.state !== 'ended') d.effects.suspend(effect.id, { reason: 'coffee' });
  });
}

const barista: TableAbility = {
  firstNightOrder: 1, order: 1,
  hooks: {
    onFirstNight: coffee, onNight: coffee,
    onDusk: clearCoffee, onAbilityLost: clearCoffee,
    passive: {
      effectImmunity: (ctx, intent) => active(ctx) && ctx.state.recipient === participant(ctx, intent.target.seat)
        && !intent.suspensions?.some(s => s.by === ctx.ability.instanceId && s.reason === 'coffee'),
    },
  },
};

export const nightTravelers = { apprentice, bonecollector, harlot, cacklejack, jiaohuazi, barista };

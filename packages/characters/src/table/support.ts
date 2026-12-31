import type { CharacterPlugin, DayDeclarationDefinition, PlayerRef, PluginContext, PublicClaim, Role } from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { characterName } from '../define-character.js';

export type TableAbility = Omit<CharacterPlugin, 'id' | 'team'>;

export function active(ctx: PluginContext) {
  return ctx.ability.active && ctx.ability.mode === 'actual' && !impaired(ctx);
}

export function participant(ctx: PluginContext, seat: number) {
  return seat + '/' + (ctx.table?.entry(seat) ?? 0);
}

export function declaration(id: string, options: { target?: boolean; allowDead?: boolean } = {}): DayDeclarationDefinition {
  return {
    id, matches: claim => claim.type === 'custom' && claim.tag === id,
    ...(options.allowDead ? { allowDead: true } : {}),
    quota: { key: id, limit: 1 },
    validate(claim, exists) {
      if (claim.type !== 'custom') throw new Error('声明格式不正确');
      if (options.target) {
        if (!claim.text || !/^[1-9]\d*$/.test(claim.text) || !exists(Number(claim.text))) throw new Error('请选择一名在场玩家');
      } else if (claim.text) throw new Error('此声明不需要目标');
    },
  };
}

export function targetOf(ctx: PluginContext, claim: PublicClaim) {
  if (claim.type !== 'custom') return;
  return ctx.players.find(player => player.seat === Number(claim.text));
}

export async function onceToday(ctx: PluginContext) {
  const key = 'day:' + ctx.ability.role;
  if (ctx.state[key] === ctx.clock.dayNumber) return false;
  await ctx.update(draft => { draft.state[key] = ctx.clock.dayNumber; });
  return true;
}

export function roleChoices(ctx: PluginContext, allowed: (role: PluginContext['scriptRoles'][number]) => boolean): Role[] {
  return ctx.scriptRoles.filter(role => allowed(role)
    && !ctx.character(role.id)?.setup?.rules?.includes('replace-good-with-self')
    && !ctx.interactions.informationPrerequisite('grantForbidden.' + role.id))
    .map(role => ({ ...role, name: characterName(role.id) ?? role.id }));
}

export async function ruling(ctx: PluginContext, prompt: string, candidates: readonly PlayerRef[], optional = false,
  step?: { choiceIndex: number; choiceTotal: number }) {
  if (!candidates.length) return;
  const [selected] = await ctx.storyteller.decide({
    type: 'choosePlayer', prompt, ...step, candidates: candidates.map(playerRef), count: { min: optional ? 0 : 1, max: 1 },
  });
  return selected;
}

export async function decide(ctx: PluginContext, seat: number, prompt: string, options: readonly [string, string][]) {
  const answers = await ctx.collectChoices({
    seats: [seat], mode: 'sequential', visibility: 'sealed', prompt,
    questionFor: () => ({ type: 'option', options: options.map(([id, label]) => ({ id, label })) }),
  });
  return answers.get(seat);
}

export async function removeGrants(ctx: PluginContext) {
  for (const grant of ctx.grantedAbilities ?? []) {
    if (grant.granter?.instanceId === ctx.ability.instanceId) await ctx.revokeAbility?.(grant.id);
  }
}

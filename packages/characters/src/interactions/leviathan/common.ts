import type {PluginContext} from '@ticktale/core';
export function inPlay(ctx: PluginContext, role: string): boolean {
  return ctx.abilityProviders(role).length > 0 || ctx.grantedAbilities?.some(grant => grant.role === role && grant.mode === 'actual') === true;
}
export function inScriptOrPlay(ctx: PluginContext, role: string): boolean {return ctx.scriptRoles.some(value => value.id === role) || inPlay(ctx, role);}

import type {PluginContext,RoleMutation} from '@ticktale/core';

/** An explicit Demon reconfiguration replaces the token ability after its role batch commits. */
export async function finishDemonTokenReplacement(ctx:PluginContext,previousHolder:number|undefined,mutations:readonly RoleMutation[]):Promise<void>{
  if(previousHolder===undefined||ctx.demonHolder()?.seat!==previousHolder)return;
  const changed=mutations.find(change=>change.seat===previousHolder);
  const next=changed&&ctx.character(changed.nextRole);
  if(!next||next.team!=='demon'||next.setup?.virtual)return;
  for(const grant of ctx.grantedAbilities??[]){
    const plugin=ctx.character(grant.role);
    if(grant.seat===0&&grant.mode==='actual'&&plugin?.team==='demon'&&plugin.setup?.virtual)await ctx.revokeAbility!(grant.id);
  }
  ctx.setDemonHolder(null);
}

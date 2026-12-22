import type {GameState} from '../src/domain/game-state.js';
import type {RoleId} from '../src/domain/role.js';
import type {CharacterRegistry} from '../src/plugin/plugin-registry.js';
import type {PluginState} from '../src/plugin/plugin-state.js';
import type {DecisionGateway} from '../src/ports/decision-gateway.js';
import {createDecisionGateway} from '../src/ports/decision-gateway.js';
import {createContextFactory,type ContextFactory} from '../src/engine/context.js';
import {createDeathResolver} from '../src/death/death-resolver.js';

/** Production host wiring for shared integration fixtures, including journal and choice ports. */
export function createTestHost(state:GameState,registry:CharacterRegistry,gateway:DecisionGateway=createDecisionGateway(),
  scriptRoles?: readonly RoleId[]) {
  for(const player of state.players) {
    if(!registry.has(player.role)) registry.register({id:player.role,team:'townsfolk',hooks:{}});
  }
  const pluginStates=new Map<number,PluginState>(state.players.map(player=>[player.seat,{}]));
  let factory!:ContextFactory;
  const deathResolver=createDeathResolver(state,{registry,buildContext:player=>factory.buildContext(player),buildGrantedContext:grant=>factory.buildGrantedContext!(grant)});
  factory=createContextFactory({state,registry,gateway,pluginStates,deathResolver,scriptRoles,
    random:{next:()=>0,int:()=>0,pick:items=>items[0]!,shuffle:items=>items},
  });
  return {factory,deathResolver,pluginStates,gateway};
}

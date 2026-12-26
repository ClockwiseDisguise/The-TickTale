import type {GameState} from '../src/domain/game-state.js';
import type {Player} from '../src/domain/player.js';
import type {PluginContext} from '../src/plugin/plugin-context.js';
import type {PluginState} from '../src/plugin/plugin-state.js';
import type {CharacterRegistry} from '../src/plugin/plugin-registry.js';
import {makeRegistry} from './night-test-kit.js';
import {createTestHost} from './production-test-host.js';

const hosts=new WeakMap<GameState,ReturnType<typeof createTestHost>>();
/** Mandatory context fields in local dispatcher fixtures use production journal semantics. */
export function trustedContextFields(
  game:GameState,player:Player,state:PluginState={},registry?:CharacterRegistry,
):Pick<PluginContext,'killTogether'|'checkWin'|'knownIdentityFor'|'collectChoices'|'demons'|'setDemonHolder'|'demonHolder'|'triggerAbility'|'effectsFor'|'changeRoles'|'inPreSetup'|'character'|'silenceAbility'|'releaseSilencedAbilities'|'abilityProviders'|'abilityIsEffective'|'systems'|'interactions'|'abilityInstanceIdFor'|'attack'|'self'|'players'|'state'|'ability'|'effects'|'update'|'registration'|'simulate'|'scriptRoles'|'action'|'inform'|'informPlayer'|'informAbilityPlayer'|'announce'|'announceLife'|'preview'|'clock'|'nightAwakened'|'nightExpectedAwakened'|'history'|'publiclyAlive'|'changeAlignment'|'appearDead'|'awakenSelf'|'chooseFor'|'retainAbility'|'releaseRetainedAbility'|'gameFlags'|'nightDeathPolicy'|'informationPolicy'> {
  let host=hosts.get(game);
  if(!host) {host=createTestHost(game,registry??makeRegistry([]));hosts.set(game,host);}
  host.pluginStates.set(player.seat,state);
  return host.factory.buildContext(player);
}

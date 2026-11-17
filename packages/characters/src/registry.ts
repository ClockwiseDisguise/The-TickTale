import { pukka } from './demons/pukka.js';
import { assertCharacterContracts, type CharacterPlugin, type CharacterRegistry, type RoleId, type Team, } from '@ticktale/core';
import { imp } from './demons/imp.js';
import { baron } from './minions/baron.js';
import { poisoner } from './minions/poisoner.js';
import { scarletWoman } from './minions/scarlet-woman.js';
import { spy } from './minions/spy.js';
import { acrobat } from './outsiders/acrobat.js';
import { butler } from './outsiders/butler.js';
import { drunk } from './outsiders/drunk.js';
import { heretic } from './outsiders/heretic.js';
import { klutz } from './outsiders/klutz.js';
import { moonchild } from './outsiders/moonchild.js';
import { recluse } from './outsiders/recluse.js';
import { saint } from './outsiders/saint.js';
import { sweetheart } from './outsiders/sweetheart.js';
import { chef } from './townsfolk/chef.js';
import { clockmaker } from './townsfolk/clockmaker.js';
import { empath } from './townsfolk/empath.js';
import { fortuneTeller } from './townsfolk/fortune-teller.js';
import { grandmother } from './townsfolk/grandmother.js';
import { investigator } from './townsfolk/investigator.js';
import { librarian } from './townsfolk/librarian.js';
import { mayor } from './townsfolk/mayor.js';
import { monk } from './townsfolk/monk.js';
import { oracle } from './townsfolk/oracle.js';
import { ravenkeeper } from './townsfolk/ravenkeeper.js';
import { slayer } from './townsfolk/slayer.js';
import { soldier } from './townsfolk/soldier.js';
import { undertaker } from './townsfolk/undertaker.js';
import { virgin } from './townsfolk/virgin.js';
import { washerwoman } from './townsfolk/washerwoman.js';
/**
* 通用注册表实现：宿主夜间运行时只按接口消费（plugin-registry.ts）。
*/
export function createCharacterRegistry(plugins: readonly CharacterPlugin[] = []): CharacterRegistry {
  const byId = new Map<RoleId, CharacterPlugin>(plugins.map((plugin) => [plugin.id, plugin]));
  const actionValue = (plugin: CharacterPlugin, firstNight: boolean): number | undefined => (firstNight ? plugin.firstNightOrder : plugin.order);
  return {
    register: (plugin) => {
      byId.set(plugin.id, plugin);
    },
    get: (id) => byId.get(id),
    has: (id) => byId.has(id),
    all: () => [...byId.values()],
    byTeam: (team: Team) => [...byId.values()].filter((plugin) => plugin.team === team),
    byActionValue: (firstNight) => [...byId.values()]
      .filter((plugin) => actionValue(plugin, firstNight) !== undefined)
      .sort((a, b) => actionValue(a, firstNight)! - actionValue(b, firstNight)!),
  };
}
/**
* 官方角色静态清单。随角色逐批落地：每个角色一个文件，按阵营归入
* townsfolk / outsiders / minions / demons / travelers / fabled 目录后，
* 在此聚合。空的清单是合法起点——注册表与契约测试先于首个角色就位。
*/
export const officialCharacters: readonly CharacterPlugin[] = Object.freeze([
  washerwoman,
  librarian,
  investigator,
  chef,
  clockmaker,
  empath,
  fortuneTeller,
  grandmother,
  undertaker,
  monk,
  oracle,
  ravenkeeper,
  virgin,
  slayer,
  soldier,
  mayor,
  drunk,
  butler,
  recluse,
  saint,
  moonchild,
  klutz,
  sweetheart,
  acrobat,
  heretic,
  baron,
  poisoner,
  spy,
  scarletWoman,
  imp,
  pukka,
]);
/**
* 官方角色注册表。官方集合是封闭清单，构造时整表过契约校验：
* id 重复、夜槽位冲突（order / firstNightOrder）这类跨角色问题在
* 组合根拿到注册表之前就暴露，而不是等到第一次夜晚调度。
*/
export function createOfficialRegistry(): CharacterRegistry {
  assertCharacterContracts(officialCharacters);
  return createCharacterRegistry(officialCharacters);
}

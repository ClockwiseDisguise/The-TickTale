import { assertCharacterContract, type CharacterPlugin, type RoleId, } from '@ticktale/core';
/**
* 角色插件声明入口：除 id 与中文名外的字段与 `CharacterPlugin` 一致，
* 行动值（order / firstNightOrder）由插件自己声明。声明值与
* docs/reference/rules/CharacterSkills.md「行动顺序」表对应行的镜像一致性由本包测试
* （test/character-doc.test.ts）强制；带夜钩却缺行动值的情况由契约
* `unscheduled-hook` 在声明处立即失败。
*/
export type CharacterDefinition = Omit<CharacterPlugin, 'id'>;
/**
* id ↔ 中文名目录，随 `defineCharacter` 调用建立。插件契约不允许携带
* `name` 字段，展示名称与文档表镜像校验（以表中原文为键）都经这里换算。
*/
const nameById = new Map<RoleId, string>();
const idByName = new Map<string, RoleId>();
/**
* 声明并注册一个官方角色：整条声明过契约校验（失败在模块加载即抛出）、
* 登记 id↔中文名目录。跨角色的 id 重复与夜槽位冲突由
* `createOfficialRegistry` 对整份官方清单校验。
*/
export function defineCharacter(id: RoleId, name: string, definition: CharacterDefinition): CharacterPlugin {
  if (name.trim().length === 0 || name !== name.trim()) {
    throw new Error(`角色 ${id} 的中文名必须是修剪过的非空字符串，收到 ${JSON.stringify(name)}`);
  }
  const nameOwner = nameById.get(id);
  if (nameOwner !== undefined) {
    throw new Error(`角色 id ${JSON.stringify(id)} 已被「${nameOwner}」注册`);
  }
  const idOwner = idByName.get(name);
  if (idOwner !== undefined) {
    throw new Error(`角色名「${name}」已被 ${JSON.stringify(idOwner)} 注册`);
  }
  // 普通能力默认在进入首夜后初始化。发牌期只有明确声明的认知身份可以提问。
  const { hooks, setup } = definition;
  const plugin: CharacterPlugin = {
    id, ...definition,
    ...(hooks.onSetup && !hooks.onDealIdentity
      ? { setup: { initialization: 'beforeFirstNight' as const, ...setup } } : {}),
  };
  assertCharacterContract(plugin);
  nameById.set(id, name);
  idByName.set(name, id);
  return plugin;
}
/** 中文名 by id；未注册的 id 返回 undefined。 */
export function characterName(id: RoleId): string | undefined {
  return nameById.get(id);
}
/** id by 中文名（CharacterSkills.md 行动顺序表的键，即表内原文）；未注册返回 undefined。 */
export function characterId(name: string): RoleId | undefined {
  return idByName.get(name);
}

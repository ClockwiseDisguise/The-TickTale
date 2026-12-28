import type { CharacterPlugin } from '../plugin/character-plugin.js';

/** 只看实际预设的角色声明。剧本候选、伪装和借来的能力不参与制袋。 */
export function requiresAllGood(character: CharacterPlugin | undefined): boolean {
  return character?.setup?.rules?.includes('no-evil-characters') ?? false;
}

/** 延迟分配邪恶席位、引入虚拟恶魔或整体替换善良角色都会使这份初始配置失效。 */
export function incompatibleWithAllGood(character: CharacterPlugin | undefined): boolean {
  return character?.team === 'minion' || character?.team === 'demon'
    || !!character?.setup?.deferredMinionSetup || !!character?.setup?.virtual
    || !!character?.setup?.rules?.includes('replace-good-with-self');
}

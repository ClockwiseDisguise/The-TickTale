import type { PluginContext } from '@ticktale/core';
import { characterName } from '../define-character.js';

type BluffContext = Pick<PluginContext, 'scriptRoles' | 'players' | 'storyteller'>;

/** 小剧本只发能提供的不同角色，零候选时不创建无法提交的决策。 */
export function bluffPool(ctx: BluffContext, allowInPlay = false) {
  const inPlay = new Set(ctx.players.map(player => player.role));
  const roles = ctx.scriptRoles
    .filter(role => (role.team === 'townsfolk' || role.team === 'outsider') && (allowInPlay || !inPlay.has(role.id)))
    .map(role => ({ ...role, name: characterName(role.id) ?? role.id }));
  const count = Math.min(3, roles.length);
  function parse(value: unknown): string[] {
    if (!Array.isArray(value) || value.length !== count || new Set(value).size !== count
      || !value.every(id => typeof id === 'string' && roles.some(role => role.id === id))) {
      throw new Error(`请选择 ${count} 个不同的可用善良角色。`);
    }
    return [...value];
  }
  return { roles, count, parse, inPlay };
}

export async function chooseBluffs(ctx: BluffContext, source: '恶魔首夜' | '召唤师' | '疯子首夜') {
  const fake = source === '疯子首夜';
  const { roles, count, parse } = bluffPool(ctx, fake);
  if (!count) return [];
  return ctx.storyteller.decide({
    type: 'freeform',
    prompt: fake ? `疯子首夜：选择 ${count} 个善良角色作为假伪装，允许在场角色`
      : `${source}：选择 ${count} 个不在场的善良角色作为伪装`,
    form: { type: 'bluffs', roles, count }, schema: { parse },
  });
}

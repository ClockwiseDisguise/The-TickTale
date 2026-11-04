import { describe, expect, it } from 'vitest';
import { validateCharacterContracts, type CharacterPlugin } from '@ticktale/core';
import { characterId, characterName, defineCharacter } from '../src/define-character.js';
import {
  createCharacterRegistry,
  createOfficialRegistry,
  officialCharacters,
} from '../src/registry.js';

interface RoleSpec {
  team?: CharacterPlugin['team'];
  order?: number;
  firstNightOrder?: number;
}

/** 构造通过契约校验的最小插件声明：夜钩与对应行动值成对出现。 */
function plugin(id: string, spec: RoleSpec = {}): CharacterPlugin {
  return {
    id,
    team: spec.team ?? 'townsfolk',
    ...(spec.firstNightOrder !== undefined
      ? { firstNightOrder: spec.firstNightOrder }
      : {}),
    ...(spec.order !== undefined ? { order: spec.order } : {}),
    hooks: {
      ...(spec.firstNightOrder !== undefined
        ? { onFirstNight: async () => {} }
        : {}),
      ...(spec.order !== undefined ? { onNight: async () => {} } : {}),
    },
  };
}

describe('createCharacterRegistry', () => {
  it('按 id 注册与查找', () => {
    const registry = createCharacterRegistry([plugin('washerwoman')]);

    expect(registry.has('washerwoman')).toBe(true);
    expect(registry.get('washerwoman')?.id).toBe('washerwoman');
    expect(registry.has('empath')).toBe(false);
  });

  it('register 覆盖同 id 的旧声明', () => {
    const registry = createCharacterRegistry();
    registry.register(plugin('chef', { order: 132 }));
    registry.register(plugin('chef', { order: 134 }));

    expect(registry.all()).toHaveLength(1);
    expect(registry.get('chef')?.order).toBe(134);
  });

  it('byTeam 按阵营过滤', () => {
    const registry = createCharacterRegistry([
      plugin('washerwoman', { team: 'townsfolk' }),
      plugin('butler', { team: 'outsider' }),
      plugin('poisoner', { team: 'minion' }),
    ]);

    expect(registry.byTeam('townsfolk').map((p) => p.id)).toEqual(['washerwoman']);
    expect(registry.byTeam('demon')).toEqual([]);
  });

  it('byActionValue 按当夜对应列升序排列且跳过无槽位角色', () => {
    const registry = createCharacterRegistry([
      plugin('late', { order: 250, firstNightOrder: 20 }),
      plugin('slotless'),
      plugin('early', { order: 244 }),
      plugin('first-only', { firstNightOrder: 10 }),
    ]);

    expect(registry.byActionValue(false).map((p) => p.id)).toEqual(['early', 'late']);
    expect(registry.byActionValue(true).map((p) => p.id)).toEqual([
      'first-only',
      'late',
    ]);
  });
});

describe('official registry', () => {
  it('官方集合整表通过契约校验（id 唯一、钩子合法、夜槽位唯一）', () => {
    const result = validateCharacterContracts(officialCharacters);
    expect(result.issues).toEqual([]);
  });

  it('构造出的注册表与静态清单一致', () => {
    const registry = createOfficialRegistry();

    expect(registry.all()).toHaveLength(officialCharacters.length);
    for (const character of officialCharacters) {
      expect(registry.get(character.id)).toBe(character);
    }
  });
});

describe('defineCharacter', () => {
  it('行动值由声明直接给出，并登记 id↔中文名目录', () => {
    const washerwoman = defineCharacter('define-test-washerwoman', '测试洗衣妇', {
      team: 'townsfolk',
      firstNightOrder: 126,
      hooks: { onFirstNight: async () => {} },
    });

    expect(washerwoman.firstNightOrder).toBe(126);
    expect(washerwoman.order).toBeUndefined();
    expect(characterId('测试洗衣妇')).toBe('define-test-washerwoman');
    expect(characterName('define-test-washerwoman')).toBe('测试洗衣妇');
  });

  it('无夜槽角色不声明行动值即可（声明值与文档表的一致性由镜像测试把关）', () => {
    const soldier = defineCharacter('define-test-soldier', '测试士兵', {
      team: 'townsfolk',
      hooks: {},
    });
    expect(soldier.order).toBeUndefined();
    expect(soldier.firstNightOrder).toBeUndefined();
  });

  it('同 id 或同名重复注册报错', () => {
    expect(() =>
      defineCharacter('define-test-washerwoman', '士兵', {
        team: 'townsfolk',
        hooks: {},
      }),
    ).toThrow(/已被/);
    expect(() =>
      defineCharacter('define-test-other', '测试洗衣妇', {
        team: 'townsfolk',
        hooks: {},
      }),
    ).toThrow(/已被/);
  });

  it('声明在定义时过契约校验：带夜钩却缺行动值立即失败', () => {
    // 图书管理员只有首夜槽位，onNight 钩子没有 order 支撑 → unscheduled-hook
    expect(() =>
      defineCharacter('define-test-unscheduled', '测试图书管理员', {
        team: 'townsfolk',
        hooks: { onNight: async () => {} },
      }),
    ).toThrow(/requires order/);
  });
});

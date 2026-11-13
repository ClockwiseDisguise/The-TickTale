import { describe, expect, it } from 'vitest';
import { characterName } from '../src/define-character.js';
import { officialCharacters } from '../src/registry.js';
import { compareWithDocTable, loadActionOrderTable, parseActionOrderTable, type ImplementedCharacter, } from './character-doc-table.js';
const table = loadActionOrderTable();
describe('CharacterSkills.md 行动顺序表（表自身合法性）', () => {
  it('解析出全部条目，每条至少一个非负安全整数行动值', () => {
    expect(table.size).toBeGreaterThan(0);
    for (const [name, entry] of table) {
      const values = [entry.firstNightOrder, entry.order];
      expect(values.some((value) => value !== undefined), name).toBe(true);
      for (const value of values) {
        if (value === undefined)
          continue;
        expect(Number.isSafeInteger(value) && value >= 0, `${name}: ${value}`).toBe(true);
      }
    }
  });
  it('键是修剪过的非空名称，不含列表分隔符', () => {
    for (const name of table.keys()) {
      expect(name.trim().length > 0, name).toBe(true);
      expect(name, name).toBe(name.trim());
      expect(name, name).not.toMatch(/[、；;，]/);
    }
  });
  it('酒鬼占首夜槽位 0（宿主在伪装角色的行动值处补插行动）', () => {
    expect(table.get('酒鬼')).toEqual({
      firstNightOrder: 0
    });
  });
  it('同列行动值全局唯一（解析器已按冲突抛错，这里金丝雀抽查）', () => {
    expect(table.get('洗衣妇')).toEqual({
      firstNightOrder: 126
    });
    expect(table.get('巡山人')).toEqual({
      firstNightOrder: 124, order: 246
    });
    expect(table.get('国王')).toEqual({
      firstNightOrder: 32, order: 286
    });
  });
});
describe('已实现角色与文档表镜像', () => {
  it('官方清单里每个角色的名称与行动值和文档表一致', () => {
    const characters: ImplementedCharacter[] = officialCharacters.map((plugin) => ({
      id: plugin.id,
      name: characterName(plugin.id),
      ...(plugin.firstNightOrder !== undefined ? {
        firstNightOrder: plugin.firstNightOrder
      } : {}),
      ...(plugin.order !== undefined ? {
        order: plugin.order
      } : {}),
    }));
    expect(compareWithDocTable(table, characters)).toEqual([]);
  });
});
describe('镜像比对逻辑（以合成角色覆盖官方清单尚未落地的情况）', () => {
  const syntheticTable = parseActionOrderTable([
    '| 行动顺序 | 行动值 | 首夜行动顺序 | 其他夜晚行动顺序 |',
    '|---|---|---|---|',
    '| 0 | 126 | 洗衣妇 |  |',
    '| 1 | 68 | 侍臣 | 侍臣 |',
  ].join('\n'));
  it('数值抄错、漏抄槽位、槽位凭空、目录缺名都能发现', () => {
    const issues = compareWithDocTable(syntheticTable, [
      {
        id: 'typo-value', name: '洗衣妇', firstNightOrder: 127
      },
      {
        id: 'missing-slot', name: '侍臣', firstNightOrder: 68
      },
      {
        id: 'bogus-slot', name: '洗衣妇', firstNightOrder: 126, order: 68
      },
      {
        id: 'uncatalogued', name: undefined, order: 68
      },
    ]);
    expect(issues.map((issue) => issue.describe)).toEqual([
      expect.stringMatching(/洗衣妇.*firstNightOrder.*插件 127，表中 126/),
      expect.stringMatching(/侍臣.*order.*插件 undefined，表中 68/),
      expect.stringMatching(/洗衣妇.*order.*插件 68，表中 undefined/),
      expect.stringMatching(/uncatalogued.*未登记中文名目录/),
    ]);
  });
  it('声明槽位但表中无行报出；无夜槽角色表中无行视为一致', () => {
    const issues = compareWithDocTable(syntheticTable, [
      {
        id: 'typo-name', name: '洗衣服', firstNightOrder: 126
      },
      {
        id: 'soldier', name: '士兵'
      },
    ]);
    expect(issues.map((issue) => issue.describe)).toEqual([
      expect.stringMatching(/typo-name.*洗衣服.*声明了夜槽位但不在/),
    ]);
  });
});
describe('解析器防呆（合成表格）', () => {
  const table_ = (rows: readonly string[]): string => ['| 行动顺序 | 行动值 | 首夜行动顺序 | 其他夜晚行动顺序 |', '|---|---|---|---|', ...rows].join('\n');
  it('同列行动值冲突抛错', () => {
    expect(() => parseActionOrderTable(table_(['| 0 | 126 | 洗衣妇 |  |', '| 1 | 126 | 厨师 |  |']))).toThrow(/126.*已被/);
  });
  it('单元格疑似多个名称抛错', () => {
    expect(() => parseActionOrderTable(table_(['| 0 | 126 | 洗衣妇、厨师 |  |']))).toThrow(/疑似包含多个名称/);
  });
  it('只有备注没有名称抛错；找不到表抛错', () => {
    expect(() => parseActionOrderTable(table_(['| 0 | 126 | （说书人代打） |  |']))).toThrow(/只有备注没有名称/);
    expect(() => parseActionOrderTable('# 行动顺序\n\n没有表')).toThrow(/找不到「行动顺序」表/);
  });
});

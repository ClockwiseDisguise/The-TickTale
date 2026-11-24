import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
/**
* docs/reference/rules/CharacterSkills.md「行动顺序」表的镜像校验助手（仅测试使用）：
* 解析表本身并对照已实现插件。行动顺序数值的事实来源是插件声明，
* 文档表是跨角色的全局参照；两侧一致性由本助手的消费测试强制。
*/
export interface DocOrderEntry {
  /** 首夜行动值（「首夜行动顺序」列）。 */
  readonly firstNightOrder?: number;
  /** 其他夜晚行动值（「其他夜晚行动顺序」列）。 */
  readonly order?: number;
}
/** 镜像比对的一条不一致；`describe` 为中文描述便于直接读失败信息。 */
export interface MirrorIssue {
  readonly describe: string;
}
/**
* 解析「行动顺序」表。只做镜像——不改写名称、不排序、不补默认值；
* 同一角色首夜与其他夜槽位可出现在不同行（如巡山人），按名称合并；
* 同列重复名称或重复行动值视为源表结构错误，直接抛出。
*/
export function parseActionOrderTable(markdown: string): ReadonlyMap<string, DocOrderEntry> {
  const lines = markdown.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) => /^\|\s*行动顺序\s*\|/.test(line));
  if (headerIndex < 0) {
    throw new Error('CharacterSkills.md 中找不到「行动顺序」表');
  }
  const entries = new Map<string, DocOrderEntry & {
    firstNightOrder?: number;
    order?: number;
  }>();
  const seenByColumn = {
    firstNightOrder: new Map<number, string>(), order: new Map<number, string>()
  };
  function parseNameCell(cell: string, rowLabel: string): {
    name: string;
    remark?: string;
  } | null {
    if (cell === '')
      return null;
    let name = cell;
    let remark: string | undefined;
    for (const match of cell.matchAll(/（[^）]*）/g)) {
      remark = (remark === undefined ? '' : `${remark}；`) + match[0].slice(1, -1);
      name = name.replace(match[0], '');
    }
    name = name.trim();
    if (name === '') {
      throw new Error(`${rowLabel}：单元格 ${JSON.stringify(cell)} 只有备注没有名称`);
    }
    if (name !== name.trim() || /[、；;，]/.test(name)) {
      throw new Error(`${rowLabel}：单元格 ${JSON.stringify(cell)} 疑似包含多个名称`);
    }
    return {
      name, remark
    };
  }
  function addEntry(parsed: {
    name: string;
  }, column: 'firstNightOrder' | 'order', value: number, rowLabel: string): void {
    const { name } = parsed;
    const valueOwner = seenByColumn[column].get(value);
    if (valueOwner !== undefined && valueOwner !== name) {
      throw new Error(`${rowLabel}：${column} ${value} 已被「${valueOwner}」占用`);
    }
    seenByColumn[column].set(value, name);
    const existing = entries.get(name);
    if (existing !== undefined) {
      if (existing[column] !== undefined) {
        throw new Error(`${rowLabel}：「${name}」在 ${column} 列出现第二次`);
      }
      existing[column] = value;
      return;
    }
    entries.set(name, column === 'firstNightOrder' ? {
      firstNightOrder: value
    } : {
      order: value
    });
  }
  for (let index = headerIndex + 2; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || !line.startsWith('|'))
      break;
    const cells = line.split('|').map((cell) => cell.trim());
    // split 产出 ['', 行动顺序, 行动值, 首夜名称, 其他夜名称, '']
    const orderCell = cells[1];
    const valueCell = cells[2];
    const firstNightCell = cells[3];
    const otherNightCell = cells[4];
    if (cells.length !== 6 ||
      orderCell === undefined ||
      valueCell === undefined ||
      firstNightCell === undefined ||
      otherNightCell === undefined) {
      throw new Error(`第 ${index + 1} 行不是四列的表行：${JSON.stringify(line)}`);
    }
    const rowLabel = `行动顺序表第 ${orderCell} 行`;
    const value = Number(valueCell);
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`${rowLabel}：行动值 ${JSON.stringify(valueCell)} 不是非负整数`);
    }
    const firstNight = parseNameCell(firstNightCell, rowLabel);
    if (firstNight !== null) {
      addEntry(firstNight, 'firstNightOrder', value, rowLabel);
    }
    const otherNight = parseNameCell(otherNightCell, rowLabel);
    if (otherNight !== null) {
      addEntry(otherNight, 'order', value, rowLabel);
    }
  }
  if (entries.size === 0) {
    throw new Error('「行动顺序」表没有解析出任何条目');
  }
  return entries;
}
/** docs/reference/rules/CharacterSkills.md 中「行动顺序」表的当前内容。 */
export function loadActionOrderTable(): ReadonlyMap<string, DocOrderEntry> {
  const docPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs', 'reference', 'rules', 'CharacterSkills.md');
  return parseActionOrderTable(readFileSync(docPath, 'utf8'));
}
/** 参与镜像比对的已实现角色快照：插件行动值 + 经目录换算的表中原文中文名。 */
export interface ImplementedCharacter {
  readonly id: string;
  /** 中文名（表中原文）；undefined 表示目录里没登记。 */
  readonly name: string | undefined;
  readonly order?: number;
  readonly firstNightOrder?: number;
}
/**
* 已实现角色与文档表逐行比对。名称笔误、槽位数值不一致、表中有槽位
* 而插件未声明（漏抄）都产出 issue；角色在表中确无行且未声明槽位
* （无夜槽角色，如士兵）则一致。
*/
export function compareWithDocTable(table: ReadonlyMap<string, DocOrderEntry>, characters: readonly ImplementedCharacter[]): MirrorIssue[] {
  const issues: MirrorIssue[] = [];
  for (const character of characters) {
    const { id, name } = character;
    if (name === undefined) {
      issues.push({
        describe: `角色 ${JSON.stringify(id)} 未登记中文名目录`
      });
      continue;
    }
    const entry = table.get(name);
    if (entry === undefined) {
      // 无夜槽角色（如士兵）表中本无行，无从比对，视为一致；
      // 声明了槽位却查不到行，则名称笔误或槽位凭空，必须报出。
      if (character.order !== undefined || character.firstNightOrder !== undefined) {
        issues.push({
          describe: `角色 ${id}（${name}）声明了夜槽位但不在 CharacterSkills.md 行动顺序表中：请核对中文名与文档是否一致`,
        });
      }
      continue;
    }
    for (const column of ['firstNightOrder', 'order'] as const) {
      const docValue = entry[column];
      const pluginValue = character[column];
      if (docValue !== pluginValue) {
        issues.push({
          describe: `角色 ${id}（${name}）的 ${column} 与文档表不一致：插件 ${JSON.stringify(pluginValue)}，表中 ${JSON.stringify(docValue)}`,
        });
      }
    }
  }
  return issues;
}

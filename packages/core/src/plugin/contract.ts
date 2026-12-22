import type { CharacterPlugin } from './character-plugin.js';
import { validateCharacterAt } from './contract/character.js';
import { registerNightSlot } from './contract/scheduling.js';
import { add, isRecord, isValidIdentifier, type CharacterContractIssue, type CharacterContractResult } from './contract/shared.js';
import type { PluginState } from './plugin-state.js';

export type { CharacterContractIssue, CharacterContractIssueCode, CharacterContractResult } from './contract/shared.js';

export class CharacterContractError extends Error {
  readonly issues: readonly CharacterContractIssue[];

  constructor(issues: readonly CharacterContractIssue[]) {
    const details = issues
      .map((issue) => `- ${issue.path}: ${issue.message}`)
      .join('\n');
    super(`Character contract violation${issues.length === 1 ? '' : 's'}:\n${details}`);
    this.name = 'CharacterContractError';
    this.issues = issues;
  }
}

/** 校验单个角色声明：只返回结果，不抛异常。 */
export function validateCharacterContract(
  plugin: unknown,
): CharacterContractResult {
  const issues: CharacterContractIssue[] = [];
  validateCharacterAt(plugin, 'character', issues);
  return toResult(issues);
}

/** 校验一整组声明，顺便查 id 和夜晚时段有没有重复。 */
export function validateCharacterContracts(
  plugins: readonly unknown[],
): CharacterContractResult {
  const issues: CharacterContractIssue[] = [];

  if (!Array.isArray(plugins)) {
    add(issues, 'characters', 'invalid-value', 'character list must be an array');
    return toResult(issues);
  }

  const idOwners = new Map<string, number>();
  const orderOwners = new Map<number, number>();
  const firstNightOrderOwners = new Map<number, number>();

  for (let index = 0; index < plugins.length; index += 1) {
    const plugin = plugins[index];
    const path = `characters[${index}]`;
    validateCharacterAt(plugin, path, issues);

    if (!isRecord(plugin)) {
      continue;
    }

    const id = plugin.id;
    if (isValidIdentifier(id)) {
      const owner = idOwners.get(id);
      if (owner === undefined) {
        idOwners.set(id, index);
      } else {
        add(
          issues,
          `${path}.id`,
          'duplicate-id',
          `id ${JSON.stringify(id)} is already used by character at index ${owner}`,
        );
      }
    }

    registerNightSlot(plugin, index, 'order', orderOwners, plugins, issues);
    registerNightSlot(
      plugin,
      index,
      'firstNightOrder',
      firstNightOrderOwners,
      plugins,
      issues,
    );
  }

  return toResult(issues);
}

/** 校验插件状态对象；只有 `usesRemaining` 是有约束的。 */
export function validatePluginState(state: unknown): CharacterContractResult {
  const issues: CharacterContractIssue[] = [];

  if (!isRecord(state)) {
    add(issues, 'state', 'invalid-value', 'plugin state must be an object');
    return toResult(issues);
  }

  validateUsesRemainingAt(state.usesRemaining, 'state.usesRemaining', issues);
  return toResult(issues);
}

/** 校验 `usesRemaining`：能力名不能是空白，次数必须是非负整数。 */
export function validateUsesRemaining(
  usesRemaining: unknown,
): CharacterContractResult {
  const issues: CharacterContractIssue[] = [];
  validateUsesRemainingAt(usesRemaining, 'usesRemaining', issues);
  return toResult(issues);
}

export function assertCharacterContract(
  plugin: unknown,
): asserts plugin is CharacterPlugin {
  const result = validateCharacterContract(plugin);
  if (!result.ok) {
    throw new CharacterContractError(result.issues);
  }
}

export function assertCharacterContracts(
  plugins: readonly unknown[],
): asserts plugins is readonly CharacterPlugin[] {
  const result = validateCharacterContracts(plugins);
  if (!result.ok) {
    throw new CharacterContractError(result.issues);
  }
}

export function assertPluginState(
  state: unknown,
): asserts state is PluginState {
  const result = validatePluginState(state);
  if (!result.ok) {
    throw new CharacterContractError(result.issues);
  }
}

function validateUsesRemainingAt(
  value: unknown,
  path: string,
  issues: CharacterContractIssue[],
): void {
  if (value === undefined) {
    return;
  }

  if (!isRecord(value)) {
    add(
      issues,
      path,
      'invalid-uses-remaining',
      'usesRemaining must be an object mapping ability names to remaining uses',
    );
    return;
  }

  for (const ability of Object.keys(value)) {
    const abilityPath = `${path}[${JSON.stringify(ability)}]`;
    const remaining = value[ability];

    if (!isValidIdentifier(ability)) {
      add(
        issues,
        abilityPath,
        'invalid-uses-remaining',
        'ability names must be non-empty strings without surrounding whitespace',
      );
    }

    if (
      typeof remaining !== 'number' ||
      !Number.isSafeInteger(remaining) ||
      remaining < 0
    ) {
      add(
        issues,
        abilityPath,
        'invalid-uses-remaining',
        'remaining uses must be a non-negative safe integer',
      );
    }
  }
}

function toResult(
  issues: CharacterContractIssue[],
): CharacterContractResult {
  return { ok: issues.length === 0, issues };
}

import type { Team } from '../domain/alignment.js';
import type { CharacterPlugin } from './character-plugin.js';
import type { PluginState } from './plugin-state.js';

const TEAMS: readonly Team[] = [
  'townsfolk',
  'outsider',
  'minion',
  'demon',
  'traveler',
  'fabled',
];

const FUNCTION_HOOKS: readonly string[] = [
  'onFirstNight',
  'onNight',
  'onDeath',
  'onOtherDeath',
  'onNomination',
  'onExecution',
  'onPublicClaim',
  'onStatusQuery',
];

const HOOKS: readonly string[] = [...FUNCTION_HOOKS, 'passive'];

const PASSIVE_HOOKS: readonly string[] = ['deathImmunity'];

const CHARACTER_FIELDS: readonly string[] = [
  'id',
  'team',
  'order',
  'firstNightOrder',
  'hooks',
  'setup',
];

const NIGHT_HOOK_ORDERS: readonly (readonly [string, string])[] = [
  ['onFirstNight', 'firstNightOrder'],
  ['onNight', 'order'],
];

const SETUP_FIELDS: readonly string[] = [
  'outsiderDelta',
  'minionDelta',
  'extraRoles',
];

const SETUP_DELTA_FIELDS: readonly string[] = ['outsiderDelta', 'minionDelta'];

/** Guards against typo-sized shifts that no 5–15 player setup can absorb. */
const MAX_ABS_SETUP_DELTA = 5;

export type CharacterContractIssueCode =
  | 'invalid-value'
  | 'missing-field'
  | 'unexpected-field'
  | 'invalid-id'
  | 'duplicate-id'
  | 'invalid-team'
  | 'invalid-order'
  | 'unscheduled-hook'
  | 'invalid-hook'
  | 'unexpected-hook'
  | 'invalid-passive'
  | 'unexpected-passive-hook'
  | 'invalid-setup'
  | 'unexpected-setup-field'
  | 'invalid-setup-delta'
  | 'invalid-extra-roles'
  | 'duplicate-extra-role'
  | 'self-extra-role'
  | 'order-conflict'
  | 'invalid-uses-remaining';

export interface CharacterContractIssue {
  /** Dotted path to the offending value, e.g. `characters[2].hooks.onNight`. */
  readonly path: string;
  readonly code: CharacterContractIssueCode;
  readonly message: string;
}

export interface CharacterContractResult {
  readonly ok: boolean;
  readonly issues: readonly CharacterContractIssue[];
}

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

/** Validates one character declaration without throwing. */
export function validateCharacterContract(
  plugin: unknown,
): CharacterContractResult {
  const issues: CharacterContractIssue[] = [];
  validateCharacterAt(plugin, 'character', issues);
  return toResult(issues);
}

/** Validates a set of declarations, including id and night-slot uniqueness. */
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

/** Validates a plugin state object; only `usesRemaining` is constrained. */
export function validatePluginState(state: unknown): CharacterContractResult {
  const issues: CharacterContractIssue[] = [];

  if (!isRecord(state)) {
    add(issues, 'state', 'invalid-value', 'plugin state must be an object');
    return toResult(issues);
  }

  validateUsesRemainingAt(state.usesRemaining, 'state.usesRemaining', issues);
  return toResult(issues);
}

/** Validates a `usesRemaining` record: non-empty ability names, non-negative integers. */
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

function validateCharacterAt(
  value: unknown,
  path: string,
  issues: CharacterContractIssue[],
): void {
  if (!isRecord(value)) {
    add(issues, path, 'invalid-value', 'character must be an object');
    return;
  }

  for (const field of Object.keys(value)) {
    if (!CHARACTER_FIELDS.includes(field)) {
      add(
        issues,
        `${path}.${field}`,
        'unexpected-field',
        `unknown character field ${JSON.stringify(field)}; expected one of: ${CHARACTER_FIELDS.join(', ')}`,
      );
    }
  }

  if (value.id === undefined) {
    add(issues, `${path}.id`, 'missing-field', 'id is required');
  } else if (!isValidIdentifier(value.id)) {
    add(
      issues,
      `${path}.id`,
      'invalid-id',
      'id must be a non-empty string without surrounding whitespace',
    );
  }

  if (value.team === undefined) {
    add(issues, `${path}.team`, 'missing-field', 'team is required');
  } else if (typeof value.team !== 'string' || !TEAMS.includes(value.team as Team)) {
    add(
      issues,
      `${path}.team`,
      'invalid-team',
      `team must be one of: ${TEAMS.join(', ')}`,
    );
  }

  validateOrderField(value, 'order', path, issues);
  validateOrderField(value, 'firstNightOrder', path, issues);

  if (value.hooks === undefined) {
    add(issues, `${path}.hooks`, 'missing-field', 'hooks is required');
  } else {
    validateHooks(value.hooks, `${path}.hooks`, issues);
  }

  if (value.setup !== undefined) {
    validateSetup(value.setup, `${path}.setup`, value.id, issues);
  }

  validateScheduling(value, path, issues);
}

function validateOrderField(
  plugin: Record<string, unknown>,
  field: 'order' | 'firstNightOrder',
  path: string,
  issues: CharacterContractIssue[],
): void {
  const order = plugin[field];
  if (order === undefined) {
    return;
  }
  if (!isActionOrder(order)) {
    add(
      issues,
      `${path}.${field}`,
      'invalid-order',
      `${field} must be a non-negative safe integer`,
    );
  }
}

function validateScheduling(
  plugin: Record<string, unknown>,
  path: string,
  issues: CharacterContractIssue[],
): void {
  if (!isRecord(plugin.hooks)) {
    return;
  }

  for (const [hook, orderField] of NIGHT_HOOK_ORDERS) {
    if (typeof plugin.hooks[hook] !== 'function') {
      continue;
    }
    if (plugin[orderField] === undefined) {
      add(
        issues,
        `${path}.hooks.${hook}`,
        'unscheduled-hook',
        `${hook} requires ${orderField}; otherwise this character never runs on that night`,
      );
    }
  }

  // The reverse is allowed: slot-only roles exist. The Drunk's slot is a
  // placeholder that the host re-inserts at the impersonated role's action
  // value; the Recluse registers through the perception layer at query time
  // and holds no slot of its own.
}

function validateHooks(
  value: unknown,
  path: string,
  issues: CharacterContractIssue[],
): void {
  if (!isRecord(value)) {
    add(issues, path, 'invalid-hook', 'hooks must be an object');
    return;
  }

  for (const hook of Object.keys(value)) {
    if (!HOOKS.includes(hook)) {
      add(
        issues,
        `${path}.${hook}`,
        'unexpected-hook',
        `unknown hook ${JSON.stringify(hook)}; expected one of: ${HOOKS.join(', ')}`,
      );
    }
  }

  for (const hook of FUNCTION_HOOKS) {
    const implementation = value[hook];
    if (implementation === undefined) {
      continue;
    }
    if (typeof implementation !== 'function') {
      add(issues, `${path}.${hook}`, 'invalid-hook', `${hook} must be a function`);
    }
  }

  if (value.passive !== undefined) {
    validatePassive(value.passive, `${path}.passive`, issues);
  }
}

function validatePassive(
  value: unknown,
  path: string,
  issues: CharacterContractIssue[],
): void {
  if (!isRecord(value)) {
    add(issues, path, 'invalid-passive', 'passive must be an object');
    return;
  }

  for (const hook of Object.keys(value)) {
    if (!PASSIVE_HOOKS.includes(hook)) {
      add(
        issues,
        `${path}.${hook}`,
        'unexpected-passive-hook',
        `unknown passive hook ${JSON.stringify(hook)}; expected one of: ${PASSIVE_HOOKS.join(', ')}`,
      );
    }
  }

  if (value.deathImmunity !== undefined && typeof value.deathImmunity !== 'function') {
    add(
      issues,
      `${path}.deathImmunity`,
      'invalid-passive',
      'passive.deathImmunity must be a function',
    );
  }
}

function validateSetup(
  value: unknown,
  path: string,
  ownerId: unknown,
  issues: CharacterContractIssue[],
): void {
  if (!isRecord(value)) {
    add(issues, path, 'invalid-setup', 'setup must be an object');
    return;
  }

  for (const field of Object.keys(value)) {
    if (!SETUP_FIELDS.includes(field)) {
      add(
        issues,
        `${path}.${field}`,
        'unexpected-setup-field',
        `unknown setup field ${JSON.stringify(field)}; expected one of: ${SETUP_FIELDS.join(', ')}`,
      );
    }
  }

  for (const field of SETUP_DELTA_FIELDS) {
    const delta = value[field];
    if (delta === undefined) {
      continue;
    }
    if (
      typeof delta !== 'number' ||
      !Number.isSafeInteger(delta) ||
      Math.abs(delta) > MAX_ABS_SETUP_DELTA
    ) {
      add(
        issues,
        `${path}.${field}`,
        'invalid-setup-delta',
        `${field} must be an integer between -${MAX_ABS_SETUP_DELTA} and ${MAX_ABS_SETUP_DELTA}`,
      );
    }
  }

  if (value.extraRoles === undefined) {
    return;
  }
  if (!Array.isArray(value.extraRoles)) {
    add(
      issues,
      `${path}.extraRoles`,
      'invalid-extra-roles',
      'extraRoles must be an array of role ids',
    );
    return;
  }

  const extraRoles: readonly unknown[] = value.extraRoles;
  const seen = new Set<string>();

  for (let index = 0; index < extraRoles.length; index += 1) {
    const role = extraRoles[index];
    const rolePath = `${path}.extraRoles[${index}]`;

    if (!isValidIdentifier(role)) {
      add(
        issues,
        rolePath,
        'invalid-extra-roles',
        'extraRoles entries must be non-empty role ids without surrounding whitespace',
      );
      continue;
    }

    if (typeof ownerId === 'string' && role === ownerId) {
      add(
        issues,
        rolePath,
        'self-extra-role',
        `extraRoles must not reference the character's own id ${JSON.stringify(role)}`,
      );
    }

    if (seen.has(role)) {
      add(
        issues,
        rolePath,
        'duplicate-extra-role',
        `extraRoles contains ${JSON.stringify(role)} more than once`,
      );
      continue;
    }

    seen.add(role);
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

function registerNightSlot(
  plugin: Record<string, unknown>,
  index: number,
  field: 'order' | 'firstNightOrder',
  owners: Map<number, number>,
  plugins: readonly unknown[],
  issues: CharacterContractIssue[],
): void {
  const order = plugin[field];
  if (!isActionOrder(order)) {
    return;
  }

  const owner = owners.get(order);
  if (owner === undefined) {
    owners.set(order, index);
    return;
  }

  const ownerPlugin = plugins[owner];
  const ownerLabel =
    isRecord(ownerPlugin) && typeof ownerPlugin.id === 'string'
      ? JSON.stringify(ownerPlugin.id)
      : `at index ${owner}`;

  add(
    issues,
    `characters[${index}].${field}`,
    'order-conflict',
    `${field} ${order} is already used by character ${ownerLabel}; night slots must be unique`,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value === value.trim()
  );
}

function isActionOrder(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function add(
  issues: CharacterContractIssue[],
  path: string,
  code: CharacterContractIssueCode,
  message: string,
): void {
  issues.push({ path, code, message });
}

function toResult(
  issues: CharacterContractIssue[],
): CharacterContractResult {
  return { ok: issues.length === 0, issues };
}

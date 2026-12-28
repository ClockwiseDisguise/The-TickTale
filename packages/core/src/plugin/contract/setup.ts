import { SETUP_RULES } from '../character-plugin.js';
import { add, isRecord, isValidIdentifier, type CharacterContractIssue } from './shared.js';

const SETUP_FIELDS: readonly string[] = ['noStartingDemon', 'deferDemonNeighbor', 'virtual', 'deferredMinionSetup', 'dynamic', 'maxInstances', 'seatTopology',
  'initialization',
  'outsiderDelta',
  'minionDelta',
  'extraRoles',
  'rules',
  'requirements',
];

const SETUP_DELTA_FIELDS: readonly string[] = ['outsiderDelta', 'minionDelta'];

const REQUIREMENT_FIELDS: readonly string[] = ['id', 'kind', 'prompt', 'candidates', 'preparationCandidates', 'optional', 'applies'];

/** 挡一下笔误写出来的大偏移 —— 5～15 人的局根本吃不下这么多。 */
const MAX_ABS_SETUP_DELTA = 5;

export function validateSetup(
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

  for (const field of ['noStartingDemon', 'deferDemonNeighbor', 'virtual']) if (value[field] !== undefined && value[field] !== true)
    add(issues, path + '.' + field, 'invalid-setup', field + ' must be true');
  if (value.deferredMinionSetup !== undefined && value.deferredMinionSetup !== true)
    add(issues, path + '.deferredMinionSetup', 'invalid-setup', 'deferredMinionSetup must be true');
  if (value.initialization !== undefined && value.initialization !== 'beforeFirstNight' && value.initialization !== 'firstNight')
    add(issues, path + '.initialization', 'invalid-setup', 'unexpected ability initialization time');
  if (value.dynamic !== undefined && typeof value.dynamic !== 'function')
    add(issues, path + '.dynamic', 'invalid-setup', 'dynamic must be a pure function');
  if (value.maxInstances !== undefined && (typeof value.maxInstances !== 'number' || !Number.isSafeInteger(value.maxInstances) || value.maxInstances < 1 || value.maxInstances > 20))
    add(issues, path + '.maxInstances', 'invalid-setup', 'maxInstances must be an integer from 1 to 20');
  if (value.seatTopology !== undefined && value.seatTopology !== 'evil-contiguous-demon-interior')
    add(issues, path + '.seatTopology', 'invalid-setup', 'invalid seat topology');
  for (const field of SETUP_DELTA_FIELDS) {
    const delta = value[field];
    if (delta === undefined) {
      continue;
    }
    const validInteger = (item: unknown): boolean =>
      typeof item === 'number' && Number.isSafeInteger(item) && Math.abs(item) <= MAX_ABS_SETUP_DELTA;
    const valid = field === 'outsiderDelta'
      ? delta === 'any' || validInteger(delta) || (
        Array.isArray(delta) && delta.length > 0 && Array.from(delta).every(validInteger) &&
        new Set(delta).size === delta.length
      )
      : validInteger(delta);
    if (!valid) {
      add(
        issues,
        `${path}.${field}`,
        'invalid-setup-delta',
        `${field} must be a bounded integer; outsiderDelta also accepts distinct integer choices or 'any'`,
      );
    }
  }

  if (value.rules !== undefined && (
    !Array.isArray(value.rules) ||
    Array.from(value.rules).some((rule) => !(SETUP_RULES as readonly unknown[]).includes(rule)) ||
    new Set(value.rules).size !== value.rules.length
  )) {
    add(issues, `${path}.rules`, 'invalid-setup-rule', 'rules must be a list of distinct supported setup rules');
  }

  if (value.requirements !== undefined) {
    validateRequirements(value.requirements, `${path}.requirements`, issues);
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

/**
 * 准备期值选择声明：每个 requirement 必须有稳定且唯一的非空 id、非空提示词，
 * 目前只支持 `role` 一种值类型，候选必须是同步纯函数。
 */
function validateRequirements(
  value: unknown,
  path: string,
  issues: CharacterContractIssue[],
): void {
  if (!Array.isArray(value)) {
    add(issues, path, 'invalid-setup-requirement', 'requirements must be an array');
    return;
  }

  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const requirement: unknown = value[index];
    const requirementPath = `${path}[${index}]`;
    if (!isRecord(requirement)) {
      add(issues, requirementPath, 'invalid-setup-requirement', 'requirement must be an object');
      continue;
    }
    for (const field of Object.keys(requirement)) {
      if (!REQUIREMENT_FIELDS.includes(field)) {
        add(
          issues,
          `${requirementPath}.${field}`,
          'invalid-setup-requirement',
          `unknown requirement field ${JSON.stringify(field)}; expected one of: ${REQUIREMENT_FIELDS.join(', ')}`,
        );
      }
    }
    if (!isValidIdentifier(requirement.id)) {
      add(issues, `${requirementPath}.id`, 'invalid-setup-requirement', 'requirement id must be a non-empty trimmed string');
    } else if (seen.has(requirement.id)) {
      add(issues, `${requirementPath}.id`, 'invalid-setup-requirement', `requirement id ${JSON.stringify(requirement.id)} is repeated`);
    } else {
      seen.add(requirement.id);
    }
    if (requirement.kind !== 'role' && requirement.kind !== 'seat') {
      add(issues, `${requirementPath}.kind`, 'invalid-setup-requirement', "requirement kind must be 'role' or 'seat'");
    }
      if (requirement.optional !== undefined && requirement.optional !== true) add(issues, `${requirementPath}.optional`, 'invalid-setup-requirement', 'optional must be true');
    if (!isValidIdentifier(requirement.prompt)) {
      add(issues, `${requirementPath}.prompt`, 'invalid-setup-requirement', 'requirement prompt must be a non-empty trimmed string');
    }
    if (requirement.applies !== undefined && typeof requirement.applies !== 'function') {
      add(issues, `${requirementPath}.applies`, 'invalid-setup-requirement', 'applies must be a function');
    }
    if (typeof requirement.candidates !== 'function') {
      add(issues, `${requirementPath}.candidates`, 'invalid-setup-requirement', 'requirement candidates must be a function');
    }
    if (requirement.preparationCandidates !== undefined && typeof requirement.preparationCandidates !== 'function') {
      add(issues, `${requirementPath}.preparationCandidates`, 'invalid-setup-requirement', 'preparationCandidates must be a function');
    }
  }
}

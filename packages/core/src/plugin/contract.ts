import type { Team } from '../domain/alignment.js';
import type { CharacterPlugin } from './character-plugin.js';
import { SETUP_RULES } from './character-plugin.js';
import type { PluginState } from './plugin-state.js';

const TEAMS: readonly Team[] = [
  'townsfolk',
  'outsider',
  'minion',
  'demon',
  'traveler',
  'fabled',
];

const FUNCTION_HOOKS: readonly string[] = ['planRoleMutation', 'onAbilityTriggered', 'winTransform', 'onFinalVerdict', 'onPhraseTriggered', 'onStorytellerAction',
  'onRoleChanged', 'onAlignmentChanged', 'onRevived', 'onMadness', 'onImmediateMadness', 'suggestMadnessReview', 'onPrivateVisit',
  'onSetup', 'onDealIdentity', 'onPreSetup',
  'onFirstNight',
  'onNight',
  'onNightSchedule',
  'onWillDeath',
  'onNightResolve',
  'onStatusChanged',
  'onPreventDeath',
  'onFirstLethal', 'onSubstituteDeath', 'onConcealDeath', 'onDeathRevealed',
  'onRedirectChoice',
  'onBeforeNightInfluence', 'onEvilInfluence', 'onBeforeStatus', 'onExternalIdentityOption',
  'onChosen',
  'onDeath',
  'onAbilityLost',
  'onOtherDeath',
  'onAfterDeathReactions',
  'onNominationAccepted',
  'onNomination',
  'onExecution',
  'onExecutionCommitted',
  'onBeforeExecutionDeath',
  'onPublicClaim',
  'onVoteResult',
  'onPostVote',
  'onDawn',
  'onDusk',
  'onStatusRegistration',
  'onIdentityRegistration',
  'onIdentityRegistrationOptions',
  'winCondition',
  'winClaim',
];

const HOOKS: readonly string[] = [...FUNCTION_HOOKS, 'passive'];

const PASSIVE_HOOKS: readonly string[] = ['externalIdentityRegistration', 'deathImmunity', 'persistentDeathImmunity', 'deathPreview', 'suppressDeath', 'effectImmunity', 'voteVisibility', 'voteSettlement', 'voteInvalidation', 'abilitySpent', 'informationPolicy', 'expectedNightWake', 'observesNightWakes', 'dayPolicy'];

const CHARACTER_FIELDS: readonly string[] = [
  'winConditionWhileInactive',
  'registrationTeams',
  'informationReception',
  'concealedInformationSource',
  'recognition',
  'providedAbilities',
  'grimoire',
  'dayAbilities',
  'id',
  'team',
  'order',
  'firstNightOrder',
  'actsWhileDead',
  'hooks',
  'setup',
];

const NIGHT_HOOK_ORDERS: readonly (readonly [string, string])[] = [
  ['onFirstNight', 'firstNightOrder'],
  ['onNight', 'order'],
];

const SETUP_FIELDS: readonly string[] = ['noStartingDemon', 'deferDemonNeighbor', 'virtual', 'deferredMinionSetup', 'dynamic', 'maxInstances', 'seatTopology',
  'initialization',
  'outsiderDelta',
  'minionDelta',
  'extraRoles',
  'rules',
  'requirements',
];

const SETUP_DELTA_FIELDS: readonly string[] = ['outsiderDelta', 'minionDelta'];

const REQUIREMENT_FIELDS: readonly string[] = ['id', 'kind', 'prompt', 'candidates', 'optional', 'applies'];

/** 挡一下笔误写出来的大偏移 —— 5～15 人的局根本吃不下这么多。 */
const MAX_ABS_SETUP_DELTA = 5;

export type CharacterContractIssueCode =
  | 'invalid-value'
  | 'missing-field'
  | 'unexpected-field'
  | 'invalid-id'
  | 'duplicate-id'
  | 'invalid-team'
  | 'invalid-order'
  | 'invalid-acts-while-dead'
  | 'unscheduled-hook'
  | 'invalid-hook'
  | 'unexpected-hook'
  | 'invalid-passive'
  | 'unexpected-passive-hook'
  | 'invalid-setup'
  | 'unexpected-setup-field'
  | 'invalid-setup-delta'
  | 'invalid-setup-rule'
  | 'invalid-setup-requirement'
  | 'invalid-extra-roles'
  | 'duplicate-extra-role'
  | 'self-extra-role'
  | 'order-conflict'
  | 'invalid-uses-remaining'
  | 'invalid-day-abilities';

export interface CharacterContractIssue {
  /** 出问题的值在哪，用点分路径表示，比如 `characters[2].hooks.onNight`。 */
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

  if (value.winConditionWhileInactive !== undefined && value.winConditionWhileInactive !== true)
    add(issues,path+'.winConditionWhileInactive','invalid-value','expected true');
  if (value.registrationTeams !== undefined && (!Array.isArray(value.registrationTeams)
    || value.registrationTeams.some(team=>!TEAMS.includes(team as Team))
    || new Set(value.registrationTeams).size !== value.registrationTeams.length))
    add(issues,path+'.registrationTeams','invalid-value','expected distinct registered teams');
  if (value.concealedInformationSource !== undefined && value.concealedInformationSource !== true)
    add(issues, path + '.concealedInformationSource', 'invalid-value', 'expected true');
  if (value.informationReception !== undefined && typeof value.informationReception !== 'function')
    add(issues, path + '.informationReception', 'invalid-value', 'expected a function');
  if (value.providedAbilities !== undefined && typeof value.providedAbilities !== 'function')
    add(issues, path+'.providedAbilities', 'invalid-value', 'expected a function');
  if (value.recognition !== undefined && (!isRecord(value.recognition) || typeof value.recognition.project !== 'function'
    || value.recognition.concealsTeam !== undefined && value.recognition.concealsTeam !== true
    || value.recognition.bluffs !== undefined && value.recognition.bluffs !== false
    || Object.keys(value.recognition).some(key=>key!=='project' && key!=='concealsTeam' && key!=='bluffs')))
    add(issues,path+'.recognition','invalid-value','invalid recognition declaration');
  if (value.grimoire !== undefined) {
    const declaration = value.grimoire;
    if (!isRecord(declaration)) add(issues, path + '.grimoire', 'invalid-value', 'grimoire must be an object');
    else for (const [key, entry] of Object.entries(declaration)) {
      if (!(key === 'access' ? entry === true : ['perception','project'].includes(key) && typeof entry === 'function'))
        add(issues, path + '.grimoire.' + key, 'invalid-value', 'invalid grimoire declaration');
    }
  }
  validateOrderField(value, 'order', path, issues);
  validateOrderField(value, 'firstNightOrder', path, issues);

  if (value.actsWhileDead !== undefined && typeof value.actsWhileDead !== 'boolean') {
    add(
      issues,
      `${path}.actsWhileDead`,
      'invalid-acts-while-dead',
      'actsWhileDead must be a boolean',
    );
  }

  if (value.hooks === undefined) {
    add(issues, `${path}.hooks`, 'missing-field', 'hooks is required');
  } else {
    validateHooks(value.hooks, `${path}.hooks`, issues);
  }

  if (value.setup !== undefined) {
    validateSetup(value.setup, `${path}.setup`, value.id, issues);
  }
  if(isRecord(value.hooks)&&value.hooks.planRoleMutation!==undefined&&(!isRecord(value.setup)||value.setup.virtual!==true))
    add(issues,path+'.hooks.planRoleMutation','invalid-hook','role mutation planning requires a virtual setup declaration');
  if (value.dayAbilities !== undefined) validateDayAbilities(value.dayAbilities, `${path}.dayAbilities`, issues);

  validateScheduling(value, path, issues);
}

function validateDayAbilities(value: unknown, path: string, issues: CharacterContractIssue[]): void {
  const invalid = (at: string, message: string) => add(issues, at, 'invalid-day-abilities', message);
  if (!isRecord(value)) { invalid(path, 'dayAbilities must be an object'); return; }
  const fields = ['declarations', 'visits', 'project', 'actual', 'nominationReference', 'preview', 'publicPolicy'];
  for (const field of Object.keys(value)) if (!fields.includes(field)) invalid(`${path}.${field}`, 'unknown day ability field');
  for (const field of ['project', 'actual', 'nominationReference', 'preview', 'publicPolicy']) {
    if (value[field] !== undefined && typeof value[field] !== 'function') invalid(`${path}.${field}`, 'must be a function');
  }
  const stages = ['chat', 'nominations', 'accepting', 'debate', 'vote', 'execution', 'complete'];
  for (const kind of ['declarations', 'visits'] as const) {
    const definitions = value[kind];
    if (definitions === undefined) continue;
    if (!Array.isArray(definitions)) { invalid(`${path}.${kind}`, 'must be an array'); continue; }
    const ids = new Set<string>();
    definitions.forEach((definition: unknown, index: number) => {
      const at = `${path}.${kind}[${index}]`;
      if (!isRecord(definition)) { invalid(at, 'must be an object'); return; }
      const allowed = kind === 'declarations'
        ? ['id', 'matches', 'allowDead', 'stages', 'interrupts', 'quota', 'validate', 'confirm', 'perform', 'statementRuling', 'reviewEffect', 'registrationReview', 'presentation', 'resultText', 'logResolution', 'nomination']
        : ['id', 'matches', 'allowDead', 'stages', 'validate', 'invitedBy', 'scriptRequest'];
      for (const field of Object.keys(definition)) if (!allowed.includes(field)) invalid(`${at}.${field}`, 'unknown day action field');
      if (!isValidIdentifier(definition.id) || ids.has(definition.id)) invalid(`${at}.id`, 'must be a unique non-empty action id');
      else ids.add(definition.id);
      if (typeof definition.matches !== 'function') invalid(`${at}.matches`, 'must be a function');
      if (definition.scriptRequest !== undefined && (!isRecord(definition.scriptRequest)
        || !isValidIdentifier(definition.scriptRequest.role) || !Array.isArray(definition.scriptRequest.actors)
        || !definition.scriptRequest.actors.every(isValidIdentifier))) invalid(at+'.scriptRequest','invalid private request');
      if (definition.invitedBy !== undefined && (!isRecord(definition.invitedBy)
        || !isValidIdentifier(definition.invitedBy.role) || !TEAMS.includes(definition.invitedBy.team as Team))) {
        invalid(`${at}.invitedBy`, 'must specify the role and invited team');
      }
      if (definition.nomination !== undefined && definition.nomination !== 'nominee') invalid(`${at}.nomination`, 'must target the current nominee');
      for (const field of ['validate', 'confirm', 'perform', 'reviewEffect', 'registrationReview', 'presentation', 'resultText']) if (definition[field] !== undefined && typeof definition[field] !== 'function') invalid(`${at}.${field}`, 'must be a function');
      for (const field of ['allowDead', 'statementRuling', 'logResolution']) if (definition[field] !== undefined && typeof definition[field] !== 'boolean') invalid(`${at}.${field}`, 'must be a boolean');
      for (const field of ['stages', 'interrupts']) {
        const list = definition[field];
        const options = field === 'stages' ? stages : ['debate', 'vote'];
        if (list !== undefined && (!Array.isArray(list) || list.some(item => typeof item !== 'string' || !options.includes(item)) || new Set(list).size !== list.length)) invalid(`${at}.${field}`, 'contains invalid or duplicate stages');
      }
      if (definition.quota !== undefined) {
        const quota = definition.quota;
        if (!isRecord(quota) || !isValidIdentifier(quota.key) || !Number.isSafeInteger(quota.limit) || (quota.limit as number) < 0
          || (quota.scope !== undefined && quota.scope !== 'execution')
          || (quota.units !== undefined && typeof quota.units !== 'function') || Object.keys(quota).some(field => !['key', 'limit', 'units', 'scope'].includes(field))) invalid(`${at}.quota`, 'invalid declaration quota');
      }
      if (definition.logResolution === true && typeof definition.presentation !== 'function') invalid(`${at}.presentation`, 'resolution logging requires a presentation');
    });
  }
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
  if (isRecord(plugin.setup) && plugin.setup.initialization === 'firstNight' && typeof plugin.hooks.onFirstNight !== 'function') {
    add(issues, `${path}.hooks.onFirstNight`, 'unscheduled-hook', 'firstNight initialization requires onFirstNight');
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

  if (typeof plugin.hooks.onNightResolve === 'function' && plugin.order === undefined && plugin.firstNightOrder === undefined) {
    add(issues, `${path}.hooks.onNightResolve`, 'unscheduled-hook',
      'onNightResolve requires order or firstNightOrder; otherwise this character never resolves');
  }

  // 反过来是允许的：只有时段、没有钩子的角色是存在的。酒鬼的首夜时段只是
  // 施加醉酒层的占位符，伪装角色的行动由 `onNightSchedule` 每夜补插；陌客
  // 则是查询时走感知层完成登记，自己并不占时段。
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
  if (value.suppressDeath !== undefined && typeof value.suppressDeath !== 'function') {
    add(issues, `${path}.suppressDeath`, 'invalid-passive', 'passive.suppressDeath must be a function');
  }

  if (value.voteVisibility !== undefined && typeof value.voteVisibility !== 'function') {
    add(issues, `${path}.voteVisibility`, 'invalid-passive', 'passive.voteVisibility must be a function');
  }
  for (const hook of ['abilitySpent','voteSettlement', 'voteInvalidation']) {
    if (value[hook] !== undefined && typeof value[hook] !== 'function') {
      add(issues, `${path}.${hook}`, 'invalid-passive', `passive.${hook} must be a function`);
    }
  }
  if (value.dayPolicy !== undefined && typeof value.dayPolicy !== 'function') {
    add(issues, `${path}.dayPolicy`, 'invalid-passive', 'passive.dayPolicy must be a function');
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

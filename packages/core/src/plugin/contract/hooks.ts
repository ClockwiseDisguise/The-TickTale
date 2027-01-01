import { add, isRecord, type CharacterContractIssue } from './shared.js';

const FUNCTION_HOOKS: readonly string[] = ['planRoleMutation', 'onAbilityTriggered', 'winTransform', 'onFinalVerdict', 'onPhraseTriggered', 'onStorytellerAction',
  'onRoleChanged', 'onAlignmentChanged', 'onRevived', 'madnessTasks', 'onMadness', 'onImmediateMadness', 'suggestMadnessReview', 'onPrivateVisit',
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
  'onReplaceExecution',
  'onAfterExecution',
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

export function validateHooks(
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

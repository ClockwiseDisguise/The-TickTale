import type { Team } from '../../domain/alignment.js';
import { validateHooks } from './hooks.js';
import { validateOrderField, validateScheduling } from './scheduling.js';
import { validateSetup } from './setup.js';
import { add, isRecord, isValidIdentifier, type CharacterContractIssue } from './shared.js';

const TEAMS: readonly Team[] = [
  'townsfolk',
  'outsider',
  'minion',
  'demon',
  'traveler',
  'fabled',
];

const CHARACTER_FIELDS: readonly string[] = [
  'tableRules',
  'maskGrants',
  'storytellerGrants',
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

export function validateCharacterAt(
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
  if (value.tableRules !== undefined && (value.team !== 'fabled' || !isRecord(value.tableRules)
    || Object.entries(value.tableRules).some(([key, item]) => key === 'recognizeSmallGames'
      ? item !== true : !['beforeWake', 'choices', 'alignments'].includes(key) || typeof item !== 'function')))
    add(issues, path + '.tableRules', 'invalid-value', 'expected public table rules');
  if (value.registrationTeams !== undefined && (!Array.isArray(value.registrationTeams)
    || value.registrationTeams.some(team=>!TEAMS.includes(team as Team))
    || new Set(value.registrationTeams).size !== value.registrationTeams.length))
    add(issues,path+'.registrationTeams','invalid-value','expected distinct registered teams');
  if (value.concealedInformationSource !== undefined && value.concealedInformationSource !== true)
    add(issues, path + '.concealedInformationSource', 'invalid-value', 'expected true');
  if (value.informationReception !== undefined && typeof value.informationReception !== 'function')
    add(issues, path + '.informationReception', 'invalid-value', 'expected a function');
  if (value.storytellerGrants !== undefined && (!isRecord(value.storytellerGrants)
    || Object.entries(value.storytellerGrants).some(([key, fn]) => !['allowTarget', 'allowScriptRole'].includes(key) || typeof fn !== 'function')))
    add(issues, path + '.storytellerGrants', 'invalid-value', 'invalid storyteller grant policy');
  if (value.maskGrants !== undefined && (!isRecord(value.maskGrants)
    || typeof value.maskGrants.information !== 'function' || typeof value.maskGrants.announcement !== 'function'
    || Object.entries(value.maskGrants).some(([key, fn]) => !['information', 'announcement', 'factKey', 'option', 'day', 'invitation', 'actual', 'visit', 'declare'].includes(key) || typeof fn !== 'function')))
    add(issues, path + '.maskGrants', 'invalid-value', 'invalid grant mask');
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
  const callbacks = ['project', 'actual', 'nominationReference', 'preview', 'publicPolicy', 'storytellerExecution',
    'storytellerNominations', 'canCloseNominations', 'voteThreshold'];
  const fields = ['declarations', 'visits', 'startingVotes', ...callbacks];
  if (value.startingVotes !== undefined && (!Number.isSafeInteger(value.startingVotes) || (value.startingVotes as number) < 0))
    invalid(path + '.startingVotes', 'expected a non-negative integer');
  for (const field of Object.keys(value)) if (!fields.includes(field)) invalid(`${path}.${field}`, 'unknown day ability field');
  for (const field of callbacks) {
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
        || definition.invitedBy.accepts !== undefined && typeof definition.invitedBy.accepts !== 'function'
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

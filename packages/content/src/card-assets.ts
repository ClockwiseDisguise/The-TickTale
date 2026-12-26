import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentAssetPaths } from './assets.mjs';
import { canonicalRoleIds, ROLE_CATALOGUE_VERSION } from './role-catalogue.js';

export interface CardSnapshot<T> {
  readonly version: string;
  readonly digest: string;
  readonly rulesSource: Readonly<{ version: string; digest: string }>;
  readonly cards: Readonly<Record<string, T>>;
}

/** Empty AI copy is explicit release state, never a generated fallback. */
export interface AiCopySnapshot extends CardSnapshot<string> {
  readonly pendingAiCopy: readonly string[];
}

export interface PersonaCard {
  readonly id: string;
  readonly name: string;
  /** 玩家列表与聊天中显示的人设昵称。 */
  readonly nickname: string;
  readonly maxBubbles: 1 | 2;
  readonly temperament: string;
  readonly rhythm: string;
  readonly dramaFlavor: string;
  readonly underPressure: string;
  readonly dramaLevel: 'low' | 'mid' | 'high';
}

const personaFields = [
  'id', 'name', 'nickname', 'maxBubbles', 'temperament', 'rhythm', 'dramaFlavor', 'underPressure', 'dramaLevel',
] as const;
const visibleLine = /^(?!\s)(?![\s\S]*\s$)[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+$/u;

const sha256 = /^[a-f0-9]{64}$/;
const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) throw Error('Expected JSON object: ' + path);
  return value as Record<string, unknown>;
}

function requireFields(value: Record<string, unknown>, fields: readonly string[], path: string) {
  if (Object.keys(value).length !== fields.length || !fields.every(field => Object.hasOwn(value, field))) {
    throw Error('Unexpected JSON fields: ' + path);
  }
}

function parseJSON(text: string, path: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new Error('Invalid JSON: ' + path, { cause });
  }
}

function readIds(value: unknown, path: string, allowEmpty = false) {
  if (!Array.isArray(value) || (!allowEmpty && !value.length) ||
      !value.every((id): id is string => typeof id === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id))) {
    throw Error('Invalid card ID list: ' + path);
  }
  if (new Set(value).size !== value.length) throw Error('Duplicate card ID: ' + path);
  return value;
}

function personaText(value: unknown, field: string, path: string): string {
  if (!isText(value) || value !== value.normalize('NFC') || !visibleLine.test(value)
    || /\d+\s*号|[“”「」『』"]/u.test(value)) throw Error('Invalid persona ' + field + ': ' + path);
  return value;
}

function readPersona(text: string, id: string, path: string): PersonaCard {
  const value = record(parseJSON(text, path), path);
  requireFields(value, personaFields, path);
  const { id: actual, maxBubbles, dramaLevel } = value;
  if (actual !== id) throw Error('Invalid persona card: ' + path);
  if (maxBubbles !== 1 && maxBubbles !== 2) throw Error('Invalid persona maxBubbles: ' + path);
  if (dramaLevel !== 'low' && dramaLevel !== 'mid' && dramaLevel !== 'high') throw Error('Invalid persona dramaLevel: ' + path);
  const nickname = personaText(value.nickname, 'nickname', path);
  if ([...nickname].length > 12) throw Error('Invalid persona nickname: ' + path);
  const card: PersonaCard = {
    id, name: personaText(value.name, 'name', path), nickname, maxBubbles, dramaLevel,
    temperament: personaText(value.temperament, 'temperament', path),
    rhythm: personaText(value.rhythm, 'rhythm', path),
    dramaFlavor: personaText(value.dramaFlavor, 'dramaFlavor', path),
    underPressure: personaText(value.underPressure, 'underPressure', path),
  };
  if ([...JSON.stringify(card)].length > 280) throw Error('Oversized persona card: ' + path);
  return Object.freeze(card);
}

export async function loadContentCards(
  root = contentAssetPaths().root,
  registeredRoleIds?: readonly string[],
) {
  const resolvedRoot = await realpath(fileURLToPath(root));
  const contents = new Map<string, string>();
  async function readAsset(path: string, allowEmpty = false) {
    try {
      const file = await realpath(new URL(path, root));
      const location = relative(resolvedRoot, file);
      if (!location || location === '..' || location.startsWith('..' + sep) || isAbsolute(location)) {
        throw Error('Asset escapes the content package');
      }
      const text = (await readFile(file, 'utf8')).replace(/\r\n?/g, '\n');
      if (!allowEmpty && !text.trim()) throw Error('Empty asset');
      contents.set(path, text);
      return text;
    } catch (cause) {
      throw new Error('Cannot load content asset ' + path + ': ' + (cause instanceof Error ? cause.message : String(cause)), { cause });
    }
  }

  const path = 'manifest.json';
  const manifest = record(parseJSON(await readAsset(path), path), path);
  requireFields(manifest, [
    'formatVersion', 'version', 'knowledge', 'roleCatalogueVersion',
    'roleStrategies', 'roleActions', 'storytellerRoles', 'personas', 'interactionRules',
    ...(Object.hasOwn(manifest, 'pendingAiCopy') ? ['pendingAiCopy'] : []),
  ], path);
  const { formatVersion, version, knowledge, roleCatalogueVersion } = manifest;
  if (formatVersion !== 1 || typeof version !== 'string' || !/^content-\d{4}-\d{2}-\d{2}\.\d+$/.test(version)) {
    throw Error('Unsupported content manifest version: ' + path);
  }
  if (roleCatalogueVersion !== ROLE_CATALOGUE_VERSION) throw Error('Role catalogue version mismatch: ' + path);

  const knowledgePath = 'knowledge/manifest.json';
  const expected = record(knowledge, path + '/knowledge');
  requireFields(expected, ['version', 'digest'], path + '/knowledge');
  const summary = record(parseJSON(await readAsset(knowledgePath), knowledgePath), knowledgePath);
  const knowledgeVersion = typeof summary.version === 'string' && summary.version.trim() ? summary.version : String(expected.version ?? '');
  const knowledgeDigest = typeof summary.sha256 === 'string' && sha256.test(summary.sha256) ? summary.sha256 : String(expected.digest ?? '');
  const interactionFile = 'interaction-rules/official.json';
  const interactionRelease = record(manifest.interactionRules, path + '/interactionRules');
  requireFields(interactionRelease, ['version', 'digest'], path + '/interactionRules');
  const interactionText = await readAsset(interactionFile);
  record(parseJSON(interactionText, interactionFile), interactionFile);
  const rulesSource = Object.freeze({ version: knowledgeVersion, digest: knowledgeDigest });

  const strategyIds = readIds(manifest.roleStrategies, path + '/roleStrategies');
  if (!strategyIds.includes('unknown')) throw Error('Missing role strategy: role-strategies/unknown.md');
  const personaIds = readIds(manifest.personas, path + '/personas');
  const actionIds = readIds(manifest.roleActions, path + '/roleActions');
  const storytellerIds = readIds(manifest.storytellerRoles, path + '/storytellerRoles');

  // Legacy persona and strategy callers use the catalogue's canonical engine IDs.
  const registry = new Set(registeredRoleIds ?? canonicalRoleIds);
  if (registeredRoleIds && registry.size !== registeredRoleIds.length) throw Error('manifest.json: Duplicate registered role ID');
  for (const [directory, ids] of [['role-actions', actionIds], ['storyteller-roles', storytellerIds]] as const) {
    for (const id of ids) {
      if (id === 'unknown' || !registry.has(id)) throw Error('Unregistered role card: ' + directory + '/' + id + '.md');
    }
  }

  async function readRoleCards(directory: string, ids: readonly string[]) {
    const cards: Record<string, string> = Object.create(null);
    const texts = await Promise.all(ids.map(async id => {
      const allowEmpty = (directory === 'role-strategies' && id !== 'unknown') || directory === 'role-actions';
      return readAsset(directory + '/' + id + '.md', allowEmpty);
    }));
    for (const [index, id] of ids.entries()) cards[id] = texts[index]!.trim();
    return cards;
  }

  const personas: Record<string, PersonaCard> = Object.create(null);
  const [strategies, roleActions, storytellerRoles, personaCards] = await Promise.all([
    readRoleCards('role-strategies', strategyIds),
    readRoleCards('role-actions', actionIds),
    readRoleCards('storyteller-roles', storytellerIds),
    Promise.all(personaIds.map(async id => {
      const file = 'personas/' + id + '.json';
      return readPersona(await readAsset(file), id, file);
    })),
  ]);
  for (const card of personaCards) personas[card.id] = card;
  const pendingAiCopy = Object.freeze(strategyIds.filter(id => id !== 'unknown' && !strategies[id]));

  const rolesIndex = JSON.parse(await readAsset('knowledge/roles-index.json')) as { id: string }[];
  await Promise.all(rolesIndex.map(role => readAsset(`knowledge/roles/${role.id}.json`)));
  const digest = hash(JSON.stringify([...contents].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
  return { version, digest, rulesSource, strategies, roleActions, storytellerRoles, personas, pendingAiCopy };
}

import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentAssetPaths } from './assets.mjs';
import { canonicalRoleIds, experimentalRoleDescriptions, ROLE_CATALOGUE_VERSION } from './role-catalogue.js';
import { repositoryRoleArticles } from './knowledge/repository-roles.js';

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

export interface PersonaRewrite {
  readonly plain: string;
  readonly say: readonly string[];
}

export interface PersonaCard {
  readonly id: string;
  readonly name: string;
  /** 玩家列表与聊天中显示的人设昵称；风格名 `name` 不进入界面。 */
  readonly nickname: string;
  readonly maxBubbles: 1 | 2;
  readonly summary: string;
  readonly traits: readonly string[];
  readonly style: readonly string[];
  readonly stress: string;
  readonly rewrites: readonly PersonaRewrite[];
  readonly avoid: readonly string[];
}

const personaFields = ['id', 'name', 'nickname', 'maxBubbles', 'summary', 'traits', 'style', 'stress', 'rewrites', 'avoid'] as const;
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
  if (!isText(value)) throw Error('Invalid persona ' + field + ': ' + path);
  return value;
}

function personaTextList(value: unknown, field: string, path: string): readonly string[] {
  if (!Array.isArray(value) || !value.length || !value.every(isText)) throw Error('Invalid persona ' + field + ': ' + path);
  return Object.freeze(value);
}

function readPersonaRewrites(value: unknown, maxBubbles: PersonaCard['maxBubbles'], path: string): readonly PersonaRewrite[] {
  if (!Array.isArray(value)) throw Error('Invalid persona rewrites: ' + path);
  return Object.freeze(value.map((rewrite, index) => {
    const location = `${path}/rewrites/${index}`;
    const row = record(rewrite, location);
    requireFields(row, ['plain', 'say'], location);
    const plain = personaText(row.plain, 'plain', location);
    if (!Array.isArray(row.say) || row.say.length < 1 || row.say.length > maxBubbles) {
      throw Error('Invalid persona say: ' + location);
    }
    const say = row.say.map(bubble => {
      const line = personaText(bubble, 'say', location);
      if (/\d+\s*号/.test(line)) throw Error('Hard-coded numeric seat in persona say: ' + location);
      if (line !== line.normalize('NFC') || !visibleLine.test(line) || [...line].length > 300) {
        throw Error('Invalid persona say: ' + location);
      }
      return line;
    });
    return Object.freeze({ plain, say: Object.freeze(say) });
  }));
}

function readPersonaNickname(value: unknown, path: string): string {
  const nickname = personaText(value, 'nickname', path);
  if (nickname !== nickname.trim() || nickname !== nickname.normalize('NFC')
    || [...nickname].length > 12 || !visibleLine.test(nickname)) {
    throw Error('Invalid persona nickname: ' + path);
  }
  return nickname;
}

function readPersona(text: string, id: string, path: string): PersonaCard {
  const value = record(parseJSON(text, path), path);
  requireFields(value, personaFields, path);
  const { id: actual, name, maxBubbles } = value;
  if (actual !== id || !isText(name)) throw Error('Invalid persona card: ' + path);
  if (maxBubbles !== 1 && maxBubbles !== 2) throw Error('Invalid persona maxBubbles: ' + path);
  return Object.freeze({
    id, name, nickname: readPersonaNickname(value.nickname, path), maxBubbles,
    summary: personaText(value.summary, 'summary', path),
    traits: personaTextList(value.traits, 'traits', path),
    style: personaTextList(value.style, 'style', path),
    stress: personaText(value.stress, 'stress', path),
    rewrites: readPersonaRewrites(value.rewrites, maxBubbles, path),
    avoid: personaTextList(value.avoid, 'avoid', path),
  });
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
  // The full manifest commits to the versioned files. Wiki verification checks the files themselves.
  const files = record(summary.files, knowledgePath + '/files');
  const fileDigests = Object.values(files);
  if (!isText(expected.version) || summary.version !== expected.version || typeof expected.digest !== 'string' ||
      !sha256.test(expected.digest) || summary.sha256 !== expected.digest || !fileDigests.length ||
      !fileDigests.every(digest => typeof digest === 'string' && sha256.test(digest)) || hash(JSON.stringify(files)) !== expected.digest) {
    throw Error('Knowledge version or digest mismatch: ' + knowledgePath);
  }
  const interactionFile = 'interaction-rules/official.json';
  const interactionRelease = record(manifest.interactionRules, path+'/interactionRules');
  requireFields(interactionRelease,['version','digest'],path+'/interactionRules');
  const interactionText = await readAsset(interactionFile);
  const interactions = record(parseJSON(interactionText,interactionFile),interactionFile);
  if(interactions.version !== interactionRelease.version || hash(interactionText) !== interactionRelease.digest) throw Error('Interaction rules version or digest mismatch');
  const rulesSource = Object.freeze({ version: expected.version, digest: expected.digest });

  const strategyIds = readIds(manifest.roleStrategies, path + '/roleStrategies');
  if (!strategyIds.includes('unknown')) throw Error('Missing role strategy: role-strategies/unknown.md');
  const personaIds = readIds(manifest.personas, path + '/personas');
  const actionIds = readIds(manifest.roleActions, path + '/roleActions');
  const storytellerIds = readIds(manifest.storytellerRoles, path + '/storytellerRoles');
  const pendingAiCopy = Object.freeze(Object.hasOwn(manifest, 'pendingAiCopy')
    ? readIds(manifest.pendingAiCopy, path + '/pendingAiCopy', true) : []);
  for (const id of pendingAiCopy) {
    if (!canonicalRoleIds.includes(id) || !strategyIds.includes(id) || !actionIds.includes(id)) {
      throw Error('Invalid canonical strategy/action pair: ' + path + '/pendingAiCopy/' + id);
    }
  }
  const pending = new Set(pendingAiCopy);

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
      const isPending = (directory === 'role-strategies' || directory === 'role-actions') && pending.has(id);
      const text = await readAsset(directory + '/' + id + '.md', isPending);
      if (isPending && text.trim()) throw Error('Pending AI copy must be empty: ' + directory + '/' + id + '.md');
      return text;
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

  // Repository extensions are live rules, separate from the pinned Wiki mirror.
  contents.set('repository/role-descriptions', JSON.stringify(experimentalRoleDescriptions));
  contents.set('repository/role-articles', JSON.stringify(repositoryRoleArticles));
  const digest = hash(JSON.stringify([...contents].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
  return { version, digest, rulesSource, strategies, roleActions, storytellerRoles, personas, pendingAiCopy };
}

import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentAssetPaths } from './assets.mjs';
import { ROLE_CATALOGUE_VERSION } from './role-catalogue.js';

export interface CardSnapshot<T> {
  readonly version: string;
  readonly digest: string;
  readonly rulesSource: Readonly<{ version: string; digest: string }>;
  readonly cards: Readonly<Record<string, T>>;
}

export interface PersonaLine {
  readonly when: string;
  readonly say: string;
}

export interface PersonaCard {
  readonly id: string;
  readonly name: string;
  readonly who: string;
  readonly voice: string;
  readonly lines: readonly PersonaLine[];
  readonly avoid?: string;
}

const personaLimits = { who: 60, voice: 70, avoid: 30, when: 6, say: 35 } as const;
const personaFields = ['id', 'name', 'who', 'voice', 'lines', 'avoid'] as const;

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

function readIds(value: unknown, path: string) {
  if (!Array.isArray(value) || !value.length ||
      !value.every((id): id is string => typeof id === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id))) {
    throw Error('Invalid card ID list: ' + path);
  }
  if (new Set(value).size !== value.length) throw Error('Duplicate card ID: ' + path);
  return value;
}

function sized(value: unknown, field: keyof typeof personaLimits, path: string): string {
  if (!isText(value) || [...value].length > personaLimits[field]) throw Error('Invalid persona ' + field + ': ' + path);
  return value;
}

function readPersonaLines(value: unknown, path: string): readonly PersonaLine[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 4) throw Error('Invalid persona lines: ' + path);
  return Object.freeze(value.map(line => {
    const row = record(line, path);
    if (Object.keys(row).length !== 2 || !Object.hasOwn(row, 'when') || !Object.hasOwn(row, 'say')) {
      throw Error('Unexpected JSON fields: ' + path);
    }
    const when = sized(row.when, 'when', path);
    const say = sized(row.say, 'say', path);
    if (/\d+\s*号/.test(say)) throw Error('Hard-coded numeric seat in persona say: ' + path);
    return Object.freeze({ when, say });
  }));
}

function readPersona(text: string, id: string, path: string): PersonaCard {
  const value = record(parseJSON(text, path), path);
  const { id: actual, name } = value;
  if (!Object.keys(value).every(key => (personaFields as readonly string[]).includes(key)) ||
      personaFields.some(field => field !== 'avoid' && !Object.hasOwn(value, field))) {
    throw Error('Unexpected JSON fields: ' + path);
  }
  if (actual !== id || !isText(name)) throw Error('Invalid persona card: ' + path);
  return Object.freeze({
    id, name,
    who: sized(value.who, 'who', path),
    voice: sized(value.voice, 'voice', path),
    lines: readPersonaLines(value.lines, path),
    ...(Object.hasOwn(value, 'avoid') ? { avoid: sized(value.avoid, 'avoid', path) } : {}),
  });
}

export async function loadContentCards(root = contentAssetPaths().root) {
  const resolvedRoot = await realpath(fileURLToPath(root));
  const contents = new Map<string, string>();
  async function readAsset(path: string) {
    try {
      const file = await realpath(new URL(path, root));
      const location = relative(resolvedRoot, file);
      if (!location || location === '..' || location.startsWith('..' + sep) || isAbsolute(location)) {
        throw Error('Asset escapes the content package');
      }
      const text = (await readFile(file, 'utf8')).replace(/\r\n?/g, '\n');
      if (!text.trim()) throw Error('Empty asset');
      contents.set(path, text);
      return text;
    } catch (cause) {
      throw new Error('Cannot load content asset ' + path + ': ' + (cause instanceof Error ? cause.message : String(cause)), { cause });
    }
  }

  const path = 'manifest.json';
  const manifest = record(parseJSON(await readAsset(path), path), path);
  requireFields(manifest, ['formatVersion', 'version', 'knowledge', 'roleCatalogueVersion', 'roleStrategies', 'personas'], path);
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
  const rulesSource = Object.freeze({ version: expected.version, digest: expected.digest });

  const strategyIds = readIds(manifest.roleStrategies, path + '/roleStrategies');
  if (!strategyIds.includes('unknown')) throw Error('Missing role strategy: role-strategies/unknown.md');
  const personaIds = readIds(manifest.personas, path + '/personas');

  const strategies: Record<string, string> = Object.create(null);
  const personas: Record<string, PersonaCard> = Object.create(null);
  const [strategyText, personaCards] = await Promise.all([
    Promise.all(strategyIds.map(id => readAsset('role-strategies/' + id + '.md'))),
    Promise.all(personaIds.map(async id => {
      const file = 'personas/' + id + '.json';
      return readPersona(await readAsset(file), id, file);
    })),
  ]);
  for (const [index, id] of strategyIds.entries()) strategies[id] = strategyText[index]!.trim();
  for (const card of personaCards) personas[card.id] = card;

  const digest = hash(JSON.stringify([...contents].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
  return { version, digest, rulesSource, strategies, personas };
}

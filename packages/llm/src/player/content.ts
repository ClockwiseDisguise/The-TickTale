import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PlayerPromptText } from './prompts.js';
import { PLAYER_TURN_PROTOCOL_VERSION, type PlayerTask } from './types.js';

const root = new URL('../../content/player/', import.meta.url);
const manifestPath = 'manifest.json';
const alignments = ['good', 'evil', 'unknown'] as const;
const tasks = ['speech', 'choosePlayers', 'chooseRole', 'chooseAlignment', 'nominate', 'vote', 'ability', 'confirm'] as const satisfies readonly PlayerTask['kind'][];

function record(value: unknown, fields: readonly string[], location: string): Record<string, unknown> {
  if (typeof value !== 'object' || !value || Array.isArray(value)) throw Error('Expected JSON object: ' + location);
  const row = value as Record<string, unknown>;
  for (const key of Object.keys(row)) if (!fields.includes(key)) throw Error(location + ' has unknown field ' + key);
  for (const key of fields) if (!Object.hasOwn(row, key)) throw Error(location + ' is missing field ' + key);
  return row;
}

function parseManifest(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new Error('Invalid JSON: ' + manifestPath, { cause });
  }
}

export async function loadPlayerPromptText(): Promise<PlayerPromptText> {
  const resolvedRoot = await realpath(fileURLToPath(root));
  async function readAsset(path: string) {
    try {
      const file = await realpath(new URL(path, root));
      const location = relative(resolvedRoot, file);
      if (!location || location === '..' || location.startsWith('..' + sep) || isAbsolute(location)) {
        throw Error('Asset escapes the player content directory');
      }
      const text = (await readFile(file, 'utf8')).replace(/\r\n?/g, '\n');
      if (!text.trim()) throw Error('Empty asset');
      return text;
    } catch (cause) {
      throw new Error('Cannot load player prompt asset ' + path + ': ' + (cause instanceof Error ? cause.message : String(cause)), { cause });
    }
  }

  const manifest = record(parseManifest(await readAsset(manifestPath)),
    ['protocolVersion', 'contentVersion', 'common', 'output', 'repair', 'alignments', 'tasks'], manifestPath);
  const { protocolVersion, contentVersion } = manifest;
  if (protocolVersion !== PLAYER_TURN_PROTOCOL_VERSION) throw Error(manifestPath + ' has an unsupported protocolVersion');
  if (typeof contentVersion !== 'string' || !/^player-\d{4}-\d{2}-\d{2}\.\d+$/.test(contentVersion)) {
    throw Error(manifestPath + ' has an invalid contentVersion');
  }

  const paths = new Set<string>();
  function promptPath(value: unknown, field: string) {
    if (typeof value !== 'string' || !/^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*\.md$/.test(value)) {
      throw Error(manifestPath + ' has an invalid Markdown path for ' + field + ': ' + String(value));
    }
    if (paths.has(value)) throw Error(manifestPath + ' has a duplicate prompt path: ' + value);
    paths.add(value);
    return value;
  }

  const commonPath = promptPath(manifest.common, 'common');
  const outputPath = promptPath(manifest.output, 'output');
  const repairPath = promptPath(manifest.repair, 'repair');
  function promptPaths<K extends string>(value: unknown, keys: readonly K[], field: string) {
    const row = record(value, keys, manifestPath + '/' + field);
    return keys.map(key => [key, promptPath(row[key], `${field}.${key}`)] as const);
  }
  const alignmentPaths = promptPaths(manifest.alignments, alignments, 'alignments');
  const taskPaths = promptPaths(manifest.tasks, tasks, 'tasks');
  const texts = new Map(await Promise.all([...paths].sort().map(async path => [path, await readAsset(path)] as const)));
  const digest = createHash('sha256').update(JSON.stringify([
    protocolVersion, contentVersion, commonPath, outputPath, repairPath, alignmentPaths, taskPaths, [...texts],
  ])).digest('hex');
  const text = (path: string) => texts.get(path)!.trim();
  function promptTexts<K extends string>(entries: readonly (readonly [K, string])[]): Readonly<Record<K, string>> {
    return Object.freeze(Object.fromEntries(entries.map(([key, path]) => [key, text(path)])) as Record<K, string>);
  }
  return Object.freeze({
    protocolVersion, contentVersion, digest, common: text(commonPath), output: text(outputPath), repair: text(repairPath),
    alignments: promptTexts(alignmentPaths), tasks: promptTexts(taskPaths),
  });
}

import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';

const defaultRoot = new URL('../../content/storyteller/', import.meta.url);
const scenarios = ['bluffs', 'fake-info', 'registration', 'choose-player', 'madness', 'special-info'] as const;
export type StorytellerScenario = typeof scenarios[number];

export interface StorytellerPromptText {
  readonly protocolVersion: 3;
  readonly contentVersion: string;
  readonly digest: string;
  readonly system: string;
  readonly repair: string;
  readonly scenarios: Readonly<Record<StorytellerScenario, string>>;
}

function manifestRecord(value: unknown, keys: readonly string[], location: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(location + ' must be an object');
  const record = value as Record<string, unknown>;
  for (const key of keys) if (!Object.hasOwn(record, key)) throw Error(location + ' missing ' + key);
  for (const key of Object.keys(record)) if (!keys.includes(key)) throw Error(location + ' unknown field ' + key);
  return record;
}

/** One authoritative, immutable snapshot for both the synchronous prompt builder and the host. */
export function loadStorytellerPromptText(root = defaultRoot): StorytellerPromptText {
  const resolvedRoot = realpathSync(root);
  function read(path: string) {
    try {
      const file = realpathSync(new URL(path, root));
      const location = relative(resolvedRoot, file);
      if (!location || location === '..' || location.startsWith('..' + sep) || isAbsolute(location)) {
        throw Error('Asset escapes the storyteller content directory');
      }
      const text = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
      if (!text.trim()) throw Error('Empty asset');
      return text;
    } catch (cause) {
      throw new Error('Cannot load storyteller prompt asset ' + path, { cause });
    }
  }
  const raw = read('manifest.json');
  let value: unknown;
  try { value = JSON.parse(raw); } catch (cause) { throw new Error('Invalid JSON: manifest.json', { cause }); }
  const manifest = manifestRecord(value, ['protocolVersion', 'contentVersion', 'system', 'repair', 'scenarios'], 'manifest.json');
  const { protocolVersion, contentVersion } = manifest;
  if (protocolVersion !== 3) throw Error('manifest.json invalid protocolVersion');
  if (typeof contentVersion !== 'string' || !/^storyteller-\d{4}-\d{2}-\d{2}\.\d+$/.test(contentVersion)) {
    throw Error('manifest.json invalid contentVersion');
  }
  const paths = new Set<string>();
  function assetPath(path: unknown): string {
    if (typeof path !== 'string' || !/^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*\.md$/.test(path) || paths.has(path)) {
      throw Error('manifest.json invalid or duplicate Markdown path: ' + String(path));
    }
    paths.add(path);
    return path;
  }
  const systemPath = assetPath(manifest.system);
  const repairPath = assetPath(manifest.repair);
  const entries = manifestRecord(manifest.scenarios, scenarios, 'manifest.json/scenarios');
  const scenarioPaths = scenarios.map(key => [key, assetPath(entries[key])] as const);
  const texts = new Map([...paths].sort().map(path => [path, read(path)]));
  const digest = createHash('sha256').update(JSON.stringify([
    protocolVersion, contentVersion, systemPath, repairPath, scenarioPaths, [...texts],
  ])).digest('hex');
  const text = (path: string) => texts.get(path)!.trim();
  return Object.freeze({ protocolVersion, contentVersion, digest, system: text(systemPath), repair: text(repairPath),
    scenarios: Object.freeze(Object.fromEntries(scenarioPaths.map(([key, path]) => [key, text(path)])) as Record<StorytellerScenario, string>),
  });
}

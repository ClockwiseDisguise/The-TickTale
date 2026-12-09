import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContentCards } from '../src/card-assets.js';
import { canonicalRoleIds } from '../src/role-catalogue.js';
import { buildManifest } from './wiki-verify.js';

// Publish only the reviewed repository inputs. This command never fetches or
// invents source revisions and does not depend on local review artifacts.
const root = fileURLToPath(new URL('../', import.meta.url));
const readJson = async (path: string) => JSON.parse(await readFile(resolve(root, path), 'utf8'));
const writeJson = async (path: string, value: unknown) => writeFile(resolve(root, path), JSON.stringify(value, null, 2) + '\n');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const manifest = await readJson('manifest.json');
const officialText = (await readFile(resolve(root, 'interaction-rules/official.json'), 'utf8')).replace(/\r\n?/g, '\n');
const official = JSON.parse(officialText);
manifest.interactionRules = { version: official.version, digest: digest(officialText) };
const knowledge = await buildManifest(manifest.knowledge.version);
await writeJson('knowledge/manifest.json', knowledge);
manifest.knowledge = { version: knowledge.version, digest: knowledge.sha256 };
await writeJson('manifest.json', manifest);
const cards = await loadContentCards();
const pendingStrategies = manifest.roleStrategies.filter((id: string) => cards.pendingAiCopy.includes(id)).length;
const pendingActions = manifest.roleActions.filter((id: string) => cards.pendingAiCopy.includes(id)).length;
console.log(JSON.stringify({
  content: { version: cards.version, digest: cards.digest },
  knowledge: manifest.knowledge,
  roleCatalogueVersion: manifest.roleCatalogueVersion,
  interactionRules: manifest.interactionRules,
  roles: canonicalRoleIds.length,
  strategies: manifest.roleStrategies.length,
  actions: manifest.roleActions.length,
  aiCopy: { pendingRoles: cards.pendingAiCopy,
    strategies: { ready: manifest.roleStrategies.length - pendingStrategies, pending: pendingStrategies },
    actions: { ready: manifest.roleActions.length - pendingActions, pending: pendingActions } },
  interactions: { total: official.rules.length,
    automatic: official.rules.filter((rule: { support: string }) => rule.support === 'automatic').length,
    assisted: official.rules.filter((rule: { support: string }) => rule.support === 'assisted').length,
    unsupported: official.rules.filter((rule: { support: string }) => rule.support === 'unsupported').length },
}, null, 2));

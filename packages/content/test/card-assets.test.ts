import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, vi } from 'vitest';
import { contentAssetPaths } from '../src/assets.mjs';
import { loadContentCards } from '../src/card-assets.js';
import { publicRoleDescription } from '../src/role-catalogue.js';
import { repositoryRoleArticles } from '../src/knowledge/repository-roles.js';

const readOrder = vi.hoisted(() => ({
  track: undefined as ((name: string) => Promise<void>) | undefined,
}));

vi.mock('node:fs/promises', async load => {
  const fs = await load<typeof import('node:fs/promises')>();
  return { ...fs, readFile: async (path: string | URL, encoding: 'utf8') => {
    const text = await fs.readFile(path, encoding);
    await readOrder.track?.(basename(path instanceof URL ? path.pathname : path));
    return text;
  } };
});

async function fixture(run: (root: URL, outside: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'ticktale-content-'));
  try {
    const root = pathToFileURL(join(directory, 'content') + sep);
    await mkdir(new URL('knowledge/', root), { recursive: true });
    for (const path of ['manifest.json', 'knowledge/manifest.json', 'personas', 'role-strategies', 'role-actions', 'storyteller-roles', 'interaction-rules', 'README.md']) {
      await cp(new URL(path, contentAssetPaths().root), new URL(path, root), { recursive: true });
    }
    await run(root, directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const roleCardFamilies = [
  ['roleActions', 'role-actions', 'imp'],
  ['storytellerRoles', 'storyteller-roles', 'mayor'],
] as const;

it('rejects edited interaction rules without a matching release digest', () => fixture(async root => {
  const path = new URL('interaction-rules/official.json', root);
  const data = JSON.parse(await readFile(path, 'utf8'));
  data.rules[0].publicText += ' 修改';
  await writeFile(path, JSON.stringify(data));
  await expect(loadContentCards(root)).rejects.toThrow(/Interaction rules version or digest mismatch/);
}));

function roleCardFixture(run: (root: URL) => Promise<void>) {
  return fixture(async root => {
    const manifestPath = new URL('manifest.json', root);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.roleStrategies = manifest.roleStrategies.filter((id: string) => !manifest.pendingAiCopy?.includes(id));
    manifest.pendingAiCopy = [];
    for (const [field, directory, id] of roleCardFamilies) {
      manifest[field] = [id];
      await mkdir(new URL(directory + '/', root), { recursive: true });
      await writeFile(new URL(directory + '/' + id + '.md', root), '第一行\n第二行\n');
    }
    await writeFile(manifestPath, JSON.stringify(manifest));
    await run(root);
  });
}

it.each(roleCardFamilies)('includes all %s text in the same digest and normalizes line endings', (field, directory, id) => roleCardFixture(async root => {
  const path = new URL(directory + '/' + id + '.md', root);
  const before = await loadContentCards(root, ['imp', 'mayor', 'soldier']);
  expect(before[field]).toEqual({ [id]: '第一行\n第二行' });
  await writeFile(path, '第一行\r\n第二行\r\n');
  expect((await loadContentCards(root, ['imp', 'mayor', 'soldier'])).digest).toBe(before.digest);
  await writeFile(path, '第一行\n改写\n');
  const after = await loadContentCards(root, ['imp', 'mayor', 'soldier']);
  expect(after.digest).not.toBe(before.digest);
  expect(after.rulesSource).toEqual(before.rulesSource);
}));

it.each(roleCardFamilies)('requires unique registered IDs and valid files for %s', (field, directory, id) => roleCardFixture(async root => {
  const manifestPath = new URL('manifest.json', root);
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  async function rejectIds(ids: unknown, error: RegExp) {
    await writeFile(manifestPath, JSON.stringify({ ...manifest, [field]: ids }));
    await expect(loadContentCards(root, ['imp', 'mayor', 'soldier'])).rejects.toThrow(error);
  }
  await rejectIds(undefined, /Unexpected JSON fields/);
  await rejectIds([], /Invalid card ID list/);
  await rejectIds(['../outside'], /Invalid card ID list/);
  await rejectIds([id, id], /Duplicate card ID/);
  await rejectIds(['unknown'], /Unregistered role card.*unknown/);
  await rejectIds(['unregistered'], /Unregistered role card.*unregistered/);
  await rejectIds(['soldier'], /Cannot load content asset.*soldier\.md/);
  await writeFile(manifestPath, JSON.stringify(manifest));
  await writeFile(new URL(directory + '/' + id + '.md', root), ' \r\n\t');
  await expect(loadContentCards(root, ['imp', 'mayor', 'soldier'])).rejects.toThrow(new RegExp(id + '\\.md.*Empty asset'));
}));

it('validates declared role cards against the supplied registry', () => roleCardFixture(async root => {
  await expect(loadContentCards(root, ['imp', 'soldier'])).rejects.toThrow(/Unregistered role card.*mayor/);
  await expect(loadContentCards(root, ['imp', 'imp', 'mayor'])).rejects.toThrow(/Duplicate registered role ID/);
}));

it('accepts a role registered by the caller outside the public catalogue', () => roleCardFixture(async root => {
  const path = new URL('manifest.json', root);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  manifest.roleActions = ['custom-role'];
  await Promise.all([
    writeFile(path, JSON.stringify(manifest)),
    writeFile(new URL('role-actions/custom-role.md', root), '自定义角色行动指引\n'),
  ]);
  await expect(loadContentCards(root, ['custom-role', 'mayor'])).resolves.toMatchObject({
    roleActions: { 'custom-role': '自定义角色行动指引' },
  });
}));

it.each(roleCardFamilies)('rejects a catalogue alias declared in both indexes for %s', (field, directory) => fixture(async root => {
  const path = new URL('manifest.json', root);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  const alias = 'fortune-teller';
  manifest.roleStrategies.push(alias);
  manifest[field].push(alias);
  await Promise.all([
    writeFile(path, JSON.stringify(manifest)),
    writeFile(new URL(`role-strategies/${alias}.md`, root), '角色策略\n'),
    writeFile(new URL(`${directory}/${alias}.md`, root), '角色指引\n'),
  ]);
  await expect(loadContentCards(root)).rejects.toThrow(`Unregistered role card: ${directory}/${alias}.md`);
}));

it('recognizes canonical hyphenated card IDs independently of the strategy index', () => fixture(async root => {
  const path = new URL('manifest.json', root);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  manifest.roleStrategies = ['unknown'];
  manifest.pendingAiCopy = [];
  manifest.roleActions = ['scarlet-woman'];
  manifest.storytellerRoles = ['no-dashii'];
  await Promise.all([
    writeFile(path, JSON.stringify(manifest)),
    writeFile(new URL('role-actions/scarlet-woman.md', root), '红唇女郎行动指引\n'),
    writeFile(new URL('storyteller-roles/no-dashii.md', root), '诺·达鲺裁决指引\n'),
  ]);
  await expect(loadContentCards(root)).resolves.toMatchObject({
    roleActions: { 'scarlet-woman': '红唇女郎行动指引' },
    storytellerRoles: { 'no-dashii': '诺·达鲺裁决指引' },
  });
}));

it('includes changed card text in the digest and normalizes line endings', () => fixture(async root => {
  const card = new URL('role-strategies/unknown.md', root);
  const text = (await readFile(card, 'utf8')).replace(/\r\n?/g, '\n');
  const { digest } = await loadContentCards(root);
  await writeFile(card, text.replaceAll('\n', '\r\n'));
  expect((await loadContentCards(root)).digest).toBe(digest);
  await writeFile(card, text + '\n补问具体的观察。\n');
  expect((await loadContentCards(root)).digest).not.toBe(digest);
}));

it.each(['ability', 'rules'])('includes repository %s edits without changing the pinned Wiki digest', kind => fixture(async root => {
  const target = kind === 'ability' ? publicRoleDescription('balloonist')! : repositoryRoleArticles.Balloonist!.sections.rules![0]!;
  const original = Object.getOwnPropertyDescriptor(target, 'text')!;
  const before = await loadContentCards(root);
  try {
    Object.defineProperty(target, 'text', { ...original, value: original.value + '（规则更新）' });
    const after = await loadContentCards(root);
    expect(after.digest).not.toBe(before.digest);
    expect(after.rulesSource).toEqual(before.rulesSource);
  } finally {
    Object.defineProperty(target, 'text', original);
  }
}));

it('reports validated rules metadata from the same read and ignores README edits', () => fixture(async root => {
  const path = new URL('knowledge/manifest.json', root);
  const { version, sha256 } = JSON.parse(await readFile(path, 'utf8'));
  const snapshot = await loadContentCards(root);
  expect(snapshot.rulesSource).toEqual({ version, digest: sha256 });
  expect(Object.isFrozen(snapshot.rulesSource)).toBe(true);
  await writeFile(new URL('README.md', root), 'Updated editing notes.');
  expect((await loadContentCards(root)).digest).toBe(snapshot.digest);
}));

it('keeps the same digest when asset reads complete in different orders', () => fixture(async root => {
  async function readInOrder(first: string, second: string) {
    const completed: string[] = [];
    let completeFirst!: () => void;
    const firstRead = new Promise<void>(resolve => { completeFirst = resolve; });
    readOrder.track = async name => {
      if (name === first) {
        completed.push(name);
        completeFirst();
      }
      if (name === second) {
        await firstRead;
        completed.push(name);
      }
    };
    const { digest } = await loadContentCards(root);
    expect(completed).toEqual([first, second]);
    return digest;
  }
  try {
    const digest = await readInOrder('baron.md', 'washerwoman.md');
    expect(await readInOrder('washerwoman.md', 'baron.md')).toBe(digest);
  } finally {
    readOrder.track = undefined;
  }
}));

it('rejects missing or empty files, including the perceived-unknown strategy', () => fixture(async root => {
  const card = new URL('role-strategies/unknown.md', root);
  await writeFile(card, '\r\n  ');
  await expect(loadContentCards(root)).rejects.toThrow(/unknown\.md.*Empty asset/);
  await rm(card);
  await expect(loadContentCards(root)).rejects.toThrow(/unknown\.md/);
}));

it('rejects undeclared persona fields and verifies the ID matches its file', () => fixture(async root => {
  const path = new URL('personas/cold-recorder.json', root);
  const persona = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...persona, mood: 'calm' }));
  await expect(loadContentCards(root)).rejects.toThrow(/fields.*personas\/cold-recorder\.json/);
  await writeFile(path, JSON.stringify({ ...persona, id: 'pink-elf' }));
  await expect(loadContentCards(root)).rejects.toThrow(/Invalid persona card.*personas\/cold-recorder\.json/);
}));

it('requires a valid bubble limit and nonempty persona text lists', () => fixture(async root => {
  const path = new URL('personas/pink-elf.json', root);
  const card = JSON.parse(await readFile(path, 'utf8'));
  const rejects = async (patch: Record<string, unknown>, error: RegExp) => {
    await writeFile(path, JSON.stringify({ ...card, ...patch }));
    await expect(loadContentCards(root)).rejects.toThrow(error);
  };
  for (const maxBubbles of [0, 3, 4, 1.5, '2']) await rejects({ maxBubbles }, /persona maxBubbles/);
  await rejects({ summary: ' ' }, /persona summary/);
  await rejects({ stress: 2 }, /persona stress/);
  await rejects({ traits: [] }, /persona traits/);
  await rejects({ style: ['说清楚', ' '] }, /persona style/);
  await rejects({ avoid: '避开空话' }, /persona avoid/);
  await rejects({ avoid: undefined }, /Unexpected JSON fields/);
}));

it('requires a nonempty, single-line nickname of at most 12 characters', () => fixture(async root => {
  const path = new URL('personas/pink-elf.json', root);
  const card = JSON.parse(await readFile(path, 'utf8'));
  const rejects = async (nickname: unknown, error: RegExp) => {
    await writeFile(path, JSON.stringify({ ...card, nickname }));
    await expect(loadContentCards(root)).rejects.toThrow(error);
  };
  await rejects(undefined, /Unexpected JSON fields/);
  for (const nickname of ['', ' ', 3, ' 小桃子', '小桃子 ', '小\n桃子', 'e\u0301']) await rejects(nickname, /persona nickname/);
  await rejects('𠮷'.repeat(13), /persona nickname/);
  await writeFile(path, JSON.stringify({ ...card, nickname: '𠮷'.repeat(12) }));
  await expect(loadContentCards(root)).resolves.toMatchObject({ personas: { 'pink-elf': { nickname: '𠮷'.repeat(12) } } });
}));

it('requires a rewrite with bounded, single-line NFC bubbles', () => fixture(async root => {
  const path = new URL('personas/cold-recorder.json', root);
  const card = JSON.parse(await readFile(path, 'utf8'));
  const rejects = async (rewrite: unknown, error: RegExp) => {
    await writeFile(path, JSON.stringify({ ...card, rewrites: [rewrite] }));
    await expect(loadContentCards(root)).rejects.toThrow(error);
  };
  await rejects({ say: ['甲'] }, /fields/);
  await rejects({ plain: ' ', say: ['甲'] }, /persona plain/);
  const plain = '说明观察';
  for (const say of ['甲', [], ['甲', '乙'], [' '], ['甲\n乙'], ['甲\u2028乙'], ['e\u0301'], ['𠮷'.repeat(301)]]) {
    await rejects({ plain, say }, /persona say/);
  }
  const rewrites = [{ plain, say: ['𠮷'.repeat(300)] }];
  await writeFile(path, JSON.stringify({ ...card, rewrites }));
  await expect(loadContentCards(root)).resolves.toMatchObject({ personas: { 'cold-recorder': { rewrites } } });
}));

it.each(['我先听听3号。', '我先听听12号。', '我先听听12 \t号。'])(
  'rejects hard-coded numeric seat references in persona speech %j',
  say => fixture(async root => {
    const path = new URL('personas/pink-elf.json', root);
    const card = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...card, rewrites: [{ plain: '我想先听。', say: [say] }] }));
    await expect(loadContentCards(root)).rejects.toThrow(/numeric seat.*personas\/pink-elf\.json/);
  }),
);

it('accepts ordinary numbers and relational seat placeholders in persona speech', () => fixture(async root => {
  const path = new URL('personas/pink-elf.json', root);
  const card = JSON.parse(await readFile(path, 'utf8'));
  const rewrites = [
    { plain: '我收到线索了。', say: ['我有2条线索。'] },
    { plain: '我想听一位邻居发言。', say: ['我想听听【左邻】怎么说。'] },
  ];
  await writeFile(path, JSON.stringify({ ...card, rewrites }));
  await expect(loadContentCards(root)).resolves.toMatchObject({ personas: { 'pink-elf': { rewrites } } });
}));

it('checks the manifest schema, unique IDs and matching metadata versions', () => fixture(async root => {
  const path = new URL('manifest.json', root);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  const rejects = async (patch: Record<string, unknown>, error: RegExp) => {
    await writeFile(path, JSON.stringify({ ...manifest, ...patch }));
    await expect(loadContentCards(root)).rejects.toThrow(error);
  };
  await rejects({ formatVersion: 3 }, /Unsupported content manifest version/);
  await rejects({ roleCatalogueVersion: 'wrong' }, /Role catalogue version mismatch/);
  await rejects({ knowledge: { ...manifest.knowledge, version: 'wrong' } }, /Knowledge version or digest mismatch: knowledge\/manifest\.json/);
  await rejects({ knowledge: { ...manifest.knowledge, digest: '0'.repeat(64) } }, /Knowledge version or digest mismatch/);
  await rejects({ roleStrategies: ['unknown', 'unknown'] }, /Duplicate card ID/);
  await rejects({ roleStrategies: ['unknown', '../outside'] }, /Invalid card ID/);
}));

it('rejects files reached through a symlink outside the content package', ({ skip }) => fixture(async (root, outside) => {
  const external = join(outside, 'external');
  const personas = new URL('personas', root);
  await cp(personas, external, { recursive: true });
  await rm(personas, { recursive: true });
  try {
    await symlink(external, personas, 'junction');
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      skip('This Windows environment forbids creating junctions');
      return;
    }
    throw error;
  }
  await expect(loadContentCards(root)).rejects.toThrow(/personas\/[^ ]+\.json.*escapes the content package/);
}));

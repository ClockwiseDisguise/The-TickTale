import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { characterName } from '../src/define-character.js';
import { createOfficialRegistry, officialCharacters } from '../src/registry.js';
import { canonicalRoleIds, publicRoleDescription, publicRoleNameAliases } from '@ticktale/content/roles';

it('keeps public role IDs, teams and accepted names aligned with the executable roles', () => {
  const roles = createOfficialRegistry().all();
  expect([...canonicalRoleIds].sort()).toEqual(roles.map(plugin => plugin.id).sort());
  for (const plugin of roles) {
    const description = publicRoleDescription(plugin.id);
    expect(description, plugin.id).toMatchObject({ category: plugin.team });
    expect([description!.name, ...publicRoleNameAliases(plugin.id)], plugin.id).toContain(characterName(plugin.id));
  }
});

it('keeps official night scheduling consistent with the documented cross-role order', () => {
  const markdown = readFileSync(new URL('../../../docs/reference/rules/CharacterSkills.md', import.meta.url), 'utf8');
  const lines = markdown.split(/\r?\n/);
  const header = lines.findIndex(line => /^\|\s*行动顺序\s*\|/.test(line));
  expect(header).toBeGreaterThanOrEqual(0);
  const table = new Map<string, { firstNightOrder?: number; order?: number }>();
  const roleNames = new Set(officialCharacters.map(plugin => characterName(plugin.id)));
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    const cells = line.split('|').map(cell => cell.trim());
    const value = Number(cells[2]);
    expect(Number.isSafeInteger(value) && value >= 0, line).toBe(true);
    for (const [index, key] of [[3, 'firstNightOrder'], [4, 'order']] as const) {
      const cell = cells[index]!;
      const name = roleNames.has(cell) ? cell : cell.replace(/（[^）]*）/g, '').trim();
      if (!name) continue;
      const entry = table.get(name) ?? {};
      expect(entry[key], `${name}: duplicate ${key} in reference`).toBeUndefined();
      entry[key] = value;
      table.set(name, entry);
    }
  }
  for (const plugin of officialCharacters) {
    const name = characterName(plugin.id);
    expect(name, plugin.id).toBeDefined();
    expect({ firstNightOrder: plugin.firstNightOrder, order: plugin.order }, `${plugin.id} (${name})`)
      .toEqual({ firstNightOrder: table.get(name!)?.firstNightOrder, order: table.get(name!)?.order });
  }
});

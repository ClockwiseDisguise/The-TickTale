// 协议只承载玩家看得见的输入。公开记录和说书人审核卡共用这些格式。
export type FormClaim = { type: 'custom'; tag: string; text?: string };
export type Pair = { target: number; role: string };
export const privateForms = ['privateQuestion', 'privateRequest', 'privateTarget', 'privateInvitation'] as const;
export const publicForms = ['publicTarget', 'publicEarlyTarget', 'publicAfterDeath', 'publicConfirm', 'publicNominee',
  'publicStatement', 'publicRole', 'publicPairs', 'publicTeams', 'publicAfterExecution', 'publicInvitation'] as const;

export function isMaskedForm(id: string): id is typeof privateForms[number] | typeof publicForms[number] {
  return privateForms.some(value => value === id) || publicForms.some(value => value === id);
}

function parse(text?: string): unknown {
  try { return text ? JSON.parse(text) : undefined; } catch { return undefined; }
}

export function pairs(text?: string): Pair[] {
  const value = parse(text);
  if (!Array.isArray(value) || value.length > 5 || !value.every(item => item && typeof item === 'object'
    && Object.keys(item).length === 2 && Number.isSafeInteger(item.target)
    && typeof item.role === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(item.role))) return [];
  return value;
}

export function groups(text?: string): [number[], number[]] {
  const value = parse(text);
  if (!Array.isArray(value) || value.length !== 2 || !value.every(item => Array.isArray(item)
    && item.every(Number.isSafeInteger)) || new Set(value.flat()).size !== value.flat().length) return [[], []];
  return [value[0], value[1]];
}

export function anonymousClaimText(claim: FormClaim, name: (seat: number) => string, roleName: (id: string) => string) {
  const { tag, text } = claim;
  switch (tag) {
    case 'publicTarget': case 'publicEarlyTarget': case 'publicAfterDeath': case 'publicAfterExecution':
    case 'publicInvitation': return '发动能力，选择了' + name(Number(text));
    case 'publicRole': return '发动能力，选择了' + roleName(text ?? '');
    case 'publicStatement': return '发动能力，声明「' + text + '」';
    case 'publicPairs': return '发动能力，选择了' + pairs(text).map(p => name(p.target) + '与' + roleName(p.role)).join('、');
    case 'publicTeams': return '发动能力，' + groups(text).map((group, i) =>
      '第' + (i + 1) + '组为' + (group.map(name).join('、') || '空')).join('，');
    case 'publicConfirm': case 'publicNominee': return '发动了能力';
    default: return undefined;
  }
}

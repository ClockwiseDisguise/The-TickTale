import { ownPlayerClaimText, ownRoleChange, playerChatId } from './evidence.js';
import { hasPublicAbility } from './role-selection.js';
import { disclosureKinds, type PlayerContext, type PlayerDisclosure, type PlayerDisclosureKind, type PlayerSpeechMemo,
  type PlayerSpeechOpportunity, type PlayerStrategy } from './types.js';
import { integer, keys, member, object, text, unique } from './validation.js';

const conditions = ['nominated', 'newEvidence'] as const;
const preferences = ['shareEarly', 'verifyFirst'] as const;

function snapshotStrategy(input: PlayerStrategy, roles: NonNullable<PlayerContext['scriptRoles']>): PlayerStrategy {
  const row = object(input);
  keys(row, ['considerRoleId', 'reconsiderOn', 'preferences']);
  const weights: Partial<Record<typeof preferences[number], number>> = {};
  if (row.preferences !== undefined) {
    const supplied = object(row.preferences);
    keys(supplied, preferences);
    for (const key of preferences) {
      const weight = supplied[key];
      if (weight === undefined) continue;
      if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0 || weight > 1) throw new Error('策略偏好超出范围');
      weights[key] = weight;
    }
  }
  return {
    considerRoleId: row.considerRoleId == null ? null : member(row.considerRoleId, roles.filter(hasPublicAbility).map(role => role.id)),
    ...(row.reconsiderOn === undefined ? {} : { reconsiderOn: member(row.reconsiderOn, conditions) }),
    ...(row.preferences === undefined ? {} : { preferences: weights }),
  };
}

export function snapshotSpeechSettings(input: PlayerContext, roles: NonNullable<PlayerContext['scriptRoles']>): Pick<PlayerContext,
  'speechContractVersion' | 'strategy' | 'speechStyle' | 'disclosedToAudience'> {
  if (input.speechContractVersion === undefined || input.speechContractVersion === 1) return {};
  member(input.speechContractVersion, [2]);
  return { speechContractVersion: 2,
    ...(input.strategy === undefined ? {} : { strategy: snapshotStrategy(input.strategy, roles) }),
    ...(input.speechStyle === undefined ? {} : { speechStyle: text(input.speechStyle, 600) }),
    ...(input.disclosedToAudience === undefined ? {} : { disclosedToAudience: input.disclosedToAudience.map(mark => ({
      sourceId: text(mark.sourceId, 1200), kind: member(mark.kind, disclosureKinds),
    })) }),
  };
}

/** Null means the public audience. A multi-recipient opportunity has no single private claim. */
export function audienceForClaims(task: PlayerSpeechOpportunity) {
  if (task.kind === 'reply') return task.peerId;
  if (task.kind === 'direct' && task.peerIds.length === 1) return task.peerIds[0]!;
  return null;
}

export function disclosedForSpeech(input: PlayerContext, task: PlayerSpeechOpportunity) {
  const marks = new Map<string, Set<PlayerDisclosureKind>>();
  for (const { sourceId, kind } of input.disclosedToAudience ?? []) {
    const kinds = marks.get(sourceId) ?? new Set<PlayerDisclosureKind>();
    kinds.add(kind);
    marks.set(sourceId, kinds);
  }
  const disclosed: (PlayerDisclosure & { body: string; peerId?: string })[] = [];
  const append = (sourceId: string, body: string, peerId?: string) => {
    const kinds = marks.get(sourceId) ?? new Set<PlayerDisclosureKind>();
    const roles = input.scriptRoles ?? [];
    const words = ownPlayerClaimText(body, roles);
    const roleChange = ownRoleChange(words, roles);
    if (roleChange === null) kinds.add('retraction');
    else if (roleChange !== undefined) kinds.add('roleClaim');
    for (const kind of kinds)
      disclosed.push({ sourceId, kind, body, ...(peerId === undefined ? {} : { peerId }) });
  };
  for (const row of input.publicFacts ?? []) {
    if (row.claimantSeat === input.seat && row.statementBody !== undefined) append(row.id, row.statementBody);
  }
  const peers = task.kind === 'reply' ? [task.peerId] : task.kind === 'direct' ? task.peerIds : [];
  for (const row of input.chat ?? []) {
    if (row.gameId !== input.gameId || row.senderId !== input.playerId || (row.recipientId && !peers.includes(row.recipientId))) continue;
    append(playerChatId(row), row.body, row.recipientId);
  }
  return disclosed;
}

/** Trim complete rendered lines, removing the examples heading with its last example. */
export function fitSpeechStyle(style: string, available: number) {
  const lines = style.split('\n');
  while (lines.length) {
    if (!lines.at(-1)!.trim() || /^口吻示例[（(:：]/u.test(lines.at(-1)!)) { lines.pop(); continue; }
    const speechStyle = lines.join('\n');
    if (JSON.stringify({ speechStyle }).length - 1 <= available) return speechStyle;
    lines.pop();
  }
}

export function optionalMemoContract(roleIds: readonly string[]) {
  return { considerRoleId: [...new Set(roleIds), null], reconsiderOn: conditions,
    marks: '可选数组。每项只有 bubble（实际气泡下标，从 0 开始）和 kind（roleClaim、readingClaim、retraction、inference 或 commitment）。沉默没有气泡。' };
}

export function parseSpeechMemo(value: unknown, allowedRoles: readonly (string | null)[], bubbleCount: number): PlayerSpeechMemo {
  const row = object(value);
  keys(row, ['considerRoleId', 'reconsiderOn', 'marks']);
  let marks: PlayerSpeechMemo['marks'];
  if (Object.hasOwn(row, 'marks')) {
    if (!bubbleCount || !Array.isArray(row.marks) || row.marks.length > bubbleCount * disclosureKinds.length) throw new Error('标记必须对应实际气泡');
    marks = row.marks.map(item => {
      const mark = object(item);
      keys(mark, ['bubble', 'kind']);
      const bubble = integer(mark.bubble, 0);
      if (bubble >= bubbleCount) throw new Error('气泡下标越界');
      return { bubble, kind: member(mark.kind, disclosureKinds) };
    });
    unique(marks.map(mark => mark.bubble + ':' + mark.kind));
  }
  return { ...(Object.hasOwn(row, 'considerRoleId') ? { considerRoleId: member(row.considerRoleId, allowedRoles) } : {}),
    ...(Object.hasOwn(row, 'reconsiderOn') ? { reconsiderOn: member(row.reconsiderOn, conditions) } : {}),
    ...(marks === undefined ? {} : { marks }) };
}

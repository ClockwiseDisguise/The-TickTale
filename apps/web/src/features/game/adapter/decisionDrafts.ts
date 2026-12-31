import type { ActionCardDto, DecisionDto } from '@ticktale/protocol';
import type { InformationChoice } from '../night/types';

interface InformationDraft { players: [string | null, string | null]; roleId: string | null; none: boolean }
export interface DecisionDrafts {
  notices: Record<string, string>;
  noticeVersions: Record<string, number>;
  information: Record<string, InformationDraft>;
  bluffs: Record<string, string[]>;
}
export const emptyInformation = (): InformationDraft => ({ players: [null, null], roleId: null, none: false });
export function draftKey(card: Pick<ActionCardDto, 'cardId' | 'decisionId' | 'revision'>): string {
  return `${card.cardId}:${card.decisionId ?? 'readonly'}:${card.revision}`;
}

type RoleIcon = (roleId: string) => string;

export function informationChoice(decision: DecisionDto, drafts: DecisionDrafts, uiRole: RoleIcon, seatId: (seat: number) => string = String): InformationChoice {
  const draft = drafts.information[decision.id] ?? emptyInformation();
  const pairs = decision.pairs.map(pair => ({ first: seatId(pair.first), second: seatId(pair.second), roles: pair.roles.map(uiRole) }));
  const matchesPlayers = (pair: typeof pairs[number], selected: readonly (string | null)[]) => selected.every(id => id === null || pair.first === id || pair.second === id);
  const matchingRole = pairs.filter(pair => !draft.roleId || pair.roles.includes(draft.roleId));
  const eligiblePairs: InformationChoice['eligiblePairs'] = matchingRole.map(pair => [pair.first, pair.second]);
  const eligible = (slot: 0 | 1): string[] => {
    const other = draft.players[slot === 0 ? 1 : 0];
    return [...new Set(matchingRole.filter(pair => matchesPlayers(pair, [other]))
      .flatMap(pair => [pair.first, pair.second]).filter(id => id !== other))];
  };
  const eligibleRoles = [...new Set(pairs.filter(pair => matchesPlayers(pair, draft.players)).flatMap(pair => pair.roles))];
  const ready = draft.none ? decision.allowNone : !!draft.players[0] && !!draft.players[1] && draft.players[0] !== draft.players[1] && !!draft.roleId
    && pairs.some(pair => matchesPlayers(pair, draft.players) && pair.roles.includes(draft.roleId!));
  return { players: [...draft.players], roleId: draft.roleId, eligiblePlayers: [eligible(0), eligible(1)], eligiblePairs, eligibleRoles, ready, allowNone: decision.allowNone, noneSelected: draft.none };
}

/** Keep still-authorized picks, including incomplete bluff drafts, for the same decision. */
export function reconcileDrafts(decisions: readonly DecisionDto[], drafts: DecisionDrafts, uiRole: RoleIcon, seatId: (seat: number) => string = String) {
  const ids = new Set(decisions.map(decision => decision.id));
  for (const group of [drafts.information, drafts.bluffs, drafts.notices, drafts.noticeVersions]) {
    for (const id of Object.keys(group)) if (!ids.has(id)) delete group[id];
  }
  for (const decision of decisions) {
    const draft = drafts.information[decision.id];
    if (draft) {
      const before = JSON.stringify(draft);
      if (decision.type !== 'pairInformation') {
        drafts.information[decision.id] = emptyInformation();
      } else {
        const pairs = decision.pairs.map(pair => ({ players: [seatId(pair.first), seatId(pair.second)], roles: pair.roles.map(uiRole) }));
        draft.players = draft.players.map(id => id && pairs.some(pair => pair.players.includes(id)) ? id : null) as InformationDraft['players'];
        if (!pairs.some(pair => draft.players.every(id => id === null || pair.players.includes(id)))) draft.players[1] = null;
        if (draft.roleId && !pairs.some(pair => pair.roles.includes(draft.roleId!) && draft.players.every(id => id === null || pair.players.includes(id)))) draft.roleId = null;
        if (!decision.allowNone) draft.none = false;
      }
      if (before !== JSON.stringify(drafts.information[decision.id])) {
        drafts.notices[decision.id] = '可选范围已更新，已清除失效的选择。';
        drafts.noticeVersions[decision.id] = (drafts.noticeVersions[decision.id] ?? 0) + 1;
      }
    }
    const bluffs = drafts.bluffs[decision.id];
    if (bluffs) {
      const valid = decision.type === 'bluffs' ? bluffs.filter(role => decision.roles.includes(role)).slice(0, decision.max) : [];
      if (valid.length !== bluffs.length) {
        drafts.bluffs[decision.id] = valid;
        drafts.notices[decision.id] = '可选范围已更新，已清除失效的选择。';
        drafts.noticeVersions[decision.id] = (drafts.noticeVersions[decision.id] ?? 0) + 1;
      }
    }
  }
}

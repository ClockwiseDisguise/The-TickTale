import { getCopy } from '../../../shared/i18n';
import { journalRoleName } from '../journal/journalRendering';
import { isStoryteller, type DeclarationRegistration, type RoomSnapshot } from '../model';
import type { DeclarationClaim, PublicClaimRoleId } from './declarations';
import { CLAIM_META } from './declarations';

type Details = NonNullable<RoomSnapshot['declarationReviewDetails']>;
type Plan = NonNullable<Details['registrationPlan']>;
type Query = Plan['queries'][number];
type Identity = Query['candidates'][number];
export type Ruling = { label: string; registration?: DeclarationRegistration; statementTruth?: boolean };

const impairedCopy: Partial<Record<PublicClaimRoleId, string>> = {
  Slayer: '本次射击不会生效。',
  Klutz: '本次选择不会导致其阵营落败。',
  Alsaahir: '本次指认不会使善良阵营获胜。',
  Psychopath: '本次杀害不会生效。',
  Cultleader: '本次邀请不会使其阵营获胜。',
  Damsel: '本次猜测不会导致其阵营落败。',
};

function effectNote(snapshot: RoomSnapshot, role: PublicClaimRoleId, claim: DeclarationClaim, details: Details) {
  if (role === 'Alchemist' || role === 'Magician') return isStoryteller(snapshot) && (details.poisoned || details.drunk || !details.eligible)
    ? details.reviewEffect : undefined;
  const { english, label } = getCopy();
  const name = CLAIM_META[role].title;
  const character = 'The ' + label(name);
  const status = (poisoned: boolean | undefined) => poisoned ? 'poisoned' : 'drunk';
  if (role === 'Damsel' && claim.type === 'roleGuess' && isStoryteller(snapshot)) {
    const seat = snapshot.seats.find(item => item.number === claim.guesses[0]?.target);
    const target = snapshot.secretSeats.find(item => item.id === seat?.id);
    if (target?.trueRole !== 'Damsel' || !seat?.alive) return;
    const state = target.poisoned ? '中毒' : target.drunk ? '醉酒' : undefined;
    if (english && state) return 'The Damsel is ' + status(target.poisoned) + '. ' + label(impairedCopy.Damsel!);
    return state && `落难少女已${state}，${impairedCopy.Damsel}`;
  }
  if (details.eligible === false && details.remaining === undefined && details.actualRole.toLowerCase() !== role.toLowerCase()) {
    if (english) return 'This player does not have the ' + label(name) + ' ability. The ' + (role === 'Slayer' ? 'shot' : 'claim') + ' has no effect.';
    return `该玩家不具备${name}能力，本次${role === 'Slayer' ? '射击' : '声明'}不会生效。`;
  }
  if (details.remaining === 0) return english ? character + ' has no uses left. This claim has no effect.' : `${name}已用完行动次数，本次声明不会生效。`;
  if (details.eligible === false && details.remaining !== undefined) return english ? character + ' cannot use their ability. This claim has no effect.' : `${name}当前无法使用能力，本次声明不会生效。`;
  const state = details.poisoned ? '中毒' : details.drunk ? '醉酒' : undefined;
  if (state && english) {
    const prefix = character + ' is ' + status(details.poisoned) + '. ';
    if (role === 'Yishi' || role === 'Geling') return prefix + 'Record the choice. Check drunkenness and poisoning when the ability resolves tonight.';
    if (impairedCopy[role]) return prefix + label(impairedCopy[role]!);
  }
  if (state && (role === 'Yishi' || role === 'Geling')) return `${name}当前${state}，请照常记录。能力在当晚结算时检查醉酒和中毒。`;
  if (state && impairedCopy[role]) return `${name}已${state}，${impairedCopy[role]}`;
  return details.reviewEffect;
}

function reviewText(text: string) {
  const { english, label, seat } = getCopy();
  if (!english) return label(text);
  const guess = /^(.+)已(中毒|醉酒|失去能力)，猜对也不会限制恶魔今晚的选择。$/.exec(text);
  if (guess) return 'The ' + label(guess[1]!) + (guess[2] === '中毒' ? ' is poisoned' : guess[2] === '醉酒' ? ' is drunk' : ' has no ability') + '. Even a correct guess does not restrict the Demon’s choice tonight.';
  const target = /^([0-9]+) 号是(.+)，恶魔今晚必须选择这名玩家。$/.exec(text);
  if (target) return seat(target[1]!) + ' is the ' + label(target[2]!) + '. The Demon must choose this player tonight.';
  return label(text);
}

function preferred(query: Query, matches: (candidate: Identity) => boolean) {
  const actual = query.actual;
  return query.candidates.find(candidate => matches(candidate) && candidate.role === actual.role
    && candidate.alignment === actual.alignment && candidate.team === actual.team) ?? query.candidates.find(matches);
}

function registration(plan: Plan, identities: Identity[]): DeclarationRegistration {
  return {
    planId: plan.id, revision: plan.revision, authorityRevision: plan.authorityRevision,
    choices: plan.queries.map((query, index) => ({ queryId: query.id, identity: identities[index]! })),
  };
}

export function declarationRulings(snapshot: RoomSnapshot, role: PublicClaimRoleId | undefined, claim: DeclarationClaim | undefined): {
  note?: string; result?: string; options: Ruling[];
} {
  const details = snapshot.declarationReviewDetails;
  const label = role ? CLAIM_META[role].confirm : '确认声明';
  if (!role || !claim || !details) return { options: [{ label }] };
  const rawNote = effectNote(snapshot, role, claim, details);
  const note = rawNote && reviewText(rawNote);
  if ((role === 'Alchemist' || role === 'Magician') && isStoryteller(snapshot) && !note && details.reviewEffect) {
    return { result: reviewText(details.reviewEffect), options: [{ label }] };
  }
  if (role === 'Gossip' && details.eligible && !note) {
    return { options: [{ label: '声明为真', statementTruth: true }, { label: '声明为假', statementTruth: false }] };
  }
  const plan = details.registrationPlan;
  if (!plan) return { note, options: [{ label }] };
  const query = plan.queries[0]!;
  if (!note && plan.queries.length === 1) {
    const { english, label: translate } = getCopy();
    const target = english ? `#${query.targetSeat} (${translate(journalRoleName(query.actual.role))})` : `${query.targetSeat} 号（${journalRoleName(query.actual.role)}）`;
    const shot = role === 'Slayer' && claim.type === 'slayer' && claim.target === query.targetSeat;
    const alignment = (role === 'Moonchild' || role === 'Klutz') && query.reading === 'alignment';
    if (shot || alignment) {
      const positive = (identity: Identity) => shot ? identity.team === 'demon' : identity.alignment === 'good';
      const yes = preferred(query, positive);
      const no = preferred(query, identity => !positive(identity));
      if (yes && no) return {
        note: english ? shot ? `The Slayer’s shot hits if ${target} registers as the Demon.`
          : role === 'Klutz' ? `The Klutz’s team loses if ${target} registers as evil.`
          : `The Moonchild can only kill ${target} tonight if they register as good.`
          : shot ? `${target}视为恶魔时，猎手的射击会命中。`
          : role === 'Klutz' ? `${target}视为邪恶时，呆瓜所在的阵营会落败。`
          : `${target}视为善良时，才会成为月之子今晚的死亡目标。`,
        options: [
          { label: shot ? '射杀成功' : '视为善良', registration: registration(plan, [yes]) },
          { label: shot ? '射杀失败' : '视为邪恶', registration: registration(plan, [no]) },
        ],
      };
    }
  }
  const defaults = plan.queries.map(item => preferred(item, () => true)!);
  return { note, options: [{ label, registration: registration(plan, defaults) }] };
}

import { useCopy } from '../../../shared/i18n';
import { playerName } from '../text/playerName';
import { anonymousClaimText } from '@ticktale/characters/reference';
import { journalRoleId, journalRoleName } from '../journal/journalRendering';
import type { RoomSnapshot } from '../model';
import { ChoiceResultCard, InformationCard } from '../night/NightInformation';
import { PlayerToken } from '../selection/SelectionTokens';
import { SeatLabels } from '../seats/SeatLabels';
import { tableDeclaration, TableClaim } from '../table-extras/DayActions';
import { CLAIM_META, declarationRole, declaredFormula, performanceInvitation, type DeclarationClaim } from './declarations';

export function Invitation({ performance }: { performance: boolean }) {
  const parts = performance ? performanceInvitation.split('，') : ['请加入我的教派。'];
  return <p className="day-invitation">{parts.map((part, index) =>
    <span key={index}>{part}{index + 1 < parts.length && '，'}</span>)}</p>;
}

export function DeclarationSummary({ actor, claim, snapshot }: { actor: number; claim: DeclarationClaim; snapshot: RoomSnapshot }) {
  const { english, label } = useCopy();
  const role = declarationRole(claim);
  const name = playerName(actor, snapshot.seats.find(seat => seat.number === actor)?.name);
  const formula = declaredFormula(claim);
  const prompt = english
    ? formula ? `${name} claims ${label(formula.name)}:` : `${name}’s ${role ? label(CLAIM_META[role].title) : 'public'} claim:`
    : formula ? CLAIM_META[formula.source].review.replace('{role}', formula.name).replace('{actor}', () => name)
    : role === 'Damsel' ? CLAIM_META.Damsel.review.replace('{actor}', () => name)
    : role === 'Goblin' ? `${name}宣称自己是：`
    : `${name}的${role ? CLAIM_META[role].title : '公开'}声明：`;
  return <div className="public-declaration__summary">
    <p>{prompt}</p>
    <DeclarationContent claim={claim} seats={snapshot.seats} />
  </div>;
}

export function DeclarationContent({ claim, seats }: { claim: DeclarationClaim; seats: RoomSnapshot['seats'] }) {
  const { t } = useCopy();
  const table = tableDeclaration(claim);
  if (table && claim.type === 'custom') return <TableClaim kind={table} text={claim.text} seats={seats} />;
  const anonymous = claim.type === 'custom' && anonymousClaimText(claim,
    seat => playerName(seat, seats.find(item => item.number === seat)?.name), journalRoleName);
  if (anonymous) return <p className="public-declaration__text">{anonymous}</p>;
  const role = declarationRole(claim);
  const target = 'target' in claim ? claim.target
    : claim.type === 'roleGuess' && role === 'Damsel' ? claim.guesses[0]?.target
    : claim.type === 'custom' && (role === 'Klutz' || role === 'Psychopath' || role === 'Alchemist' || role === 'Magician') ? Number(claim.text) : undefined;
  if (typeof target === 'number' && Number.isSafeInteger(target) && target > 0) {
    return <ChoiceResultCard label="选择的玩家" playerIds={[String(target)]} roleIds={[]} seats={seats} />;
  }
  if (claim.type === 'roleGuess') return <>{claim.guesses.map((guess, index) =>
    <ChoiceResultCard key={index} label={`第 ${index + 1} 组猜测`} playerIds={[String(guess.target)]}
      roleIds={[journalRoleId(guess.role)]} seats={seats} />)}</>;
  if (claim.type === 'teamGuess') return <InformationCard label="指认的玩家">{claim.guesses.map(guess => {
    const seat = seats.find(item => item.number === guess.target);
    return <div className="information-card__item" role="listitem" key={String(guess.target)}>
      <PlayerToken seat={seat} showRevealedRole={false} />
      {seat && <SeatLabels seat={seat} roleLabel={guess.team === 'demon' ? t('恶魔') : t('爪牙')} />}
    </div>;
  })}</InformationCard>;
  if (role === 'Goblin') return <ChoiceResultCard label="宣称的角色" playerIds={[]} roleIds={['Goblin']} seats={seats} />;
  if (role === 'Yishi' && claim.type === 'custom' && claim.text) {
    return <ChoiceResultCard label="声明在场的角色" playerIds={[]} roleIds={[journalRoleId(claim.text)]} seats={seats} />;
  }
  if (role === 'Geling' || role === 'Cultleader') return <Invitation performance={role === 'Geling'} />;
  return <p className="public-declaration__text">{'text' in claim && claim.text}</p>;
}

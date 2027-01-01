import { useCopy, getCopy } from '../../../shared/i18n';
import { useEffect, useState, type ReactNode } from 'react';
import { Megaphone } from 'lucide-react';
import { publicRoleDescription } from '@ticktale/content/roles';
import type { GameDto } from '@ticktale/protocol';
import { useLive } from '../../single-player/live-storytelling/context';
import { Modal } from '../../../shared/ui/Modal';
import { SelectionJournalButton } from '../journal/SelectionJournal';
import { isMaskedAction, maskedActionTitle } from '../amnesiac/MaskedAction';
import { isStoryteller, remoteWriteBlocked, type DayClaimCommand, type NightAction, type RoomSnapshot } from '../model';
import type { PanelProps } from '../panels/types';
import { playerName } from '../text/playerName';
import { dayCommand } from './dayCommand';
import { unavailableReason } from './declarations';
import { dayBlocked, dayPanelBlocked, useLiveDay } from './LiveDayProvider';
import { knownSeatRole } from '../adapter/knownExtraAbilities';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { DayAbilityCard, dayRole, seatDayAbilityKinds, type DayAbilityKind } from './DayAbilityCard';
import { isPrivateVisit } from './PrivateVisit';
import { PublicClaimForm, scriptPublicClaimRoles } from './PublicClaimModal';
import { DeclarationReviewCard } from './DeclarationReviewCard';
import { DeclarationPublication } from './DeclarationFlowDialog';

function options(snapshot: RoomSnapshot, self: NonNullable<GameDto['self']>, voting: boolean) {
  const seat = snapshot.seats.find(item => item.number === self.seat);
  if (!seat?.playerId) return [];
  const inherited = self.role === 'hermit' ? (snapshot.script?.roles ?? []).filter(id =>
    id !== 'Hermit' && id !== 'Drunk' && roomRoleById(id)?.category === 'outsider') : [];
  const actor: RoomSnapshot = {
    ...snapshot, selfSeatId: seat.id, myAction: undefined, actionHistory: [], nightInformation: [],
    dayAbilities: self.dayAbilities, usedDeclarationsToday: self.usedDeclarationsToday,
    completedDeclarationIntents: self.completedDeclarationIntents,
    myRole: knownSeatRole(self, snapshot.journal, id => publicRoleDescription(id)?.id ?? id, inherited),
  };
  const kinds = seatDayAbilityKinds(actor);
  // Use the same known actions as the deck, including granted abilities and minion guesses.
  // A ballot has a single entry point for both owned actions and bluffs.
  const roles = scriptPublicClaimRoles(actor).filter(role => voting || !kinds.some(kind => dayRole(kind) === role));
  const claims = roles.some(role => !unavailableReason(actor, role, true));
  return [{ actor, seat, kinds, roles, claims }];
}

export function useLiveInitiatives(snapshot: RoomSnapshot) {
  const live = useLive();
  const game = live?.state.snapshot.game;
  const available = game && isStoryteller(snapshot) && !live.isShielded() && !dayPanelBlocked(game)
    && snapshot.phase === 'day' && snapshot.dayStage === game.dayStage
    && (!game.voting || game.voting.cursor < game.voting.order.length);
  return available ? live.state.liveDay?.flatMap(({ self }) => options(snapshot, self, !!game.voting)) ?? [] : [];
}

type SeatOptions = ReturnType<typeof options>[number];
export type LiveDayCard = { id: string; kind: 'initiative'; source: SeatOptions; ability: DayAbilityKind };

export function liveDayGroups(choices: SeatOptions[]) {
  return choices.flatMap(source => source.kinds.map(ability => {
    const roleId = dayRole(ability);
    const label = isMaskedAction(ability) ? maskedActionTitle : roomRoleById(roleId)?.name ?? roleId;
    const id = `live-day:${source.seat.number}:${ability}`;
    return {
      id, label, seatNumber: source.seat.number, roleId, isStatic: true,
      title: playerName(source.seat.number, source.seat.name) + ' · ' + label + (isPrivateVisit(ability) ? getCopy().t('私访') : ''),
      cards: [{ id, kind: 'initiative' as const, source, ability }],
    };
  }));
}

function useRecording(source?: SeatOptions) {
  const day = useLiveDay();
  const [error, setError] = useState('');
  useEffect(() => { setError(''); }, [source?.seat.id]);
  const send = (command: DayClaimCommand) => {
    if (!source || !day || day.busy || remoteWriteBlocked(source.actor)) return false;
    setError('');
    const backendRole = (id: string) => source.actor.roles.find(role =>
      role.icon === id || role.id === id || publicRoleDescription(role.id)?.id === id)?.id ?? id;
    day.submit(source.seat.number, dayCommand(command, backendRole, source.actor.seats))
      .catch(cause => setError(cause instanceof Error ? cause.message : '记录失败，请重试。'));
    // Keep the draft until the authoritative seat snapshot updates.
    return false;
  };
  return { send, recording: { busy: !day || day.busy, error, name: source ? playerName(source.seat.number, source.seat.name) : '' } };
}

export function LiveDayAbility({ item, begin }: { item: LiveDayCard; begin: PanelProps['begin'] }) {
  const { source, ability } = item;
  const props = useRecording(source);
  return <DayAbilityCard {...props} snapshot={source.actor} kind={ability} begin={begin} />;
}

export function LiveInitiative({ snapshot, begin, choices, inDeck }: Pick<PanelProps, 'snapshot' | 'begin'> & { choices: SeatOptions[]; inDeck?: boolean }) {
  const live = useLive();
  const day = useLiveDay();
  const game = live?.state.snapshot.game;
  const eligible = choices.filter(item => item.claims).map(item => item.seat.id);
  if (!game || !day || !eligible.length) return null;
  const label = game.voting ? '插入声明' : '假跳声明';
  const icon = <Megaphone size={18} aria-hidden="true" />;
  return <button type="button" className="live-tool live-declaration-trigger"
    disabled={day.busy || dayBlocked(game) || remoteWriteBlocked(snapshot)}
    onClick={event => begin({
      kind: 'players', title: game.voting ? '选择声明玩家' : '选择假跳玩家', showAvatars: true, finishOnPick: true, count: 1,
      eligible, trigger: event.currentTarget,
      complete: ([id]) => { if (id) day.setSpeaker(id); },
    })}>{inDeck ? <>
      <span className="action-deck__number" aria-hidden="true">代录</span>
      <span className="action-deck__role-icon">{icon}</span>
      <span className="action-deck__name action-deck__name--dawn">{label}</span>
    </> : <>{icon}{label}</>}</button>;
}

export function LiveDeclarationDialog({ snapshot, send, begin, now, processingAction, presentation, picker, onContinue }:
  Omit<PanelProps, 'room'> & {
    presentation?: RoomSnapshot['declarationPresentation']; processingAction?: NightAction; picker?: ReactNode; onContinue(): void;
  }) {
  const { t } = useCopy();
  const live = useLive()!;
  const { speaker, setSpeaker } = useLiveDay()!;
  const review = snapshot.pendingDeclarationReview;
  const settling = snapshot.declarationReviewDetails?.stage === 'settling';
  const seat = speaker && snapshot.seats.find(item => item.id === speaker);
  const self = seat && live.state.liveDay?.find(item => item.self.seat === seat.number)?.self;
  const voting = !!live.state.snapshot.game?.voting;
  const selected = self ? options(snapshot, self, voting)[0] : undefined;
  const close = () => setSpeaker();
  const draft = useRecording(selected);
  const editing = !presentation && !review && !settling;
  // Directly recorded bluffs keep the same speaker until their result is dismissed.
  useEffect(() => { if (speaker && (!selected || review || settling)) setSpeaker(); }, [speaker, selected, review, settling, setSpeaker]);
  if (!isStoryteller(snapshot) || (editing && !selected)) return null;
  const actor = presentation?.actor ?? review?.actor ?? snapshot.declarationReviewDetails?.actor ?? selected?.seat.number;
  const name = actor && playerName(actor, snapshot.seats.find(item => item.number === actor)?.name);
  const title = name ? `${name} · 公开声明` : t('公开声明');
  const bluff = !voting && !!speaker && !review && !settling;
  const steps = bluff ? ['代录', '结果'] : ['代录', '裁定', '结果'];
  const step = editing ? '代录' : presentation?.stage === 'revealed' ? '结果' : '裁定';
  return <Modal period="day" title={title} dismissible={editing && !draft.recording.busy} onClose={close}
    headingAction={editing && <SelectionJournalButton textOnly title={title} />}>
    <div className="live-declaration">
      <ol className="live-declaration__steps" aria-label="公开声明进度">
        {steps.map(label => <li key={label} aria-current={label === step ? 'step' : undefined}>{label}</li>)}
      </ol>
      {editing && selected ? <PublicClaimForm key={speaker} snapshot={selected.actor} roles={selected.roles} {...draft} onClose={close} />
        : presentation?.stage === 'revealing' ? <DeclarationPublication snapshot={snapshot} presentation={presentation} now={now} />
        : <div className="public-declaration">
          <DeclarationReviewCard snapshot={snapshot} review={review} processingAction={processingAction} send={send} begin={begin}
            now={now} liveDialog={{ presentation, onContinue: () => { close(); onContinue(); } }} />
          {picker && <div className="public-declaration__picker game-box--selecting">{picker}</div>}
          {snapshot.network.error && <p role="alert">{snapshot.network.error}</p>}
        </div>}
    </div>
  </Modal>;
}

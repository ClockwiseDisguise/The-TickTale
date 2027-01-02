import { actionText } from './actionText';
import { useCopy, getCopy } from '../../../shared/i18n';
import { useLive } from '../../single-player/live-storytelling/context';
import type { RoomTime } from '../roomTime';
import { useMemo, useState } from 'react';
import type { GameInformation } from '@ticktale/core';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { informationContent, journalRoleName, renderInformation } from '../journal/journalRendering';
import { RoundOptions } from '../night/RoundOptions';
import { TruthBadge } from '../selection/SelectionTokens';
import { ActionFrame, DeliveryLabel } from '../night/ActionFrame';
import { ChoiceResultCard, InformationContent } from '../night/NightInformation';
import { useActionSubmission } from '../night/useActionDraft';
import { playerName } from '../text/playerName';
import { GameText } from '../text/GameText';
import { roleById } from '../../../shared/roles/catalog';
import type { BeginSelection } from '../selection/types';
import { hasCompactPlanChoices, hasTokenPlanChoices, InformationPlanChoice } from './InformationPlanChoice';
import { informationOverrideNote, informationPlanEffects, teamName, truthfulPlanOption } from './informationEffects';

/** Ask what to send, without requiring the storyteller to select a true statement. */
function constrainedPrompt(message: GameInformation, role: string, name: (seat: number) => string): string {
  const copy = getCopy();
  if (copy.english) {
    const character = copy.label(role);
    switch (message.type) {
      case 'demonAmongTwo': return 'Is either ' + message.players.map(player => name(player.seat)).join(' or ') + ' the Demon?';
      case 'sameAlignment': return 'Do ' + message.players.map(player => name(player.seat)).join(' and ') + ' have the same alignment?';
      case 'twoPlayersOneRole': return 'Which two players and which character will you show the ' + character + '?';
      case 'playerRole': return 'Which character will you show the ' + character + ' for ' + name(message.player.seat) + '?';
      case 'executedRole': case 'noExecutionToday': return 'What will you tell the ' + character + ' about today’s execution?';
      case 'evilNeighborPairs': return 'How many pairs of evil neighbours will you show the Chef?';
      case 'evilNeighborCount': return 'How many living evil neighbours will you show the Empath?';
      case 'wokeCount': return 'How many of the two players woke due to their own ability?';
      case 'demonVoted': return 'Did a Demon vote today?';
      case 'minionNominated': return 'Did a Minion nominate today?';
      default: return 'What will you tell the ' + character + '?';
    }
  }
  switch (message.type) {
    case 'bingbiPlayer': case 'stewardPlayer': case 'bountyHunterPlayer': case 'balloonistPlayer':
    case 'choirboyDemon': case 'puzzlemasterDemon': return `请选择一名要告诉${role}的玩家。`;
    case 'noblePlayers': return `请选择要告诉${role}的三名玩家。`;
    case 'dianxiaoerGuests': case 'knightPlayers': case 'demonKillerAmongTwo': return `请选择要告诉${role}的两名玩家。`;
    case 'twoPlayersOneRole': return `要告诉${role}哪两名玩家和哪个角色？`;
    case 'noTownsfolk': case 'noMinions': case 'noOutsiders': return `这次要告诉${role}什么？`;
    case 'gudiaoRole': case 'tixingguanRole': case 'kingRole': case 'roleInPlay': return `请选择要告诉${role}的角色。`;
    case 'playerRole': return `关于${name(message.player.seat)}的身份，要告诉${role}哪个角色？`;
    case 'villageIdiotAlignment': return `关于${name(message.player.seat)}的阵营，要怎样回答${role}？`;
    case 'dreamerRoles': return `请为${name(message.player.seat)}选一善一恶两个角色，告诉${role}。`;
    case 'executedRole': case 'noExecutionToday': return `关于今天的处决，要告诉${role}什么？`;
    case 'demonAmongTwo': case 'sameAlignment': {
      const subject = message.players.map(player => name(player.seat)).join('和');
      return message.type === 'demonAmongTwo' ? `${subject}中是否有恶魔？`
        : `关于${subject}的阵营是否相同，要怎样回答${role}？`;
    }
    case 'qintianjianDirection': case 'shugenjaDirection': return `要告诉${role}哪个方向？`;
    case 'yishiAnswer': return '驿使公开声明时，该角色在场吗？';
    case 'demonVoted': return `关于今天有无恶魔投票，要怎样回答${role}？`;
    case 'minionNominated': return `关于今天有无爪牙提名，要怎样回答${role}？`;
    case 'zhifuDeath': return `今天白天及今晚有无外来者、爪牙或恶魔死亡，要怎样回答${role}？`;
    case 'yinlurenHit': return '今晚有邪恶玩家的能力选择或影响了其中一人吗？';
    case 'evilNeighborPairs': return `要告诉${role}有几对相邻的邪恶玩家？`;
    case 'evilNeighborCount': return `要告诉${role}存活邻座中有几名邪恶玩家？`;
    case 'demonMinionDistance': return `要告诉${role}恶魔与最近爪牙的距离是多少？`;
    case 'deadEvilCount': return `要告诉${role}死亡玩家中有几名邪恶玩家？`;
    case 'wokeCount': return '关于所选两人中因自身能力醒来的人数，要告诉侍女几人？';
    case 'jugglerCount': return `要告诉${role}昨天猜对了几次？`;
    default: return `这次要告诉${role}什么？`;
  }
}

/** Each message and registration variant is selected from the same server-owned plan. */
export function InformationPlanAction({ action, snapshot, send, now, begin }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand; now: RoomTime; begin: BeginSelection }) {
  const { t, english, label: localize } = useCopy();
  const live = useLive();
  const form = action.decision?.informationPlan;
  const filter = action.decision?.informationPlanFilter;
  const reference = action.decision?.reference ?? action.cardReference;
  const truth = useMemo(() => form && snapshot.viewer === 'storyteller' ? truthfulPlanOption(form.plan.options, reference) : undefined,
    [form, reference, snapshot.viewer]);
  // Older open plans may still contain an arbitrary default; keep their allowed options and IDs.
  const [optionId, setOption] = useState(form?.plan.options.length === 1 ? form.plan.defaultOptionId ?? '' : '');
  const [candidateIndex, setCandidate] = useState<number>();
  const [search, setSearch] = useState('');
  const [requestedPage, setPage] = useState(0);
  const labels = useMemo(() => form?.plan.options.map(option => ({option,label:renderInformation(option.message, number => playerName(number,snapshot.seats.find(seat => seat.number === number)?.name))})) ?? [], [form?.plan.options, snapshot.seats, t]);
  const paginate = labels.length > 20;
  const query = search.trim().toLocaleLowerCase();
  const filtered = paginate && query ? labels.filter(value => value.label.toLocaleLowerCase().includes(query)) : labels;
  const pageCount = Math.max(1,Math.ceil(filtered.length / 20));
  const page = Math.min(requestedPage,pageCount - 1);
  const visible = paginate ? filtered.slice(page * 20,(page + 1) * 20) : filtered;
  const submission = useActionSubmission(action, snapshot);
  if (snapshot.viewer !== 'storyteller') return null;
  const name = (number: number) => playerName(number, snapshot.seats.find(seat => seat.number === number)?.name);
  const roleName = (id: string) => snapshot.roles.find(role => role.id === id)?.name ?? roleById(id)?.name ?? journalRoleName(id);
  if (filter) return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted}
    description={english ? `Which ${filter.reading === 'alignment' ? 'alignment' : 'character'} does ${name(filter.targetSeat)} register as?` : `这次把${name(filter.targetSeat)}视为什么${filter.reading === 'alignment' ? t('阵营') : '身份'}？`}
    footer={<button className="button button--primary" disabled={submission.blocked || candidateIndex === undefined} onClick={() => candidateIndex !== undefined && submission.submit(() => send({ type: 'answer', actionId: action.id, answer: { planId: filter.planId, revision: filter.revision, queryId: filter.queryId, candidateIndex } }))}>{t('确认行动')}</button>}>
    {filter.reading === 'alignment' ? <RoundOptions label={t('本次判断')} disabled={submission.blocked}
      options={filter.candidates.map((candidate,index) => ({ id: String(index), alignment: candidate.alignment, label: candidate.alignment === 'good' ? t('善良') : t('邪恶') }))}
      selected={candidateIndex === undefined ? undefined : String(candidateIndex)} onChange={id => setCandidate(Number(id))} />
      : <fieldset className="action-radio-list"><legend>{t('本次判断')}</legend>{filter.candidates.map((candidate, index) => <label key={index}><input type="radio" name={`${action.id}:filter`} checked={candidateIndex === index} disabled={submission.blocked} onChange={() => setCandidate(index)} /><span>{filter.reading === 'team' ? teamName[candidate.team] : `${roleName(candidate.role)} · ${teamName[candidate.team]}`}</span></label>)}</fieldset>}
  </ActionFrame>;
  if (!form) return null;
  const option = form.plan.options.find(option => option.id === optionId);
  const variants = option?.registrationVariantIds ?? [];
  const chosenVariant = option && variants.includes(form.plan.defaultVariantByOption[option.id] ?? '') ? form.plan.defaultVariantByOption[option.id] : variants[0];
  const valid = !!option && (!variants.length || !!chosenVariant);
  const tokenChoice = hasTokenPlanChoices(form.plan.options);
  const receipt = option && informationContent(option.message, { id: action.id, channel: 'ability', messageType: option.message.type, sourceRoleId: action.roleId, round: snapshot.round, playerIds: [], text: renderInformation(option.message, name) });
  // A selected scalar is already its own preview. Keep the targets for paired answers.
  const showPreview = !tokenChoice || (hasCompactPlanChoices(form.plan.options) && !!receipt?.playerIds.length);
  const previewOnly = form.plan.options.length === 1 && !!option && showPreview;
  const role = roleName(action.roleId);
  const planEffects = informationPlanEffects(form, reference, option, chosenVariant, role, roleName, name);
  const example = form.plan.options[0]?.message;
  const constrained = !!informationOverrideNote(reference) || reference && typeof reference === 'object' && 'reason' in reference && (reference.reason === 'vortox' || reference.reason === 'malady');
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted} className="information-plan-action"
    description={example?.type === 'demonAmongTwo' ? (live ? t('其中有恶魔吗？') : constrainedPrompt(example, role, name)) : example?.type === 'wokeCount' && !constrained ? t('请确认要告诉侍女的夜醒人数。')
      : constrained && example ? constrainedPrompt(example, role, name) : undefined}
    specialEffects={planEffects.length > 0 ? <ul className="action-shell__effect-list">{planEffects.map((text, index) => <li key={index}><GameText text={actionText(text, snapshot.seats)} seats={snapshot.seats} /></li>)}</ul> : undefined}
    footer={<button className="button button--primary" disabled={submission.blocked || !valid} data-selection-submit onClick={() => option && submission.submit(() => send({ type: 'answer', actionId: action.id, answer: { planId: form.plan.id, revision: form.plan.revision, optionId: option.id, ...(chosenVariant ? { registrationVariantId: chosenVariant } : {}) } }))}><DeliveryLabel /></button>}>
    <div className="action-plan-choice">
    {previewOnly ? null : tokenChoice ? <InformationPlanChoice options={form.plan.options} truth={truth} selected={option} snapshot={snapshot} begin={begin} decisionId={action.id} disabled={submission.blocked} onChange={id => setOption(id)} /> : <>
    {paginate && <label className="field"><span>{t('搜索告知信息')}</span><input type="search" value={search} disabled={submission.blocked} placeholder={t('按玩家、角色或信息内容搜索')} onChange={event => {setSearch(event.target.value);setPage(0);}} /></label>}
    <fieldset className="action-radio-list"><legend>{t('实际告知')}</legend>{visible.map(({option:value,label}) => <label key={value.id}>
      <input type="radio" name={`${action.id}:message`} disabled={submission.blocked} checked={option?.id === value.id}
        aria-description={value === truth ? t('真实结果') : undefined} onChange={() => setOption(value.id)} />
      <span>{label}</span>{value === truth && <TruthBadge />}
    </label>)}</fieldset>
    {paginate && <nav className="information-plan__pagination" aria-label={t('信息候选分页')}><p role="status">{filtered.length ? english ? (page * 20 + 1) + '–' + Math.min((page + 1) * 20, filtered.length) + ' of ' + filtered.length : localize(`第 ${page * 20 + 1}–${Math.min((page + 1) * 20,filtered.length)} 项，共 ${filtered.length} 项`) : localize('没有匹配的信息，可修改关键词。')}{query && filtered.length > 0 && (english ? ' (' + labels.length + ' total)' : localize(`（全部 ${labels.length} 项）`))}</p><div className="button-row"><button className="button button--secondary" disabled={submission.blocked || page === 0} onClick={() => setPage(page - 1)}>{t('上一页')}</button><button className="button button--secondary" disabled={submission.blocked || page + 1 >= pageCount} onClick={() => setPage(page + 1)}>{t('下一页')}</button></div></nav>}
    {option && paginate && <p>{t('已选信息：')}{labels.find(value => value.option.id === option.id)?.label}</p>}
    </>}
    {((showPreview && receipt) || example?.type === 'demonAmongTwo') && <>{!previewOnly && <div className="information-plan__divider" />}
      {receipt ? <InformationContent info={receipt} seats={snapshot.seats} showDescription={!!receipt.empty} />
        : example?.type === 'demonAmongTwo' && <ChoiceResultCard label={t('告知预览')} seats={snapshot.seats}
          playerIds={example.players.map(player => snapshot.seats.find(seat => seat.number === player.seat)?.id ?? String(player.seat))}
          roleIds={[]} messageType={example.type} awaitingValue />}
    </>}
    </div>
  </ActionFrame>;
}

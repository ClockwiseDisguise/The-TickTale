import { useMemo, useState } from 'react';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { informationContent, renderInformation } from '../journal/journalRendering';
import { ActionFrame } from '../night/ActionFrame';
import { InformationContent } from '../night/NightInformation';
import { useActionSubmission } from '../night/useActionDraft';
import { playerName } from '../text/playerName';
import { GameText } from '../text/GameText';
import { roleById } from '../../../shared/roles/catalog';
import type { BeginSelection } from '../selection/types';
import { hasCompactPlanChoices, hasTokenPlanChoices, InformationPlanChoice } from './InformationPlanChoice';
import { presentationForRole } from './rolePresentation';

/** Each message and registration variant is selected from the same server-owned plan. */
export function InformationPlanAction({ action, snapshot, send, now, begin }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand; now: number; begin: BeginSelection }) {
  const form = action.decision?.informationPlan;
  const filter = action.decision?.informationPlanFilter;
  // Older open plans may still contain an arbitrary default; keep their allowed options and IDs.
  const [optionId, setOption] = useState(presentationForRole(action.roleId)?.informationDefault === 'unique' && (form?.plan.options.length ?? 0) > 1 ? '' : form?.plan.defaultOptionId ?? '');
  const [candidateIndex, setCandidate] = useState<number>();
  const [search, setSearch] = useState('');
  const [requestedPage, setPage] = useState(0);
  const labels = useMemo(() => form?.plan.options.map(option => ({option,label:renderInformation(option.message, number => playerName(number,snapshot.seats.find(seat => seat.number === number)?.name))})) ?? [], [form?.plan.options,snapshot.seats]);
  const paginate = labels.length > 20;
  const query = search.trim().toLocaleLowerCase();
  const filtered = paginate && query ? labels.filter(value => value.label.toLocaleLowerCase().includes(query)) : labels;
  const pageCount = Math.max(1,Math.ceil(filtered.length / 20));
  const page = Math.min(requestedPage,pageCount - 1);
  const visible = paginate ? filtered.slice(page * 20,(page + 1) * 20) : filtered;
  const submission = useActionSubmission(action, snapshot);
  if (filter) return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted}
    footer={<button className="button button--primary" disabled={submission.blocked || candidateIndex === undefined} onClick={() => candidateIndex !== undefined && submission.submit(() => send({ type: 'answer', actionId: action.id, answer: { planId: filter.planId, revision: filter.revision, queryId: filter.queryId, candidateIndex } }))}>确认行动</button>}>
    <p>确认本次登记后，继续选择要告知的信息。</p>
    <fieldset className="action-radio-list"><legend>本次登记范围</legend>{filter.candidates.map((candidate, index) => <label key={index}><input type="radio" name={`${action.id}:filter`} checked={candidateIndex === index} disabled={submission.blocked} onChange={() => setCandidate(index)} /><span>{snapshot.roles.find(role => role.id === candidate.role)?.name ?? candidate.role} · {candidate.alignment === 'good' ? '善良' : '邪恶'}</span></label>)}</fieldset>
  </ActionFrame>;
  if (!form) return null;
  const option = form.plan.options.find(option => option.id === optionId);
  const variants = option?.registrationVariantIds ?? [];
  const chosenVariant = option && variants.includes(form.plan.defaultVariantByOption[option.id] ?? '') ? form.plan.defaultVariantByOption[option.id] : variants[0];
  const valid = !!option && (!variants.length || !!chosenVariant);
  const tokenChoice = hasTokenPlanChoices(form.plan.options);
  const slotChoice = tokenChoice && !hasCompactPlanChoices(form.plan.options);
  const name = (number: number) => playerName(number, snapshot.seats.find(seat => seat.number === number)?.name);
  const roleName = (id: string) => snapshot.roles.find(role => role.id === id)?.name ?? roleById(id)?.name ?? id;
  const refObj = (action.decision?.reference && typeof action.decision.reference === 'object' && !Array.isArray(action.decision.reference)
    ? action.decision.reference : action.cardReference && typeof action.cardReference === 'object' && !Array.isArray(action.cardReference) ? action.cardReference : {}) as Record<string, unknown>;
  const existingEffects = new Set(action.effects ?? []);
  const redHerringHint = typeof refObj.redHerringSeat === 'number'
    ? refObj.redHerringSelected ? `${name(refObj.redHerringSeat)}是占卜师的干扰项，本次会被视为恶魔` : `占卜师的干扰项是${name(refObj.redHerringSeat)}`
    : undefined;
  const interferenceHints = Array.isArray(refObj.interferenceSources)
    ? refObj.interferenceSources.flatMap(source => {
      const item = source && typeof source === 'object' && !Array.isArray(source) ? source as Record<string, unknown> : {};
      return typeof item.seat === 'number' && typeof item.roleId === 'string'
        ? [`${name(item.seat)}（${roleName(item.roleId)}）可能干扰本次结果`] : [];
    })
    : [];
  const receipt = option && informationContent(option.message, { id: action.id, channel: 'ability', messageType: option.message.type, sourceRoleId: action.roleId, round: snapshot.round, playerIds: [], text: renderInformation(option.message, name) });
  const planEffects = [...interferenceHints, redHerringHint].filter((item): item is string => !!item && !existingEffects.has(item));
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted} className="information-plan-action"
    specialEffects={planEffects.length > 0 ? <ul className="action-shell__effect-list">{planEffects.map((text, index) => <li key={index}><GameText text={text} seats={snapshot.seats} /></li>)}</ul> : undefined}
    footer={<button className="button button--primary" disabled={submission.blocked || !valid} data-selection-submit onClick={() => option && submission.submit(() => send({ type: 'answer', actionId: action.id, answer: { planId: form.plan.id, revision: form.plan.revision, optionId: option.id, ...(chosenVariant ? { registrationVariantId: chosenVariant } : {}) } }))}>确认发送</button>}>
    <div className="action-plan-choice">
    {tokenChoice ? <InformationPlanChoice options={form.plan.options} selected={option} snapshot={snapshot} begin={begin} decisionId={action.id} disabled={submission.blocked} onChange={id => setOption(id)} /> : <>
    {paginate && <label className="field"><span>搜索告知信息</span><input type="search" value={search} disabled={submission.blocked} placeholder="按玩家、角色或信息内容搜索" onChange={event => {setSearch(event.target.value);setPage(0);}} /></label>}
    <fieldset className="action-radio-list"><legend>实际告知</legend>{visible.map(({option:value,label}) => <label key={value.id}><input type="radio" name={`${action.id}:message`} disabled={submission.blocked} checked={option?.id === value.id} onChange={() => setOption(value.id)} /><span>{label}</span></label>)}</fieldset>
    {paginate && <nav className="information-plan__pagination" aria-label="信息候选分页"><p role="status">{filtered.length ? `第 ${page * 20 + 1}–${Math.min((page + 1) * 20,filtered.length)} 项，共 ${filtered.length} 项` : '没有匹配的信息，可修改关键词。'}{query && filtered.length > 0 && `（全部 ${labels.length} 项）`}</p><div className="button-row"><button className="button button--secondary" disabled={submission.blocked || page === 0} onClick={() => setPage(page - 1)}>上一页</button><button className="button button--secondary" disabled={submission.blocked || page + 1 >= pageCount} onClick={() => setPage(page + 1)}>下一页</button></div></nav>}
    {option && paginate && <p>已选信息：{labels.find(value => value.option.id === option.id)?.label}</p>}
    </>}
    {!slotChoice && <><div className="information-plan__divider" />
    {receipt ? <InformationContent info={receipt} seats={snapshot.seats} showDescription={!!receipt.empty} /> : <p className="muted">选择后预览本次告知的信息。</p>}</>}
    </div>
  </ActionFrame>;
}

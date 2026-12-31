import { tableRulingCard } from './table/card.js';
import { choicePresentationFor, gameInformationSchema } from '@ticktale/core';
import type { ActionCard, ActionPresentationRef, ChoicePresentation, CardContent, CardFamily, CardStage, JournalEntry,
  PendingDecision, PhaseCompletion, PhaseKey, StorytellerCardDetails } from '@ticktale/core';

type Clock = { phase: 'night' | 'day'; day: number };
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Card = Mutable<ActionCard>;
type Source = ChoicePresentation & { actorSeat?: number; roleId?: string; presentation?: ActionPresentationRef;
  type?: string; systemId?: string; textInput?: unknown;
  prompt?: string; grantedByOther?: true; reference?: StorytellerCardDetails['reference'];
  fixedRoles?: readonly string[]; candidates?: readonly { seat: number }[];
  form?: { type?: string;
    plan?: { id: string; revision: number; options: readonly { id: string; message: unknown }[] } } };
const phaseOf = ({ phase, day }: Clock): PhaseKey => phase === 'night' ? `N${day + 1}` : `D${day}`;
const keyOf = (ref: ActionPresentationRef) => `${ref.actionId}:step:${ref.stepIndex}`;
const terminal = new Set<CardStage>(['settled', 'completed', 'delivered', 'skipped', 'failed']);

/** An observational projection. Only delivered seat events enter the player branch. */
export function createActionCardState(perceived: (seat: number) => string | undefined,
  actual: (seat: number) => string | undefined = perceived, inDeclarationDialog: () => boolean = () => false) {
  const truth = new Map<string, Card>();
  const dialogCards = new WeakSet<Card>();
  // A presentation group identifies a timeline slot. Secrecy is scoped to
  // the decision window, which can be one of several within that slot.
  const sealedWindow = new Map<string, string>();
  const seats = new Map<number, Map<string, Card>>();
  const decisions = new Map<string, { truth: Card; own?: Card }>();
  const actions = new Map<string, { role?: string; actor?: number; ownerRoleId?: string; ownerKnownRoleId?: string; system?: true; privateAbility?: true; ref: ActionPresentationRef }>();
  const seen = new Set<string>();
  const delivered = new Set<string>();
  // The same receipt has a seat-local ID during play and a canonical ID after reveal.
  // Keep the latter off the serialized player card until the journal changes scope.
  const revealedEventIds = new WeakMap<Card, string>();
  const completions = new Map<PhaseKey, PhaseCompletion>();
  const ownActions = new Map<number, Map<string, string>>();

  function playerCards(seat: number) {
    let records = seats.get(seat);
    if (!records) { records = new Map(); seats.set(seat, records); }
    return records;
  }
  function refFor(entry: JournalEntry): ActionPresentationRef {
    return entry.presentation ?? actions.get(entry.actionId ?? '')?.ref ?? {
      actionId: entry.actionId ?? entry.id, groupId: entry.actionId ?? entry.id, stepIndex: entry.seq,
    };
  }
  function build(key: string, ref: ActionPresentationRef, clock: Clock, content: CardContent,
    source: Source, seat?: number): Card {
    const action = actions.get(ref.actionId);
    const actor = source.actorSeat;
    const ownerRoleId = seat === undefined
      ? (action?.actor === actor ? action?.ownerRoleId : undefined) ?? (actor === undefined ? undefined : actual(actor))
      : (action?.actor === seat ? action.ownerKnownRoleId : undefined) ?? perceived(seat);
    if (seat === undefined) {
      const card: Card = { ...ref, ...choicePresentationFor(source), ...(source.grantedByOther ? { grantedByOther: true } : {}), cardId: key, phaseKey: phaseOf(clock), family: 'result', stage: 'settled',
        ...(source.actorSeat === undefined ? {} : { actorSeat: source.actorSeat }),
        ...(source.roleId ? { displayRoleId: source.roleId } : {}),
        ...(ownerRoleId ? { ownerRoleId } : {}),
        revision: 0, canSubmit: false, content, viewer: 'storyteller', storytellerDetails: {
          ...(source.actorSeat === undefined ? {} : { sourceSeat: source.actorSeat }),
          ...(source.roleId ? { sourceRoleId: source.roleId } : {}),
          ...(source.reference === undefined ? {} : { reference: structuredClone(source.reference) }),
        } };
      truth.set(key, card);
      if (inDeclarationDialog()) dialogCards.add(card);
      return card;
    }
    const records = playerCards(seat);
    let ids = ownActions.get(seat);
    if (!ids) { ids = new Map(); ownActions.set(seat, ids); }
    if (!ids.has(ref.actionId)) ids.set(ref.actionId, `own-action:${ids.size + 1}`);
    const card: Card = { cardId: `own-card:${records.size + 1}`, actionId: ids.get(ref.actionId)!, ...choicePresentationFor(source),
      ...(source.grantedByOther ? { grantedByOther: true } : {}),
      groupId: phaseOf(clock), stepIndex: records.size, phaseKey: phaseOf(clock), actorSeat: seat,
      ...(source.roleId ? { displayRoleId: source.roleId } : {}),
      ...(ownerRoleId ? { ownerRoleId } : {}),
      family: 'result', stage: 'accepted', revision: 0, canSubmit: false, content, viewer: 'player' };
    records.set(key, card);
    return card;
  }
  function update(card: Card, content: CardContent, stage: CardStage) {
    card.content = structuredClone(content); card.stage = stage; card.revision++;
    if (terminal.has(stage) || stage === 'accepted') { card.canSubmit = false; delete card.decisionId; }
  }
  const dealingChoices = new Set<string>();
  function opened(decision: PendingDecision, clock: Clock & { preparation?: boolean; dealing?: boolean }) {
    if (decision.kind === 'vote' || decisions.has(decision.id)) return;
    const source = decision.question as Source;
    const ref = source.presentation ?? { actionId: `decision:${decision.id}`, groupId: `decision:${decision.id}`, stepIndex: 0 };
    const key = keyOf(ref);
    const selection: CardContent = { type: 'selection', seats: [], roles: [], ...(source.prompt ? { prompt: source.prompt } : {}) };
    // The player owns the command. Only the host gets the parent ability's identity.
    const parentRole = actions.get(ref.actionId)?.role;
    const hostRole = source.systemId ? undefined
      : (source.grantedByOther || actions.get(ref.actionId)?.privateAbility) && parentRole ? parentRole : source.roleId ?? parentRole;
    const host = truth.get(key) ?? build(key, ref, clock, selection, { ...source, roleId: hostRole });
    if (clock.dealing) dealingChoices.add(host.cardId);
    if (decision.group?.visibility === 'sealed' && decision.ownerSeat !== 0) sealedWindow.set(host.cardId, decision.group.id);
    Object.assign(host, choicePresentationFor(source));
    if (source.grantedByOther) host.grantedByOther = true;
    const form = source.form?.type ?? (decision.kind === 'storyteller' && source.type === 'freeform' && source.textInput ? 'textInput' : undefined);
    if (host.viewer === 'storyteller') host.storytellerDetails = { ...host.storytellerDetails,
      ...(clock.preparation ? { preparation: true } : {}),
      ...(decision.group?.mode === 'parallel' ? { parallelChoiceId: decision.group.id } : {}),
      ...(['choose', 'storyteller'].includes(decision.kind) ? { questionKind: decision.kind as 'choose' | 'storyteller' } : {}), questionType: form === 'playerRole' ? 'choosePlayer' : form ?? source.type };
    const family: CardFamily = form === 'grimoire' || form === 'savantInformation' || form === 'fishermanAdvice' || form === 'textInput' ? 'editor'
      : form === 'confirmation' || form === 'informationPlanFilter' ? 'review'
      : form?.includes('Information') || form === 'information' || form === 'informationPlan' ? 'value' : 'target';
    host.family = family; host.stage = decision.kind === 'choose' ? 'waitingPlayer' : 'editing';
    host.canSubmit = decision.kind === 'storyteller';
    if (host.canSubmit) host.decisionId = decision.id;
    let own: Card | undefined;
    if (decision.kind === 'choose' && decision.ownerSeat !== undefined && decision.ownerSeat !== 0) {
      const seat = decision.ownerSeat;
      own = playerCards(seat).get(key) ?? build(key, ref, clock, selection,
        { roleId: source.grantedByOther ? perceived(seat) : source.roleId ?? perceived(seat), ...choicePresentationFor(source), ...(source.grantedByOther ? { grantedByOther: true } : {}) }, seat);
      Object.assign(own, choicePresentationFor(source));
      if (source.grantedByOther) own.grantedByOther = true;
      own.family = family; own.stage = 'editing'; own.decisionId = decision.id; own.canSubmit = true;
    }
    decisions.set(decision.id, { truth: host, ...(own ? { own } : {}) });
  }
  function answered(decision: PendingDecision, answer: unknown) {
    const cards = decisions.get(decision.id);
    if (!cards) return;
    const question = decision.question as Source;
    let content = cards.truth.content;
    if ((question.type === 'choosePlayer' || question.form?.type === 'playerRole') && answer && typeof answer === 'object' && 'seats' in answer && Array.isArray(answer.seats)) {
      const roles = 'roles' in answer && Array.isArray(answer.roles) ? answer.roles
        : 'role' in answer && typeof answer.role === 'string' ? [answer.role] : [];
      content = { type: 'selection', seats: [...answer.seats], roles: [...roles] };
    }
    if (question.type === 'choosePlayer' && Array.isArray(answer)) {
      const seats = answer.map(value => typeof value === 'number' ? value : (value as { seat: number }).seat);
      if (question.fixedRoles && seats.length + 1 === question.fixedRoles.length) {
        const last = question.candidates?.find(player => !seats.includes(player.seat));
        if (last) seats.push(last.seat);
      }
      content = { type: 'selection', seats, roles: [...question.fixedRoles ?? []],
        ...(question.prompt && !question.fixedRoles ? { prompt: question.prompt } : {}) };
    }
    if (question.type === 'chooseRole') content = { type: 'selection', seats: [], roles: typeof answer === 'string' ? [answer] : Array.isArray(answer) ? [...answer] : [],
      ...(question.prompt ? { prompt: question.prompt } : {}) };
    if (question.type === 'chooseAlignment' && (answer === 'good' || answer === 'evil'))
      content = { type: 'information', message: { type: 'alignment', alignment: answer } };
    if (question.type === 'chooseOption') {
      const option = (question as Source & { options?: readonly { id: string; label: string }[] }).options?.find(option => option.id === answer);
      content = { type: 'statement', text: option?.label ?? String(answer) };
    }
    if (decision.group && question.type === 'choosePlayer') {
      const value = Array.isArray(answer) ? answer[0] : answer;
      content = { type: 'selection', seats: typeof value === 'number' ? [value] : [], roles: [], ...(question.prompt ? { prompt: question.prompt } : {}) };
    }
    if (decision.kind === 'storyteller') {
      const raw = answer !== null && typeof answer === 'object' && !Array.isArray(answer) ? answer as Record<string, unknown> : undefined;
      const reference = question.reference && typeof question.reference === 'object' && !Array.isArray(question.reference)
        ? question.reference as Record<string, unknown> : {};
      if (reference.action === 'reviewChoice' && raw?.confirmed === false) {
        const choice = reference.choice as { actionId?: unknown; stepIndex?: unknown } | undefined;
        if (typeof choice?.actionId === 'string' && typeof choice.stepIndex === 'number') {
          const key = keyOf({ actionId: choice.actionId, groupId: choice.actionId, stepIndex: choice.stepIndex });
          const original = truth.get(key);
          if (original) {
            update(original, original.content, 'skipped');
            for (const records of seats.values()) {
              const own = records.get(key);
              if (own) update(own, original.content, 'skipped');
            }
          }
        }
      }
      content = tableRulingCard(decision, cards.truth.displayRoleId, answer) ?? content;
      const form = question.form;
      if (form?.type === 'abilitySet' && Array.isArray(answer) && answer.every(id => typeof id === 'string'))
        content = { type: 'selection', seats: [], roles: [...answer] };
      let actual: unknown = raw && 'message' in raw ? raw.message : answer;
      if (form?.type === 'informationPlan' && form.plan && raw?.planId === form.plan.id && raw.revision === form.plan.revision)
        actual = form.plan.options.find(option => option.id === raw.optionId)?.message;
      if (form?.type === 'savantInformation' && raw?.type === 'savantStatements') actual = { type: 'savantStatements', statements: raw.statements };
      if (form?.type === 'fishermanAdvice' && raw?.type === 'fishermanAdvice') actual = { type: 'fishermanAdvice', advice: raw.advice };
      const message = gameInformationSchema.safeParse(actual);
      if (message.success) content = { type: 'information', message: message.data };
      if (question.form?.type === 'grimoire') content = { type: 'grimoireReceipt', completed: false };
    }
    update(cards.truth, content, 'accepted');
    // Player acceptance is driven by the actual choice receipt, never the HTTP response.
    if (cards.own) { cards.own.canSubmit = false; delete cards.own.decisionId; }
    if (decision.group && cards.own) update(cards.own, content, 'accepted');
  }
  function groupSettled(decision: PendingDecision) {
    if (decision.draft !== undefined) { answered(decision, decision.draft); return; }
    const cards = decisions.get(decision.id); if (!cards) return;
    const content: CardContent = { type: 'status', key: 'history.skipped' };
    update(cards.truth, content, 'skipped'); if (cards.own) update(cards.own, content, 'skipped');
  }
  function observe(entry: JournalEntry) {
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    const event = entry.event;
    const ref = refFor(entry);
    const key = keyOf(ref);
    const clock = { phase: entry.phase, day: entry.day };
    if (event.type === 'action.started' && entry.actionId) {
      actions.set(entry.actionId, { role: event.system ? undefined : event.role, system:event.system, actor: entry.actorSeat, privateAbility: entry.privateAbility,
        ...(entry.actorSeat === undefined ? {} : { ownerRoleId: event.sourceRole ?? actual(entry.actorSeat), ownerKnownRoleId: perceived(entry.actorSeat) }), ref });
      return;
    }
    const action = actions.get(entry.actionId ?? '');
    const eventActor = 'sourceSeat' in event && typeof event.sourceSeat === 'number' ? event.sourceSeat
      : 'ownerSeat' in event && typeof event.ownerSeat === 'number' ? event.ownerSeat : undefined;
    const eventRole = 'role' in event && typeof event.role === 'string' ? event.role
      : event.type === 'information.received' ? event.displayRole : undefined;
    const source: Source = { actorSeat: entry.actorSeat ?? action?.actor ?? eventActor, roleId: action?.system ? undefined : action?.role ?? eventRole };
    if (event.type === 'choice.made' || event.type === 'choice.passed') {
      const content: CardContent = { type: 'selection', seats: event.type === 'choice.made' && 'seats' in event.selection ? [...event.selection.seats] : [],
        roles: event.type === 'choice.made' && 'role' in event.selection ? [event.selection.role, ...event.selection.additionalRoles ?? []] : [] };
      const card = truth.get(key) ?? build(key, ref, clock, content, { ...source, ...choicePresentationFor(event),
        actorSeat: event.chooserSeat, ...(event.grantedByOther ? { grantedByOther: true } : {}) });
      Object.assign(card, choicePresentationFor(event));
      if (event.grantedByOther) card.grantedByOther = true;
      update(card, content, 'accepted');
    } else if (event.type === 'information.received') {
      const content: CardContent = { type: 'information', message: structuredClone(event.actualMessage) };
      // Separate messages, including identical messages, remain separate steps.
      const messageKey = `information:${entry.id}`;
      // A status notification names the affected ability. Its action reference
      // still links the notification to the choice that caused the change.
      const sender = event.actualMessage.type === 'abilityState' && event.displayRole
        ? { ...source, roleId: event.displayRole } : source;
      const card = build(messageKey, ref, clock, content, sender);
      if (card.viewer === 'storyteller') card.storytellerDetails = { ...card.storytellerDetails, recipientSeat: event.recipientSeat,
        ...(event.channel === 'setup' && event.actualMessage.type === 'identity' && entry.day === 0 && !entry.actionId ? { questionType: 'initialIdentity' } : {}) };
      card.eventId = entry.id;
      update(card, content, 'delivered');
    } else if (event.type === 'death.resolved') {
      const content: CardContent = { type: 'status', key: event.outcome === 'prevented' ? 'history.protected'
        : event.outcome === 'noChange' ? 'history.noChange' : 'history.settled', targets: [event.seat] };
      const protection = event.outcome === 'prevented' && event.preventedBy?.length === 1 ? event.preventedBy[0] : undefined;
      const headerSource = event.outcome === 'prevented'
        ? protection ? { ...(protection.seat === null ? {} : { actorSeat: protection.seat }), roleId: protection.role } : {} : source;
      const card = build(`death:${entry.id}`, ref, clock, content, headerSource);
      card.eventId = entry.id;
      if (card.viewer === 'storyteller') card.storytellerDetails = { ...card.storytellerDetails,
        actualResult: structuredClone(event), specialHints: (event.preventedBy ?? []).map(protection =>
          `${protection.seat === null ? '说书人' : protection.seat + '号'}的${protection.role}能力阻止了${event.seat}号本次死亡。`) };
    } else if (event.type === 'ruling.made') {
      const card = truth.get(key) ?? build(key, ref, clock, { type: 'status', key: 'history.settled' }, { ...source, roleId: event.role });
      const raw = event.answer;
      const message = gameInformationSchema.safeParse(raw !== null && typeof raw === 'object' && 'message' in raw ? raw.message : raw);
      update(card, message.success ? { type: 'information', message: message.data } : card.content, 'settled');
      card.eventId = entry.id;
      if (card.viewer === 'storyteller') card.storytellerDetails = { ...card.storytellerDetails, actualResult: structuredClone(event) };
    } else if (event.type === 'information.rulingRecorded') {
      const card = [...truth.values()].findLast(card => card.actionId === ref.actionId && card.viewer === 'storyteller');
      if (card?.viewer === 'storyteller') {
        // Keep private decision context on the host card without writing it into the revealable journal.
        const prior = card.storytellerDetails.reference;
        const recorded = structuredClone(event.reference);
        const reference = prior && typeof prior === 'object' && 'informationOverride' in prior
          && recorded && typeof recorded === 'object' && !Array.isArray(recorded)
          ? { ...recorded, informationOverride: prior.informationOverride } : recorded;
        card.storytellerDetails = { ...card.storytellerDetails,
          reference, specialHints: [...(card.storytellerDetails.specialHints ?? []), `本次信息政策：${event.policy}`] };
      }
    } else if (event.type === 'registration.resolved') {
      const card = [...truth.values()].findLast(card => card.actionId === (event.query?.actionId ?? ref.actionId) && card.viewer === 'storyteller')
        ?? build(`registration:${entry.id}`, ref, clock, {type:'status',key:'history.settled'}, {
          actorSeat:event.query?.askerSeat ?? source.actorSeat, roleId:event.query?.abilityRole ?? source.roleId,
        });
      if (card?.viewer === 'storyteller') card.storytellerDetails = { ...card.storytellerDetails,
        registration: [...(Array.isArray(card.storytellerDetails.registration) ? card.storytellerDetails.registration : []), structuredClone(event)] };
    } else if (['effect.changed', 'status.changed', 'privateState.changed', 'identity.changed', 'alignment.changed', 'rule.applied', 'setup.applied', 'attack.declared'].includes(event.type)) {
      const last = [...truth.values()].findLast(card => card.actionId === ref.actionId);
      const targets = 'targetSeat' in event && typeof event.targetSeat === 'number' ? [event.targetSeat]
        : 'seat' in event && typeof event.seat === 'number' ? [event.seat] : [];
      const card = truth.get(key) ?? last ?? build(key, ref, clock, { type: 'status', key: 'history.settled', targets },
        { ...source, roleId: action?.system ? undefined : source.roleId ?? ('role' in event && typeof event.role === 'string' ? event.role : undefined) });
      if (card.viewer === 'storyteller') {
        card.storytellerDetails = { ...card.storytellerDetails, relatedEvents: [...(card.storytellerDetails.relatedEvents ?? []), structuredClone(event)].slice(-100) };
        if (card.content.type === 'status') card.content = { ...card.content,
          targets: [...new Set([...(card.content.targets ?? []), ...targets])].slice(0, 20) };
        card.revision++;
      }
    } else if (event.type === 'action.resolved' && entry.actionId) {
      const steps = [...truth.values()].filter(card => card.actionId === entry.actionId);
      const matching = steps.filter(card => !['delivered', 'skipped'].includes(card.stage));
      // An action summary does not replace a step outcome or create a second receipt.
      if (!steps.length && event.outcome !== 'passed') {
        matching.push(build(key, ref, clock, { type: 'status', key: 'history.settled',
          ...(event.targetSeat !== undefined ? { targets: [event.targetSeat] } : {}) }, source));
      }
      for (const card of matching) {
        if (card.content.type === 'status' && card.viewer === 'storyteller' && card.storytellerDetails.actualResult) continue;
        update(card, card.content, event.outcome === 'passed' ? 'skipped' : 'settled');
        if (card.viewer === 'storyteller') card.storytellerDetails = { ...card.storytellerDetails, actualResult: structuredClone(event) };
      }
    } else if (event.type === 'grimoire.display') {
      const phaseKey = phaseOf(clock);
      const existing = [...truth.values()].findLast(card => card.phaseKey === phaseKey && card.actorSeat === event.recipientSeat
        && card.viewer === 'storyteller' && card.storytellerDetails.questionType === 'grimoire'
        && !(card.content.type === 'grimoireReceipt' && card.content.completed));
      if (existing) update(existing, { type: 'grimoireReceipt', completed: event.state === 'ended',
        opened: event.state === 'opened' || (existing.content.type === 'grimoireReceipt' && !!existing.content.opened) },
        event.state === 'ended' ? 'settled' : 'accepted');
    }
  }
  function deliveredToPlayer(entry: JournalEntry, eventId?: string) {
    if (entry.audience.kind !== 'seat' || delivered.has(entry.id)) return;
    delivered.add(entry.id);
    const seat = entry.audience.seat;
    const ref = refFor(entry);
    const clock = { phase: entry.phase, day: entry.day };
    const event = entry.event;
    if (event.type === 'choice.made' || event.type === 'choice.passed') {
      const key = keyOf(ref);
      const content: CardContent = { type: 'selection',
        seats: event.type === 'choice.made' && 'seats' in event.selection ? [...event.selection.seats] : [],
        roles: event.type === 'choice.made' && 'role' in event.selection ? [event.selection.role, ...event.selection.additionalRoles ?? []] : [] };
      const card = playerCards(seat).get(key) ?? build(key, ref, clock, content, { roleId: event.grantedByOther ? perceived(seat) : event.displayRole,
        ...choicePresentationFor(event), ...(event.grantedByOther ? { grantedByOther: true } : {}) }, seat);
      Object.assign(card, choicePresentationFor(event));
      if (event.grantedByOther) card.grantedByOther = true;
      if (eventId) card.eventId = eventId;
      revealedEventIds.set(card, entry.id);
      update(card, content, completions.has(card.phaseKey) ? 'completed' : 'accepted');
    } else if (event.type === 'information.received') {
      const message = event.actualMessage;
      // The initial deal already has its own role reveal and fixed identity panel.
      if (event.channel === 'setup' && message.type === 'identity' && entry.day === 0 && !entry.actionId) return;
      const roleId = message.type === 'identity' ? message.role : event.displayRole;
      const card = build(`information:${entry.id}`, ref, clock, { type: 'information', message: structuredClone(message) },
        { ...(roleId ? { roleId } : {}) }, seat);
      if (eventId) card.eventId = eventId;
      revealedEventIds.set(card, entry.id);
      update(card, card.content, 'delivered');
    } else if (event.type === 'grimoire.display') {
      const phaseKey = phaseOf(clock);
      const key = `grimoire:${phaseKey}`;
      const existing = playerCards(seat).get(key);
      const content: CardContent = { type: 'grimoireReceipt', completed: event.state === 'ended',
        opened: event.state === 'opened' || (event.state !== 'authorized' && existing?.content.type === 'grimoireReceipt' && !!existing.content.opened) };
      const card = existing ?? build(key, ref, clock, content, { roleId: perceived(seat) }, seat);
      if (eventId) card.eventId = eventId;
      revealedEventIds.set(card, entry.id);
      update(card, content, event.state === 'ended' ? 'completed' : 'delivered');
    }
  }
  function complete(phaseKey: PhaseKey, completedAt: number) {
    if (completions.has(phaseKey)) return;
    completions.set(phaseKey, { phaseKey, completedAt, publicationId: `phase-complete:${phaseKey}` });
    for (const records of seats.values()) for (const card of records.values())
      if (card.phaseKey === phaseKey && card.stage === 'accepted') update(card, card.content, 'completed');
  }
  return {
    releaseSeat(seat: number) { seats.delete(seat); ownActions.delete(seat); },
    opened, answered, groupSettled, observe, delivered: deliveredToPlayer, complete,
    sealedWindowFor(cardId: string) { return sealedWindow.get(cardId); },
    project(viewer: { kind: 'storyteller' } | { kind: 'player'; seat: number; revealed?: boolean }): readonly ActionCard[] {
      const records = viewer.kind === 'storyteller' ? truth : playerCards(viewer.seat);
      // Snapshot carries the current window; earlier authorized facts remain in journal pagination.
      // A disguise choice is actionable only until answered. Its ruling remains
      // in the journal and the private identity is delivered separately.
      const window = [...records.values()].filter(card => {
        // Live declaration choices belong to the dialog. Keep their history in the
        // journal, but still surface private messages the host needs to deliver.
        if (dialogCards.has(card)) return card.stage === 'delivered'
          || (inDeclarationDialog() && (card.stage === 'waitingPlayer' || card.stage === 'editing'));
        return !dealingChoices.has(card.cardId) || card.canSubmit;
      }).slice(-200);
      return structuredClone(viewer.kind === 'player' && viewer.revealed
        ? window.map(card => {
          const eventId = revealedEventIds.get(card);
          return eventId ? { ...card, eventId } : card;
        })
        : window);
    },
    presentationFor(id: string, player: boolean): ActionPresentationRef | undefined {
      const pair = decisions.get(id); const card = player ? pair?.own : pair?.truth;
      return card ? { actionId: card.actionId, groupId: card.groupId, stepIndex: card.stepIndex,
        ...(!player && card.parentActionId ? { parentActionId: card.parentActionId } : {}) } : undefined;
    },
    phaseCompletions(): readonly PhaseCompletion[] { return structuredClone([...completions.values()].slice(-20)); },
  };
}

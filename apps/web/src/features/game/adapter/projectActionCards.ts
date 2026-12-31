import type { GameDto } from '@ticktale/protocol';
import { informationContent, renderInformation } from '../journal/journalRendering';
import type { NightAction } from '../model';
import { formatActionCopy } from '../actions/actionCopy';
import { storytellerDetails } from '../actions/storytellerDetails';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { tableSeats } from './tableSeats';

/** Consume the server's causal grouping; never join two steps by a player's seat. */
export function projectActionCards(game: GameDto, viewer: 'player' | 'storyteller', actionFor: (decision: GameDto['decisions'][number], game: GameDto) => NightAction,
  uiRole: (id: string | undefined) => string, name: (seat: number) => string, submitting: ReadonlySet<string>, accepted: ReadonlySet<string>, live = false, table = tableSeats()): NightAction[] {
  return (game.actionCards ?? []).filter(card => card.viewer === viewer).map(card => {
    const decision = card.decisionId ? game.decisions.find(decision => decision.id === card.decisionId) : viewer === 'storyteller' && card.stage === 'waitingPlayer'
      ? game.decisions.find(decision => decision.presentation?.actionId === card.actionId && decision.presentation.stepIndex === card.stepIndex) : undefined;
    const current = decision ? actionFor(decision, game) : undefined;
    const content = card.content;
    const targets = content.type === 'selection' ? content.seats : content.type === 'status' ? content.targets ?? [] : [];
    const roles = content.type === 'selection' ? content.roles : content.type === 'status' ? content.roles ?? [] : [];
    const stage = card.stage === 'accepted' && game.phaseCompletions?.some(completion => completion.phaseKey === card.phaseKey) ? 'completed' : card.stage;
    const actorSeat = card.viewer === 'storyteller' ? card.storytellerDetails.sourceSeat ?? card.actorSeat
      ?? (card.displayRoleId && card.storytellerDetails.questionKind === 'storyteller' ? 0 : undefined) : card.actorSeat;
    return {
      ...(current ?? { mode: 'M3', stage: 'complete', targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [] }),
      id: card.cardId, cardId: card.cardId, eventId: card.eventId, actionId: card.actionId, parentActionId: card.parentActionId,
      groupId: card.groupId, phaseKey: card.phaseKey, stepIndex: card.stepIndex, revision: card.revision,
      ...(card.ownerRoleId ? { ownerRoleId: uiRole(card.ownerRoleId) } : {}),
      choiceOperation: card.choiceOperation ?? current?.choiceOperation, choiceIndex: card.choiceIndex ?? current?.choiceIndex, choiceTotal: card.choiceTotal ?? current?.choiceTotal,
      choiceContext: card.choiceContext ?? current?.choiceContext,
      cardStage: card.decisionId && accepted.has(card.decisionId) ? 'accepted' : card.decisionId && submitting.has(card.decisionId) ? 'submitting' : stage,
      content, grantedByOther: card.grantedByOther ?? current?.grantedByOther, cardFamily: card.family, actorId: actorSeat === undefined ? '' : table.id(actorSeat), roleId: current?.roleId.startsWith('__') ? current.roleId : uiRole(card.displayRoleId),
      round: Number(card.phaseKey.slice(1)),
      targets: targets.map(table.id), roleTargets: roles.map(uiRole),
      ...(card.viewer === 'storyteller' && card.storytellerDetails.questionKind === 'storyteller' && content.type === 'selection'
        && targets.length > 1 && roles.length === targets.length ? { assignmentRoles: roles.map(uiRole) } : {}),
      canAnswer: !!decision?.canAnswer && (card.canSubmit || decision.delegated === true) && !submitting.has(decision.id),
      status: stage === 'skipped' ? 'skipped' : ['waitingPlayer', 'editing', 'awaitingRuling', 'submitting'].includes(stage) ? decision?.delegated ? 'delegated' : 'active' : 'done',
      ...(content.type === 'selection' && content.prompt ? { trigger: content.prompt } : {}),
      ...(content.type === 'information' ? { information: table.info(informationContent(content.message, {
        id: card.cardId, eventId: card.eventId, channel: ['identity', 'evilRecognition', 'teamRecognition', 'demonBluffs'].includes(content.message.type) ? 'setup' : 'ability',
        actionId: card.actionId, phaseKey: card.phaseKey, round: Number(card.phaseKey.slice(1)), messageType: content.message.type,
        sourceRoleId: uiRole(card.displayRoleId), ...(card.displayRoleId ? {} : { sourceLabel: '收到的信息' }), playerIds: [], text: renderInformation(content.message, name),
      })) } : {}),
      ...(card.viewer === 'storyteller' ? { effects: storytellerDetails(card, id => roomRoleById(uiRole(id))?.name ?? id, name),
        ...(card.storytellerDetails.recipientSeat !== undefined ? { cardRecipientId: table.id(card.storytellerDetails.recipientSeat) } : {}),
        preparation: card.storytellerDetails.preparation, parallelChoiceId: card.storytellerDetails.parallelChoiceId,
        decisionKind: card.storytellerDetails.questionKind, decisionType: card.storytellerDetails.questionType,
        cardReference: card.storytellerDetails.reference,
        relatedEvents: card.storytellerDetails.relatedEvents, cardActualResult: card.storytellerDetails.actualResult } : {}),
      result: content.type === 'status' ? formatActionCopy(content.key, { actor: actorSeat === undefined ? '玩家' : name(actorSeat) }, live)
        : stage === 'completed' ? formatActionCopy('player.night.complete', {}, live) : stage === 'accepted' ? formatActionCopy('player.accepted', {}, live)
        : stage === 'delivered' ? formatActionCopy(viewer === 'player' ? 'player.information.delivered' : 'history.sent', {}, live)
        : stage === 'settled' ? formatActionCopy('history.settled', {}, live) : undefined,
    } as NightAction;
  });
}

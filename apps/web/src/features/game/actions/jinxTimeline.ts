import type { NightAction } from '../model';
import type { StorytellerTimelineItem } from './storytellerTimeline';

type Change = NonNullable<NightAction['outsiderChanges']>[number];

/** Compose only the storyteller's authorized steps. Keep the current command
 * on the action, the original tab/card key on the item and each receipt intact. */
export function composeJinxSteps(items: StorytellerTimelineItem[]) {
  const result: StorytellerTimelineItem[] = [];
  const doctors = new Map<string, { actor: string; choices?: StorytellerTimelineItem; rows: Change[] }>();
  for (const item of items) {
    const a = item.action;
    const kind = a.decision?.kind ?? a.decisionKind;
    const type = a.decision?.type ?? a.decisionType;
    const key = a.phaseKey && a.actionId && a.groupId && JSON.stringify([a.phaseKey, a.groupId, a.actionId]);
    if (!key) { result.push(item); continue; }
    const doctor = doctors.get(key);
    if (a.roleId === 'Plaguedoctor' && kind === 'storyteller' && type === 'chooseRole'
        && a.roleTargets[0] === 'Baron' && !a.decision) {
      doctors.set(key, { actor: a.actorId, rows: [] });
    } else if (doctor && a.roleId === 'Plaguedoctor' && a.actorId === doctor.actor && kind === 'storyteller'
        && type === 'choosePlayer' && !a.decision) {
      doctor.choices = item;
      doctor.rows = a.targets.map(target => ({ target }));
      item.action = { ...a, outsiderChanges: doctor.rows };
    } else if (doctor?.choices) {
      const anchor = doctor.choices;
      if (a.roleId === 'Plaguedoctor' && a.actorId === doctor.actor && kind === 'storyteller'
          && type === 'chooseRole' && a.choiceIndex && a.choiceTotal === doctor.rows.length) {
        const row = doctor.rows[a.choiceIndex - 1];
        if (row && !row.role && !anchor.action.decision) {
          row.role = a.roleTargets[0];
          anchor.sourceIds = [...anchor.sourceIds, ...item.sourceIds];
          anchor.action = { ...a, outsiderChanges: doctor.rows };
          continue;
        }
      }
      if (!a.decision && a.cardStage === 'delivered' && a.content?.type === 'information'
          && a.content.message.type === 'identity') {
        const row = doctor.rows.find(change => change.target === a.cardRecipientId);
        if (row && row.role && !row.receipt) {
          row.receipt = a;
          anchor.sourceIds = [...anchor.sourceIds, ...item.sourceIds];
          continue;
        }
      }
    }
    result.push(item);
  }
  return result;
}

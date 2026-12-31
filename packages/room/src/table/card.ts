import { tableRole, type CardContent, type PendingDecision } from '@ticktale/core';

/** 只为说书人保留本题的实际选项。 */
export function tableRulingCard(decision: PendingDecision, role: string | undefined, answer: unknown): CardContent | undefined {
  if (decision.kind !== 'storyteller') return;
  const question = decision.question;
  if (!question || typeof question !== 'object') return;
  // 革命者只预设一次异常登记，不能把它渲染成向玩家发送的阵营变更。
  if (role === 'revolutionary' && 'type' in question && question.type === 'chooseAlignment'
    && (answer === 'good' || answer === 'evil'))
    return { type: 'statement', text: answer === 'good' ? '善良阵营' : '邪恶阵营' };
  if (typeof answer !== 'boolean' || !('form' in question)) return;
  const form = question.form;
  if (!form || typeof form !== 'object' || !('type' in form) || form.type !== 'booleanRuling'
    || !('yesLabel' in form) || !('noLabel' in form)) return;
  const reference = 'reference' in question ? question.reference : undefined;
  if ((!role || !tableRole(role)) && (!reference || typeof reference !== 'object'
    || !('tableRuling' in reference) || !tableRole(String(reference.tableRuling)))) return;
  const text = answer ? form.yesLabel : form.noLabel;
  if (typeof text === 'string') return { type: 'statement', text };
}

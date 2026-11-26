import type { JsonValue, QuestionForm, RegistrationOption } from '@ticktale/core';
import { renderInformation } from '../src/reference.js';
type InputQuestion = { readonly type: string; readonly reference?: JsonValue; readonly form?: QuestionForm; readonly allowed?: readonly RegistrationOption[] };
/** Terminal counterpart to the web's typed controls; the gateway still validates answers. */
export function parseTypedDecisionInput(question: InputQuestion, raw: string): unknown {
  if (question.type === 'registerPlayer') {
    const index = Number(raw); const option = question.allowed?.[index - 1];
    if (!Number.isInteger(index) || !option) throw new Error('请输入可用登记结果的序号');
    return option;
  }
  const form = question.form;
  if (form?.type === 'booleanRuling') {
    if (['yes', 'true', '是'].includes(raw)) return true;
    if (['no', 'false', '否'].includes(raw)) return false;
    throw new Error('请输入 yes 或 no');
  }
  if (form?.type === 'confirmation' || form?.type === 'recognition') {
    if (raw !== 'confirm') throw new Error('请输入 confirm 确认');
    return form.type === 'confirmation' ? { confirmed: true } : true;
  }
  if (form?.type === 'information') {
    if (form.shape === 'choice') {
      const index = Number(raw); const selected = form.choices[index - 1];
      if (!Number.isInteger(index) || !selected) throw new Error('请输入合法信息的序号');
      return selected;
    }
    if (!form.editable || form.shape === 'none') {
      if (raw !== 'confirm') throw new Error('请输入 confirm 发送当前信息');
      return form.value;
    }
    const value = form.shape === 'number' ? Number(raw) : form.shape === 'boolean'
      ? ['yes', 'true', '是'].includes(raw) ? true : ['no', 'false', '否'].includes(raw) ? false : undefined : raw;
    return { ...form.value, [form.field]: value };
  }
  if (form?.type === 'dreamerInformation') {
    const [goodRole, evilRole] = raw.split(/[\s,]+/);
    if (!form.pairs.some(pair => pair.goodRole === goodRole && pair.evilRole === evilRole)) throw new Error('请输入允许的一善一恶角色组合');
    return { type: 'dreamerRoles', player: { seat: form.targetSeat }, goodRole, evilRole };
  }
  if (form?.type === 'artistInformation') {
    if (!form.answers.includes(raw as 'yes'|'no'|'unknown')) throw new Error('请输入允许的艺术家答案');
    return { type: 'artistAnswer', question: form.question, answer: raw };
  }
  if (form?.type === 'savantInformation') {
    const [a, first, b, second, ...extra] = raw.split('|');
    if (extra.length || !first?.trim() || !second?.trim() || !['true','false'].includes(a!) || !['true','false'].includes(b!)) throw new Error('请输入 真值|第一条|真值|第二条，真值为true或false');
    return { type: 'savantStatements', statements: [first.trim(), second.trim()], truths: [a === 'true', b === 'true'] };
  }
  if (form?.type === 'madness') {
    if (!['yes','no'].includes(raw)) throw new Error('请输入 yes / no 裁定是否处决');
    return { execute: raw === 'yes' };
  }
  if (form?.type === 'bluffs') return raw.split(/[\s,]+/);
  if (form?.type === 'pairInformation') {
    if (raw === 'none') return { type: form.noneType };
    const [first, second, role] = raw.split(/[\s,]+/);
    return { type: 'twoPlayersOneRole', players: [{ seat: Number(first) }, { seat: Number(second) }], role };
  }
  try { return JSON.parse(raw); } catch { return raw; }
}
export function typedDecisionInputHint(question: InputQuestion): string {
  if (question.form?.type === 'booleanRuling') return `输入 yes：${question.form.yesLabel}；输入 no：${question.form.noLabel}`;
  if (question.type === 'registerPlayer') return (question.allowed ?? []).map((option,index)=>`${index+1}: ${[option.role,option.team,option.alignment].filter(Boolean).join(' / ')}`).join('\n');
  const form = question.form;
  if (form?.type === 'information') {
    if (form.shape === 'choice') return form.choices.map((choice, index) => `${index + 1}: ${renderInformation(choice)}`).join('\n') + '\n输入合法信息的序号';
    return `当前信息：${JSON.stringify(form.value)}\n` + (!form.editable || form.shape === 'none' ? '输入 confirm 发送信息' : form.shape === 'number' ? `输入数量 ${form.min}～${form.max}` : form.shape === 'boolean' ? '输入 yes / no' : `输入角色：${form.roles.join(', ')}`);
  }
  if (form?.type === 'dreamerInformation') return `筑梦师目标${form.targetSeat}号；输入一善一恶角色id：${form.pairs.map(pair => `${pair.goodRole} ${pair.evilRole}`).join('；')}`;
  if (form?.type === 'artistInformation') return `问题：${form.question}\n输入 ${form.answers.join(' / ')}`;
  if (form?.type === 'savantInformation') return `真假约束：${form.truthPolicy}\n输入 真值|第一条|真值|第二条，真值为true或false`;
  if (form?.type === 'madness') return `${form.player.seat}号的疯狂裁定：${form.evidence}\n输入 yes / no 决定是否处决`;
  if (form?.type === 'confirmation') {
    const preview = question.reference && typeof question.reference === 'object' && !Array.isArray(question.reference) ? question.reference : {};
    return `当前预览：${JSON.stringify(preview)}\n${'protected' in preview && preview.protected === true ? '被动保护生效。' : ''}实际执行会重新检查状态；后续替死等裁定仍需完成。输入 confirm 确认`;
  }
  if (form?.type === 'recognition') return '输入 confirm 确认';
  if (form?.type === 'bluffs') return `输入 ${form.count} 个角色 id，以空格分隔`;
  if (form?.type === 'pairInformation') return `输入两个座位和一个角色 id，以空格分隔${form.allowNone ? '；或输入 none 表示无人' : ''}`;
  return '输入 JSON 答复';
}

import type { JsonValue, QuestionForm, RegistrationOption } from '@ticktale/core';
type InputQuestion = { readonly type: string; readonly reference?: JsonValue; readonly form?: QuestionForm; readonly allowed?: readonly RegistrationOption[] };
/** Terminal counterpart to the web's typed controls; the gateway still validates answers. */
export function parseTypedDecisionInput(question: InputQuestion, raw: string): unknown {
  if (question.type === 'registerPlayer') {
    const index = Number(raw); const option = question.allowed?.[index - 1];
    if (!Number.isInteger(index) || !option) throw new Error('请输入可用登记结果的序号');
    return option;
  }
  const form = question.form;
  if (form?.type === 'confirmation' || form?.type === 'recognition') {
    if (raw !== 'confirm') throw new Error('请输入 confirm 确认');
    return form.type === 'confirmation' ? { confirmed: true } : true;
  }
  if (form?.type === 'information') {
    if (!form.editable || form.shape === 'none') {
      if (raw !== 'confirm') throw new Error('请输入 confirm 发送当前信息');
      return form.value;
    }
    const value = form.shape === 'number' ? Number(raw) : form.shape === 'boolean'
      ? ['yes', 'true', '是'].includes(raw) ? true : ['no', 'false', '否'].includes(raw) ? false : undefined : raw;
    return { ...form.value, [form.field]: value };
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
  if (question.type === 'registerPlayer') return (question.allowed ?? []).map((option,index)=>`${index+1}: ${[option.role,option.team,option.alignment].filter(Boolean).join(' / ')}`).join('\n');
  const form = question.form;
  if (form?.type === 'information') return `当前信息：${JSON.stringify(form.value)}\n` + (!form.editable || form.shape === 'none' ? '输入 confirm 发送信息' : form.shape === 'number' ? `输入数量 ${form.min}～${form.max}` : form.shape === 'boolean' ? '输入 yes / no' : `输入角色：${form.roles.join(', ')}`);
  if (form?.type === 'confirmation') {
    const preview = question.reference && typeof question.reference === 'object' && !Array.isArray(question.reference) ? question.reference : {};
    return `当前预览：${JSON.stringify(preview)}\n${'protected' in preview && preview.protected === true ? '被动保护生效。' : ''}实际执行会重新检查状态；后续替死等裁定仍需完成。输入 confirm 确认`;
  }
  if (form?.type === 'recognition') return '输入 confirm 确认';
  if (form?.type === 'bluffs') return `输入 ${form.count} 个角色 id，以空格分隔`;
  if (form?.type === 'pairInformation') return `输入两个座位和一个角色 id，以空格分隔${form.allowNone ? '；或输入 none 表示无人' : ''}`;
  return '输入 JSON 答复';
}

/** 只读取说书人的本次裁定依据。历史不能按现在在场的传奇推算。 */
export function tableInformationNote(reference: unknown) {
  if (!reference || typeof reference !== 'object') return;
  if ('informationOverride' in reference && reference.informationOverride === 'barista')
    return '咖啡师让该玩家保持清醒健康，本次必须给出正确信息。';
  if ('reason' in reference) {
    if (reference.reason === 'duchess') return '这名访客必须收到错误数字，另两名访客会收到真实数字。';
    if (reference.reason === 'fibbin') return '本次使用骗人精的能力，必须给出错误信息。';
  }
}

export function tableInformationCause(reason?: string) {
  return reason === 'fibbin' ? '受骗人精影响' : undefined;
}

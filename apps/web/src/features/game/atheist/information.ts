/** Read only the storyteller's private ruling, including when replaying an earlier night. */
export function informationOverrideNote(reference: unknown, questionType?: string): string | undefined {
  if (!reference || typeof reference !== 'object' || !('informationOverride' in reference)
    || reference.informationOverride !== 'atheist') return;
  switch (questionType) {
    case 'savantInformation': return '无神论者在场，两条信息的真假不限。';
    case 'fishermanAdvice': return '无神论者在场，建议不必有助于渔夫所在的阵营获胜。';
    case 'grimoire': return '无神论者在场，可以按原样展示魔典，也可以修改展示内容。';
    default: return '无神论者在场，本次可以给出真实或错误信息。';
  }
}

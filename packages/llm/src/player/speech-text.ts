const quotation = /“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"|'[^']*'/gu;
const leadingQuotation = new RegExp('^(?:' + quotation.source + ')', 'u');

/** Keep embedded quotation offsets aligned with the original utterance. A quoted role name can still be a self-claim. */
export function speakerText(body: string, roles: readonly { name: string }[] = []) {
  return body.replace(quotation, quoted => {
    const name = quoted.slice(1, -1);
    return roles.some(role => role.name === name) ? name : ' '.repeat(quoted.length);
  });
}

/** A quotation ends at its closing mark. An unquoted report ends at the first clause boundary. */
export function reportedPassage(tail: string) {
  const quoted = leadingQuotation.exec(tail)?.[0];
  if (quoted) return { length: quoted.length, statement: quoted.slice(1, -1) };
  // Ignore punctuation inside embedded quotations. Keep question marks, which qualify the claim.
  const length = /^[^。！？!?；;]*[。！？!?]?/u.exec(speakerText(tail))![0].length;
  return { length, statement: tail.slice(0, length) };
}

export function claimedRoleNames(body: string, roles: readonly { name: string }[]) {
  const words = speakerText(body, roles);
  const affirmation = /(?:^|[。！？!?，,；;]\s*)我(?:其实|真的|现在|本来|就|才)?(?:是|跳(?:一个|个)?)([^，,。！？!?；;\s]+?)(?:啊|呀|呢|啦|哦)?(?=$|[，,。！!；;])/gu;
  return [...words.matchAll(affirmation)].map(match => match[1]!);
}

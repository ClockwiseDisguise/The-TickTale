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

/** Preserve clause order and inspect the question tail before interpreting a role change. */
export function* roleStatements(body: string, roles: readonly { name: string }[]) {
  const words = speakerText(body, roles);
  for (const [sentence] of words.matchAll(/[^。；;！？!?]+[。；;！？!?]?/gu)) {
    const clauses = sentence.split(/[，,]/u).map(part => part.trim());
    for (const [index, clause] of clauses.entries()) {
      const next = clauses[index + 1] ?? '';
      const alternative = /^(?:还是|或者|或是)(.+?)(?:呢|吗)?[？?]$/u.exec(next)?.[1];
      if (/[？?]$/u.test(clause) || /^(?:对吗|对吧|对不对|是吗|是吧|是不是)[？?]$/u.test(next) ||
        (alternative && roles.some(role => role.name === alternative))) continue;
      if (/^我(?:先)?(?:退水|撤回(?:身份|角色)声明|收回(?:身份|角色)声明)(?:了|吧)?[。；;！!]?$/u.test(clause)) {
        yield null;
        continue;
      }
      const claim = /^我(?:其实|真的|现在|本来|就|才)?(?:是|跳(?:一个|个)?)([^。；;！!\s]+?)(?:啊|呀|呢|啦|哦)?[。；;！!]?$/u.exec(clause);
      if (claim) yield claim[1]!;
    }
  }
}

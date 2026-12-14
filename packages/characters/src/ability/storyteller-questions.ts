import type { FreeformQuestion, JsonValue } from '@ticktale/core';

export function secretTextQuestion(prompt: string, phraseKey: string,
  textInput: NonNullable<FreeformQuestion<string>['textInput']>): FreeformQuestion<string> {
  const { label, maxLength } = textInput;
  return {
    type: 'freeform', prompt, textInput,
    reference: { phraseKey, answerType: 'string', maxLength },
    schema: { parse(value: unknown) {
      if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
        throw new Error(`${label}必须为1至${maxLength}字的非空文字`);
      }
      return value.trim();
    } },
  };
}

export function booleanRuling(prompt: string, yesLabel: string, noLabel: string, reference?: JsonValue): FreeformQuestion<boolean> {
  return {
    type: 'freeform', prompt, form: { type: 'booleanRuling', yesLabel, noLabel },
    ...(reference === undefined ? {} : { reference }),
    schema: { parse(value: unknown) {
      if (typeof value !== 'boolean') throw new Error('需要明确的是非裁定');
      return value;
    } },
  };
}

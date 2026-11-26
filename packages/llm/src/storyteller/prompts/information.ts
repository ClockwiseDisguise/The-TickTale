import { gameInformationSchema, type GameInformation, type JsonValue } from '@ticktale/core';

/** Canonical messages may arrive alongside trusted engine metadata; only message fields enter prompts. */
export function projectInformationMessage(value: { readonly type: string; readonly [key: string]: JsonValue }): GameInformation {
  const schema = gameInformationSchema.options.find(option => option.shape.type.value === value.type);
  if (!schema) throw new Error('Unsupported canonical information type');
  const fields: Record<string, unknown> = {};
  const ref = (candidate: unknown) => ({ seat: (candidate as { seat: number }).seat });
  for (const key of Object.keys(schema.shape)) {
    if (value[key] === undefined) continue;
    fields[key] = key === 'player' || key === 'demon' ? ref(value[key])
      : ['players', 'targets', 'minions'].includes(key) && Array.isArray(value[key]) ? value[key].map(ref)
      : JSON.parse(JSON.stringify(value[key]));
  }
  return gameInformationSchema.parse(fields);
}

import type { JsonValue } from '../domain/json.js';
import type { PluginContext } from '../plugin/plugin-context.js';

export async function confirmDayAction(ctx: PluginContext, prompt: string, reference: JsonValue): Promise<void> {
  await ctx.storyteller.decide({ type: 'freeform', prompt, form: { type: 'confirmation' }, reference,
    schema: { parse(value) {
      if (!value || typeof value !== 'object' || Object.keys(value).length !== 1 || (value as { confirmed?: unknown }).confirmed !== true) throw new Error('confirmation required');
      return { confirmed: true };
    } },
  });
}

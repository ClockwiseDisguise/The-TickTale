import { z } from 'zod';

/** Both messages use recipient-visible values only. Keep the source role out of the wire format. */
export function amnesiacMessages<Refs extends z.ZodType, Roles extends z.ZodType>(targets: Refs, results: Roles) {
  return [
    z.strictObject({
      type: z.literal('amnesiacClue'),
      targets: targets.optional(),
      results: results.optional(),
      afterExecution: z.literal(true).optional(),
      invitation: z.enum(['privateInvitation', 'publicInvitation']).optional(),
      value: z.union([z.number(), z.boolean(), z.string().max(12288)]).optional(),
      lines: z.array(z.string().max(4096)).max(1000).optional(),
    }),
    z.strictObject({
      type: z.literal('amnesiacFeedback'),
      question: z.string().min(1).max(4096),
      feedback: z.enum(['cold', 'warm', 'hot', 'correct']),
    }),
  ] as const;
}

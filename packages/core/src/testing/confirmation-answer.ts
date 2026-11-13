/** Explicit test-only fixture policy. Production providers must answer every decision. */
export function confirmationFixtureAnswer(question: unknown): { answer: unknown } | undefined {
  if (!question || typeof question !== 'object') return;
  const typed = question as { type?: unknown; form?: { type?: unknown; editable?: unknown; value?: unknown } };
  if (typed.type !== 'freeform') return;
  if (typed.form?.type === 'confirmation') return { answer: { confirmed: true } };
  if (typed.form?.type === 'information' && typed.form.editable === false) return { answer: typed.form.value };
}

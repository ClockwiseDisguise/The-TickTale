import type { ReactNode } from 'react';

export function Field({ label, error, hint, children }: {
  label: string; error?: string; hint?: string; children: ReactNode;
}) {
  return <label className={`field${error ? ' field--error' : ''}`}>
    <span className="field__label">{label}</span>
    {children}
    {error ? <span className="field__error" role="alert">{error}</span>
      : hint ? <span className="field__hint">{hint}</span> : null}
  </label>;
}

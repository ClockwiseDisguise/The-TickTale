import { createPreference } from './localPreference';

export type Theme = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';
export const THEME_QUERY = '(prefers-color-scheme: dark)';

export const theme = createPreference<Theme>({
  key: 'ticktale.theme',
  event: 'ticktale:theme',
  isValid: (value): value is Theme => value === 'system' || value === 'light' || value === 'dark',
  fallback: 'system',
});

function prefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(THEME_QUERY).matches;
}

export function resolveTheme(preference: Theme = theme.read()): ResolvedTheme {
  if (preference === 'system') return prefersDark() ? 'dark' : 'light';
  return preference;
}

export function applyTheme() {
  document.documentElement.dataset.theme = resolveTheme();
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--frame').trim();
}

export function installTheme() {
  applyTheme();
  const unsubscribe = theme.subscribe(applyTheme);
  const media = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(THEME_QUERY)
    : undefined;
  media?.addEventListener('change', applyTheme);
  return () => {
    unsubscribe();
    media?.removeEventListener('change', applyTheme);
  };
}

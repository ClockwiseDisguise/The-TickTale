import { useEffect, useState } from 'react';

export const compactViewportQuery = '(max-width: 900px)';
export const phoneViewportQuery = '(max-width: 600px)';

export function useViewportMatch(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, [query]);
  return matches;
}

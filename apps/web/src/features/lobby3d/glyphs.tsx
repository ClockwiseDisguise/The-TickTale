import type { LucideIcon } from 'lucide-react';
import { BookOpen, PartyPopper, DoorOpen, Feather, Info, Orbit, Settings, ShieldEllipsis, Sparkles, UserRound, Users, VenetianMask, Compass } from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Lobby3DEntryId } from './entries';

interface Glyph {
  primary: LucideIcon;
  accent?: LucideIcon;
}

const GLYPHS: Record<Lobby3DEntryId, Glyph> = {
  play: { primary: VenetianMask },
  simulation: { primary: BookOpen, accent: Feather },
  wiki: { primary: Compass, accent: Sparkles },
  resume: { primary: DoorOpen },
  friends: { primary: Users },
  profile: { primary: UserRound },
  welcome: { primary: PartyPopper, accent: Sparkles },
  settings: { primary: Settings },
  admin: { primary: ShieldEllipsis },
  about: { primary: Info },
  classic: { primary: Orbit },
};

export function EntryGlyph({ id, size = 42 }: { id: Lobby3DEntryId; size?: number }) {
  const { primary: Primary, accent: Accent } = GLYPHS[id];
  return <span className="lobby3d-glyph" style={{ width: size, height: size }}>
    <Primary size={size} strokeWidth={1.15} />
    {Accent && <Accent className="lobby3d-glyph__accent" size={Math.round(size * 0.46)} />}
  </span>;
}

// Filled miniature emblems stay legible on the distant side of the dial.
const EMBLEMS: Partial<Record<Lobby3DEntryId, string>> = {
  play: 'M12 0 16 6 14 5 14 8 18 8 18 11 16 10 16 18 19 18 20 21 4 21 5 18 8 18 8 10 6 11 6 8 10 8 10 5 8 6Z M12 10a3 3 0 1 0 .01 0 M11 11v2.4l2 1 .45-.8-1.45-.8V11Z M2 22h20v1H2Z',
  simulation: 'M1 4Q7 2 11.5 6V22Q7 18 1 20Z M23 4Q17 2 12.5 6V22Q17 18 23 20Z M3 7Q7 6 10 8V9Q7 7 3 8Z M3 10Q7 9 10 11V12Q7 10 3 11Z M18 6 19 10 22 11 19 12 18 16 17 12 14 11 17 10Z',
  wiki: 'M12 0 15 9 24 12 15 15 12 24 9 15 0 12 9 9Z M12 4V12H20L14 10Z M4 12H12V20L10 14Z M5 5 9 7 7 9Z M19 5 17 9 15 7Z M5 19 7 15 9 17Z M19 19 15 17 17 15Z',
  about: 'M12 0 23 12 12 24 1 12Z M12 2 21 12 12 22 3 12Z M12 5 14 7 12 9 10 7Z M9 10H14V16L16 18H8L10 16V12Z',
  profile: 'M12 1 22 6V15L12 23 2 15V6Z M12 3 4 7V14L12 21 20 14V7Z M12 6a3 3 0 1 0 .01 0 M6 15Q12 9 18 15L12 19Z',
};

export function glyphSvg(id: Lobby3DEntryId): string {
  const path = EMBLEMS[id];
  if (path) return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 24 24"><path fill="white" fill-rule="evenodd" d="${path}"/></svg>`;
  return renderSvg(GLYPHS[id].primary);
}

function renderSvg(Icon: LucideIcon): string {
  // react-dom/server keeps lucide's path data opaque; serialize once and replace the inherited stroke colour.
  const markup = renderToStaticMarkup(<Icon xmlns="http://www.w3.org/2000/svg" width={256} height={256} color="#f7f2e6" strokeWidth={1.85} />);
  return markup.replaceAll('currentColor', '#f7f2e6');
}

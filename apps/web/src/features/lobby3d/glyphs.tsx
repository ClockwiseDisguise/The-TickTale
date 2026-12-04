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

export function glyphSvg(id: Lobby3DEntryId): string {
  const Primary = GLYPHS[id].primary;
  return renderSvg(Primary);
}

function renderSvg(Icon: LucideIcon): string {
  // react-dom/server keeps lucide's path data opaque; serialize once and replace the inherited stroke colour.
  const markup = renderToStaticMarkup(<Icon xmlns="http://www.w3.org/2000/svg" width={256} height={256} color="#f7f2e6" strokeWidth={1.2} />);
  return markup.replaceAll('currentColor', '#f7f2e6');
}

import { getCopy, type Copy } from '../../shared/i18n';

export type Lobby3DEntryId = 'play' | 'storyteller' | 'simulation' | 'wiki' | 'resume' | 'friends' | 'profile' | 'scripts' | 'settings' | 'admin' | 'about' | 'classic';
export type Lobby3DRing = 'inner' | 'outer';

export interface Lobby3DEntry {
  id: Lobby3DEntryId;
  ring: Lobby3DRing;
  title: string;
  description: string;
  cta: string;
}

export interface Lobby3DVisibility {
  hasActiveRoom: boolean;
  isAdmin: boolean;
  canSimulate: boolean;
}

export const INNER_SLOTS: readonly Lobby3DEntryId[] = ['play', 'storyteller', 'simulation', 'wiki'];
export const OUTER_SLOTS: readonly Lobby3DEntryId[] = ['resume', 'friends', 'profile', 'scripts', 'settings', 'admin', 'about', 'classic'];

function available(id: Lobby3DEntryId, visibility: Lobby3DVisibility) {
  if (id === 'resume') return visibility.hasActiveRoom;
  if (id === 'admin') return visibility.isAdmin;
  if (id === 'storyteller' || id === 'simulation') return visibility.canSimulate;
  return true;
}

export function resolveSlots(visibility: Lobby3DVisibility) {
  const slot = (id: Lobby3DEntryId) => available(id, visibility) ? id : null;
  return { inner: INNER_SLOTS.map(slot), outer: OUTER_SLOTS.map(slot) };
}

export function resolveEntries(visibility: Lobby3DVisibility, copy: Copy['sky'] = getCopy().sky) {
  const slots = resolveSlots(visibility);
  const resolve = (id: Lobby3DEntryId | null, ring: Lobby3DRing): Lobby3DEntry | null =>
    id ? { id, ring, ...copy[id] } : null;
  return {
    inner: slots.inner.map(id => resolve(id, 'inner')),
    outer: slots.outer.map(id => resolve(id, 'outer')),
  };
}

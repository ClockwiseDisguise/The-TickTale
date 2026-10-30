export interface UserProfile {
  id: string;
  username: string;
  displayName: string;
  email: string;
  avatar?: string;
  createdAt: number;
  source?: 'remote';
}

export interface RoomEntry {
  id: string;
  title: string;
  viewer: 'player' | 'storyteller' | 'spectator';
  profile: UserProfile;
  demo: boolean;
  mode: 'created' | 'joined' | 'preview';
  scenario?: 'setup' | 'night' | 'day';
}

export const ACTIVE_ROOM_KEY = 'ticktale.active-room.v1';

export function readActiveRoom(): RoomEntry | null {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(ACTIVE_ROOM_KEY) ?? 'null');
    if (typeof parsed !== 'object' || parsed === null) return null;
    const value = parsed as Partial<RoomEntry>;
    return typeof value.id === 'string' && typeof value.title === 'string'
      && ['player', 'storyteller', 'spectator'].includes(value.viewer ?? '')
      && ['created', 'joined', 'preview'].includes(value.mode ?? '')
      && (value.scenario === undefined || ['setup', 'night', 'day'].includes(value.scenario))
      && typeof value.profile?.displayName === 'string'
      && typeof value.profile.id === 'string' && typeof value.profile.username === 'string'
      && typeof value.profile.email === 'string' && typeof value.profile.createdAt === 'number'
      && Number.isFinite(value.profile.createdAt)
      && (value.profile.avatar === undefined || typeof value.profile.avatar === 'string')
      && (value.profile.source === undefined || value.profile.source === 'remote')
      && (value.demo === true || (value.demo === false && value.profile.source === 'remote' && value.mode !== 'preview'))
      ? value as RoomEntry : null;
  } catch { return null; }
}

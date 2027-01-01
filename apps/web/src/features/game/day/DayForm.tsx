import { useCopy } from '../../../shared/i18n';
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode, type SetStateAction } from 'react';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { ActionCardShell } from '../actions/ActionCardShell';
import type { RoomSnapshot } from '../model';
import { RoleName } from '../text/GameText';

export type DayRecording = { name: string; busy: boolean; error: string; onCancel?(): void };

// All cards in a deck stay mounted. Only the two views of a changed field need to render.
function createDrafts() {
  const values = new Map<string, unknown>();
  const listeners = new Set<() => void>();
  return {
    get: (key: string) => values.get(key),
    set(key: string, value: unknown) {
      values.set(key, value);
      listeners.forEach(listener => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
const Drafts = createContext<ReturnType<typeof createDrafts> | undefined>(undefined);

/** Seat drafts never leave the current room, viewer and day. */
export function DayDraftProvider({ scope, children }: { scope: string; children: ReactNode }) {
  const drafts = useMemo(createDrafts, [scope]);
  return <Drafts.Provider value={drafts}>{children}</Drafts.Provider>;
}

export function dayFormKey(snapshot: RoomSnapshot, kind: string) {
  const ability = snapshot.dayAbilities?.find(item => item.role === kind || item.role === kind.toLowerCase() || kind === 'Xizi' && item.role === 'xiziDeath');
  return JSON.stringify([snapshot.gameId ?? snapshot.startedAt, snapshot.round, snapshot.selfSeatId,
    snapshot.myRole?.roleId, kind, ability?.epoch, ability?.remaining,
    kind === 'Goblin' ? snapshot.nomination?.actorId : undefined]);
}

export function useDayField<T>(key: string, initial: T) {
  const shared = useContext(Drafts);
  const drafts = useMemo(() => shared ?? createDrafts(), [shared]);
  const read = () => drafts.get(key) as T | undefined;
  const value = useSyncExternalStore(drafts.subscribe, read);
  const set = (update: SetStateAction<T>) => drafts.set(key,
    typeof update === 'function' ? (update as (old: T) => T)(read() ?? initial) : update);
  return [value ?? initial, set] as const;
}

export function DayForm({ role, headerRole = role, title, timing, recording, prompt, children, footer }: {
  role: string; headerRole?: string; title?: string; timing?: string; recording?: DayRecording;
  prompt: ReactNode; children: ReactNode; footer: ReactNode;
}) {
  const { t } = useCopy();
  const subtitle = [recording?.onCancel ? undefined : recording?.name, timing].filter(Boolean).join(' · ');
  const header = <div className="action-shell__role">
    <RoleIcon role={roomRoleById(headerRole)} size={56} />
    <div className="action-shell__identity">
      <h3>{title ?? <RoleName id={headerRole} />}</h3>
      {subtitle && <span className="action-shell__source">{subtitle}</span>}
    </div>
  </div>;
  const actions = recording?.onCancel ? <div className="action-shell__footer-actions">
    <button type="button" className="button button--secondary" disabled={recording.busy} onClick={recording.onCancel}>{t('取消')}</button>
    {footer}
  </div> : footer;
  const props = { header, prompt, choice: children, footer: actions, abilityRoleId: role, className: 'day-form' };
  return <div data-selection-form className="day-form-wrap">
    {recording?.error && <p role="alert">{recording.error}</p>}
    {recording ? <ActionCardShell {...props} viewer="storyteller" effects={null} /> : <ActionCardShell {...props} viewer="player" />}
  </div>;
}

import { useCallback, useEffect, useState } from 'react';
import type { Faction } from '../model';

export interface SeatNote {
  roles: string[];
  alignment?: Faction;
  drunk?: boolean;
  poisoned?: boolean;
  mad?: boolean;
  text?: string;
}

export type SeatNotesMap = Readonly<Record<string, SeatNote>>;

const MAX_NOTE_ROLES = 2;
const STORAGE_PREFIX = 'ticktale:seat-notes:';

export function isSeatNoteEmpty(note: SeatNote | undefined): boolean {
  if (!note) return true;
  return note.roles.length === 0 && !note.alignment && !note.drunk && !note.poisoned && !note.mad && !note.text?.trim();
}

function storageKey(roomId: string, startedAt: number): string {
  return `${STORAGE_PREFIX}${roomId}:${startedAt}`;
}

function sanitizeNote(raw: unknown): SeatNote | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const roles = Array.isArray(record.roles)
    ? [...new Set(record.roles.filter((item): item is string => typeof item === 'string' && item.length > 0))].slice(0, MAX_NOTE_ROLES)
    : [];
  const alignment = record.alignment === 'good' || record.alignment === 'evil' ? record.alignment : undefined;
  const drunk = record.drunk === true ? true : undefined;
  const poisoned = record.poisoned === true ? true : undefined;
  const mad = record.mad === true ? true : undefined;
  const text = typeof record.text === 'string' && record.text.length > 0 ? record.text.slice(0, 80) : undefined;
  const note: SeatNote = { roles, ...(alignment ? { alignment } : {}), ...(drunk ? { drunk } : {}), ...(poisoned ? { poisoned } : {}), ...(mad ? { mad } : {}), ...(text ? { text } : {}) };
  return isSeatNoteEmpty(note) ? undefined : note;
}

function readNotes(key: string): Record<string, SeatNote> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, SeatNote> = {};
    for (const [seatId, value] of Object.entries(parsed)) {
      const note = sanitizeNote(value);
      if (note) result[seatId] = note;
    }
    return result;
  } catch {
    return {};
  }
}

function writeNotes(key: string, notes: Record<string, SeatNote>): void {
  try {
    if (Object.keys(notes).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(notes));
  } catch {
    // 忽略无痕模式或配额不足导致的本地存储失败
  }
}

export function useSeatNotes(roomId: string, startedAt: number, active: boolean) {
  const key = storageKey(roomId, startedAt);
  const [notes, setNotes] = useState<Record<string, SeatNote>>(() => (active ? readNotes(key) : {}));

  useEffect(() => {
    setNotes(active ? readNotes(key) : {});
  }, [key, active]);

  const updateSeat = useCallback((seatId: string, transform: (current: SeatNote) => SeatNote) => {
    if (!active) return;
    setNotes(previous => {
      const current: SeatNote = previous[seatId] ?? { roles: [] };
      const nextNote = transform(current);
      const next = { ...previous };
      if (isSeatNoteEmpty(nextNote)) delete next[seatId];
      else next[seatId] = nextNote;
      writeNotes(key, next);
      return next;
    });
  }, [active, key]);

  const setRoleSlot = useCallback((seatId: string, slotIndex: number, roleId: string | undefined) => {
    updateSeat(seatId, current => {
      const roles = [...current.roles];
      if (!roleId) {
        roles.splice(slotIndex, 1);
      } else {
        const existingIndex = roles.indexOf(roleId);
        if (existingIndex !== -1 && existingIndex !== slotIndex) roles.splice(existingIndex, 1);
        if (slotIndex < roles.length) roles[slotIndex] = roleId;
        else roles.push(roleId);
      }
      return { ...current, roles: roles.slice(0, MAX_NOTE_ROLES) };
    });
  }, [updateSeat]);

  const toggleAlignment = useCallback((seatId: string, alignment: Faction) => {
    updateSeat(seatId, current => ({ ...current, alignment: current.alignment === alignment ? undefined : alignment }));
  }, [updateSeat]);

  const toggleStatus = useCallback((seatId: string, status: 'drunk' | 'poisoned' | 'mad') => {
    updateSeat(seatId, current => ({ ...current, [status]: current[status] ? undefined : true }));
  }, [updateSeat]);

  const setText = useCallback((seatId: string, text: string) => {
    const trimmed = text.slice(0, 80);
    updateSeat(seatId, current => ({ ...current, text: trimmed.length ? trimmed : undefined }));
  }, [updateSeat]);

  const clearSeat = useCallback((seatId: string) => {
    updateSeat(seatId, () => ({ roles: [] }));
  }, [updateSeat]);

  return { notes: active ? notes : ({} as SeatNotesMap), setRoleSlot, toggleAlignment, toggleStatus, setText, clearSeat };
}

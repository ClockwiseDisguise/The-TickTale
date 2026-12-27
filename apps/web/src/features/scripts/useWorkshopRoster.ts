import { useCallback, useMemo, useState } from 'react';
import { categoryOrder, workshopRole } from './roles';

type Roster = { roles: string[]; grouped: boolean };
type History = { past: Roster[]; current: Roster; future: Roster[] };

function groupRoles(roles: readonly string[]) {
  return roles.map(workshopRole).sort((a, b) => categoryOrder(a) - categoryOrder(b)).map(role => role.id);
}

function sameOrder(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function record(history: History, roles: string[], grouped = history.current.grouped): History {
  const ordered = grouped ? groupRoles(roles) : roles;
  if (grouped === history.current.grouped && sameOrder(ordered, history.current.roles)) return history;
  return { past: [...history.past.slice(-29), history.current], current: { roles: ordered, grouped }, future: [] };
}

export function useWorkshopRoster(initial: readonly string[], grouped: boolean) {
  const [history, setHistory] = useState<History>(() => ({
    // JSON 和账号剧本只含顺序。已有跨类型混排时，直接按原位置显示。
    current: { roles: [...initial], grouped: grouped && sameOrder(initial, groupRoles(initial)) },
    past: [], future: [],
  }));
  const { current, past, future } = history;
  const items = useMemo(() => current.roles.map(workshopRole), [current.roles]);
  const toggle = useCallback((id: string) => {
    setHistory(old => {
      const roles = new Set(old.current.roles);
      if (!roles.delete(id)) roles.add(id);
      return record(old, [...roles]);
    });
  }, []);

  function move(from: string, to: string) {
    const source = current.roles.indexOf(from);
    const target = current.roles.indexOf(to);
    if (source < 0 || target < 0 || source === target) return;
    const roles = [...current.roles];
    roles.splice(target, 0, ...roles.splice(source, 1));
    // 跨类型拖动时保留落点，切换为每个角色单独标注类型的混排。
    setHistory(record(history, roles, current.grouped && items[source]!.category === items[target]!.category));
  }

  return {
    ...current, items, toggle, move,
    reorder: (roles: string[]) => setHistory(record(history, roles)),
    group: (value: boolean) => setHistory(record(history, current.roles, value)),
    undo: past.length ? () => setHistory({ past: past.slice(0, -1), current: past.at(-1)!, future: [current, ...future] }) : undefined,
    redo: future.length ? () => setHistory({ past: [...past, current], current: future[0]!, future: future.slice(1) }) : undefined,
  };
}

export type WorkshopRoster = ReturnType<typeof useWorkshopRoster>;

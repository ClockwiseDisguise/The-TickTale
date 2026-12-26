import type { L2D } from 'l2d';

interface Action {
  Name: string;
  File?: string;
  Expression?: string;
  NextMtn?: string;
  MotionDuration?: number;
  Weight?: number;
  VarFloats?: { Name: string; Code: string; Type: number }[];
}

export interface MascotConfig {
  FileReferences: { Motions: Record<string, Action[]> };
  Commands: Record<string, Action[]>;
  HitAreas: { Name: string; Motion: string }[];
}

export function startInteractions(player: L2D, config: MascotConfig) {
  const groups = { ...config.Commands, ...config.FileReferences.Motions };
  const files = player.getMotions();
  const variables = new Map<string, number>();
  let timer: number | undefined;
  let pending: { group: string; index: number; next: string } | undefined;
  let disposed = false;

  function eligible(action: Action) {
    return action.VarFloats?.every(({ Type, Code, Name }) => {
      if (Type !== 1) return true;
      const [op, value] = Code.split(' ');
      const current = variables.get(Name) ?? 0;
      if (op === 'lower') return current < Number(value);
      if (op === 'greater_equal') return current >= Number(value);
      return op === 'equal' && current === Number(value);
    }) ?? true;
  }

  function run(target: string) {
    const [group, name] = target.split(':');
    if (!group || disposed) return;
    // Preserve Cubism indices even when a file is unavailable or a condition fails.
    const choices = groups[group]?.map((action, index) => ({ action, index }))
      .filter(({ action, index }) => (!name || action.Name === name)
        && (!action.File || files[group]?.[index]?.trim()) && eligible(action));
    if (!choices?.length) return;
    let roll = Math.random() * choices.reduce((sum, item) => sum + (item.action.Weight ?? 1), 0);
    const selected = choices.find(({ action }) => (roll -= action.Weight ?? 1) < 0);
    if (!selected) return;
    const { action, index } = selected;
    window.clearTimeout(timer);
    for (const { Name, Type, Code } of action.VarFloats ?? []) {
      if (Type !== 2) continue;
      const [op, value] = Code.split(' ');
      if (op === 'assign') variables.set(Name, Number(value));
      if (op === 'add') variables.set(Name, (variables.get(Name) ?? 0) + Number(value));
    }
    if (action.Expression) player.setExpression(action.Expression);
    const next = action.NextMtn;
    if (action.File) {
      pending = next ? { group, index, next } : undefined;
      player.playMotion(group, index, 3);
    } else if (next) {
      timer = window.setTimeout(() => run(next), action.MotionDuration ?? 750);
    }
  }

  player.on('motionend', (group, index) => {
    if (pending?.group !== group || pending.index !== index) return;
    const { next } = pending;
    pending = undefined;
    run(next);
  });
  // Cubism automatically selects another Idle after Start or any foreground motion.
  run('Start');
  const shortcuts = Object.entries(groups).flatMap(([group, actions]) =>
    actions.filter(action => action.Name.includes('（按键）') || group === '绳子开关#5')
      .map(action => group + ':' + action.Name));
  if (groups['绳子开关#5']) shortcuts.reverse();
  let cursor = 0;
  return {
    tap(x: number, y: number) {
      const hit = player.getHitAreaBounds()
        .filter(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)
        .sort((a, b) => Math.hypot(a.x + a.w / 2 - x, a.y + a.h / 2 - y)
          - Math.hypot(b.x + b.w / 2 - x, b.y + b.h / 2 - y))[0];
      const target = config.HitAreas.find(area => area.Name === hit?.name)?.Motion;
      if (target) run(target);
      else if (shortcuts.length) run(shortcuts[cursor++ % shortcuts.length]!);
    },
    dispose() {
      disposed = true;
      window.clearTimeout(timer);
      pending = undefined;
    },
  };
}

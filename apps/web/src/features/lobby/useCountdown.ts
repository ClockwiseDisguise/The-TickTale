import { useEffect, useState } from 'react';

export function useCountdown(until: number): number {
  const [, refresh] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const remainingMs = until - Date.now();
      if (remainingMs <= 0) return;
      timer = setTimeout(() => { refresh(value => value + 1); schedule(); }, remainingMs % 1000 || 1000);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [until]);
  // A new server deadline must use this render's clock, not the previous tick.
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

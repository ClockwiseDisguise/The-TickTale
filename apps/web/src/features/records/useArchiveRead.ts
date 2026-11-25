import { useCallback, useEffect, useRef, useState } from 'react';
import { HttpFailure } from '../../shared/network';

export const accessDenied = (error: unknown) => error instanceof HttpFailure && (error.status === 401 || error.status === 403);
type Snapshot<T> = { data?: T; loading: boolean; error?: string };

/** Each loader owns one in-flight read and its timer. Changing the query retires both. */
export function useArchiveRead<T>(load: (signal: AbortSignal) => Promise<T>, live: boolean, onDenied: () => void) {
  const [state, setState] = useState<Snapshot<T>>({ loading: true });
  const owner = useRef(load);
  const start = useRef<(queue?: boolean) => void>(() => {});
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let reading = false;
    owner.current = load;
    let queued = false;
    const read = (queue = false) => {
      if (!active) return;
      if (reading) { queued ||= queue; return; }
      queued = false;
      reading = true;
      setState(previous => ({ data: previous.data, loading: true }));
      void load(controller.signal).then(data => {
        if (active) setState({ data, loading: false });
      }, error => {
        if (!active) return;
        if (accessDenied(error)) { active = false; onDenied(); return; }
        const missing = error instanceof HttpFailure && error.status === 404;
        setState(previous => ({ data: missing ? undefined : previous.data, loading: false,
          error: missing ? '记录不存在或当前账号无权查看。' : '读取失败，请重试。' }));
      }).finally(() => { reading = false; if (queued) read(); });
    };
    start.current = read;
    setState({ loading: true });
    read();
    return () => { active = false; controller.abort(); start.current = () => {}; };
  }, [load, onDenied]);
  const refresh = useCallback(() => start.current(true), []);
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => start.current(), 3000);
    return () => window.clearInterval(timer);
  }, [live]);
  return { ...(owner.current === load ? state : { loading: true, data: undefined, error: undefined }), refresh };
}

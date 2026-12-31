import { useCallback, useEffect, useState } from 'react';
import type { RoomRole } from './roomCatalog';
import './traveler-icons.css';

function UnknownRoleMark() {
  return <svg className="role-icon__unknown-mark" viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
    <path fill="currentColor" d="M14.5 15.5C14.5 9.7 18.6 6 24.4 6c5.9 0 10 3.4 10 8.5 0 4.6-2.8 7.1-6.4 9.5-2.3 1.6-3.1 3-3.1 5.5v1.2h-3.8v-1.9c0-3.4 1.1-5.4 3.8-7.6 3-2.3 4.4-4 4.4-6.8 0-3.2-1.9-5.2-5.1-5.2-2.5 0-4.3 1.2-5.1 3.2 1.6.1 2.5 1.1 2.5 2.5 0 1.6-1.2 2.8-2.9 2.8-2.4 0-4.2-1.4-4.2-2.2Z" />
    <path fill="currentColor" d="m23 34.2 4 4-4 4-4-4 4-4Z" />
    <path className="role-icon__unknown-accent" fill="currentColor" d="m7 22 1.5 2.5L7 27l-1.5-2.5L7 22Zm34 0 1.5 2.5L41 27l-1.5-2.5L41 22Z" />
  </svg>;
}

function RoleImage({ role }: { role: RoomRole }) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed || attempt >= 2) return;
    const timer = window.setTimeout(() => {
      setAttempt(n => n + 1);
      setFailed(false);
    }, attempt === 0 ? 600 : 1800);
    return () => window.clearTimeout(timer);
  }, [failed, attempt]);
  if (failed) return <span aria-hidden="true">{role.name.slice(0, 1)}</span>;
  // 首次请求沿用静态资源缓存。失败后换缓存键，避免反复命中同一个错误响应。
  const src = attempt === 0 ? role.icon : `${role.icon}${role.icon.includes('?') ? '&' : '?'}retry=${attempt}`;
  return <img src={src} alt="" decoding="async" onError={() => setFailed(true)} />;
}

interface IconProps { role?: RoomRole; size?: number }

export function RoleIcon({ role, size = 48 }: IconProps) {
  return <span className={`role-icon role-icon--${role?.category ?? 'unknown'}`} data-role-id={role?.id} style={{ width: size, height: size }}>
    {role ? <RoleImage key={role.icon} role={role} /> : <UnknownRoleMark />}
  </span>;
}

// 百科、工坊和预览共享观察器。滚动时保留已加载的图标，列表卸载后释放所有引用。
const pending = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;

export function ViewportRoleIcon({ role, size = 48 }: IconProps) {
  const [visible, setVisible] = useState(false);
  const watch = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return;
    const current = observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) pending.get(entry.target)?.();
      }
    }, { rootMargin: '128px 0px' });
    pending.set(node, () => setVisible(true));
    current.observe(node);
    return () => {
      current.unobserve(node);
      pending.delete(node);
      if (!pending.size) {
        current.disconnect();
        observer = undefined;
      }
    };
  }, []);
  if (!visible && role?.icon && typeof IntersectionObserver !== 'undefined') {
    return <span ref={watch} className="role-icon" style={{ width: size, height: size }} aria-hidden="true" />;
  }
  return <RoleIcon role={role} size={size} />;
}

import { useCallback, useState } from 'react';
import { RoleIcon } from '../../shared/roles/RoleIcon';
import { iconRole, type WorkshopRole } from './roles';

// 选角和折叠预览共用一个观察器。只在首次接近视口时加载，滚出视口后保留已加载的图片。
const pending = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;

function observeIcon(node: Element, show: () => void) {
  const current = observer ??= new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) pending.get(entry.target)?.();
    }
  }, { rootMargin: '128px 0px' });
  pending.set(node, show);
  current.observe(node);
  return () => {
    current.unobserve(node);
    pending.delete(node);
    if (pending.size === 0) {
      current.disconnect();
      observer = undefined;
    }
  };
}

export function ScriptRoleIcon({ role, size }: { role: WorkshopRole; size: number }) {
  const [visible, setVisible] = useState(false);
  const watch = useCallback((node: HTMLSpanElement | null) => {
    if (node) return observeIcon(node, () => setVisible(true));
  }, []);
  if (!visible && role.icon && typeof IntersectionObserver !== 'undefined') {
    return <span ref={watch} className="role-icon" style={{ width: size, height: size }} aria-hidden="true" />;
  }
  return <RoleIcon role={iconRole(role)} size={size} />;
}

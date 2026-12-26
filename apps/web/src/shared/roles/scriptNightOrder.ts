import { officialCharacters } from '@ticktale/characters';
import type { Category, Role } from './catalog';
import { normalizeRoleId } from './scriptInteractions';

export interface NightOrderNode {
  id: string;
  label: string;
  order: number;
  category?: Category;
  tone?: 'good' | 'evil';
}

/** 剧本的公开行动顺序，与本局实际唤醒和发牌无关。 */
export function scriptNightOrder(roles: readonly Role[]) {
  const byKey = new Map(roles.map(role => [normalizeRoleId(role.id), role]));
  const firstNight: NightOrderNode[] = [{ id: '__recognition', label: '邪恶互认', order: 15, tone: 'evil' }];
  const otherNights: NightOrderNode[] = [];
  for (const plugin of officialCharacters) {
    const role = byKey.get(normalizeRoleId(plugin.id));
    if (!role) continue;
    const node = { id: role.id, label: role.name, category: role.category };
    if (plugin.firstNightOrder !== undefined && plugin.firstNightOrder > 0 && plugin.hooks.onFirstNight) {
      firstNight.push({ ...node, order: plugin.firstNightOrder });
    }
    if (plugin.order !== undefined) otherNights.push({ ...node, order: plugin.order });
  }
  firstNight.sort((a, b) => a.order - b.order);
  otherNights.sort((a, b) => a.order - b.order);
  return { firstNight, otherNights };
}

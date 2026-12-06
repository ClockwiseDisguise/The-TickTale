import { presentationForRole } from '../actions/rolePresentation';

/** Describe an authorized empty state, without claiming a hidden trigger or delivery. */
export function roleIdle(role: string, night: number, alive = true): string {
  if (!alive) {
    return role === 'Moonchild' || role === 'Klutz'
      ? '公开声明开放后，可以提交你的选择。'
      : '你已死亡，本夜无需操作。';
  }
  const daytime: Record<string, string> = {
    Artist: '本夜无需操作，白天可私下向说书人提问。',
    Savant: '本夜无需操作，白天可私下向说书人获取两条信息。',
    Fisherman: '本夜无需操作，白天可向说书人请求建议。',
    Juggler: '本夜无需操作，白天可通过「公开声明」猜测角色。',
    Gossip: '本夜无需操作，白天可通过「公开声明」发表言论。',
    Slayer: '本夜无需操作，白天可通过「公开声明」发动技能。',
    Klutz: '本夜无需操作。',
    Moonchild: '本夜无需操作。',
    Goblin: '本夜无需操作，被提名后可公开声明你是哥布林。',
  };
  if (daytime[role]) return daytime[role];
  const firstOnly = new Set(['Washerwoman', 'Librarian', 'Investigator', 'Chef', 'Clockmaker', 'Noble', 'Steward', 'Knight', 'Grandmother']);
  if (firstOnly.has(role)) return night === 1 ? '等待说书人发送信息…' : '本夜无需操作。';
  if (role === 'Sage' || role === 'Ravenkeeper') return '本夜暂无需操作。';
  const presentation = presentationForRole(role);
  if (presentation?.path === 'passive' || presentation?.path === 'setup') return '本夜无需操作。';
  if (presentation?.path === 'information') return '等待说书人发送信息…';
  return '等待轮到你的行动…';
}

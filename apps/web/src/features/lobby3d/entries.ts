export type Lobby3DEntryId = 'play' | 'storyteller' | 'simulation' | 'wiki' | 'resume' | 'friends' | 'profile' | 'scripts' | 'settings' | 'admin' | 'about' | 'classic';
export type Lobby3DRing = 'inner' | 'outer';

export interface Lobby3DEntry {
  id: Lobby3DEntryId;
  ring: Lobby3DRing;
  title: string;
  description: string;
  cta: string;
}

export interface Lobby3DVisibility {
  hasActiveRoom: boolean;
  isAdmin: boolean;
  canSimulate: boolean;
}

export const INNER_SLOTS: readonly Lobby3DEntryId[] = ['play', 'storyteller', 'simulation', 'wiki'];
export const OUTER_SLOTS: readonly Lobby3DEntryId[] = ['resume', 'friends', 'profile', 'scripts', 'settings', 'admin', 'about', 'classic'];

const COPY: Record<Lobby3DEntryId, Omit<Lobby3DEntry, 'ring'>> = {
  play: { id: 'play', title: '联机对局', description: '创建或加入房间，与真人或 AI 同桌。', cta: '选择入座方式' },
  storyteller: { id: 'storyteller', title: '线下说书', description: '为线下朋友主持对局，分发角色、记录投票。', cta: '开始说书' },
  simulation: { id: 'simulation', title: '单人模拟', description: '切换角色视角，独自推演整局。', cta: '开始模拟' },
  wiki: { id: 'wiki', title: '钟楼百科', description: '查询角色技能与游戏规则百科。', cta: '进入百科' },
  resume: { id: 'resume', title: '返回房间', description: '你的故事还没有结束，回到正在进行的对局。', cta: '返回房间' },
  friends: { id: 'friends', title: '好友', description: '查看好友、邀请与待处理的请求。', cta: '查看好友' },
  profile: { id: 'profile', title: '个人主页', description: '查看你的对局记录、胜率与成就。', cta: '打开主页' },
  scripts: { id: 'scripts', title: '剧本工坊', description: '挑选角色与规则，编排并分享自定义剧本。', cta: '进入工坊' },
  settings: { id: 'settings', title: '设置', description: '调整界面、音效、卡背与模型偏好。', cta: '打开设置' },
  admin: { id: 'admin', title: '后台管理', description: '管理账号、房间与站点数据。', cta: '进入后台' },
  about: { id: 'about', title: '关于本站', description: '了解 The TickTale 与这座钟楼。', cta: '了解本站' },
  classic: { id: 'classic', title: '返回经典大厅', description: '回到卡片式大厅，继续浏览所有入口。', cta: '返回经典大厅' },
};

function available(id: Lobby3DEntryId, visibility: Lobby3DVisibility) {
  if (id === 'resume') return visibility.hasActiveRoom;
  if (id === 'admin') return visibility.isAdmin;
  if (id === 'storyteller' || id === 'simulation') return visibility.canSimulate;
  return true;
}

function resolve(id: Lobby3DEntryId, ring: Lobby3DRing, visibility: Lobby3DVisibility): Lobby3DEntry | null {
  return available(id, visibility) ? { ...COPY[id], ring } : null;
}

export function entryById(id: Lobby3DEntryId): Omit<Lobby3DEntry, 'ring'> {
  return COPY[id];
}

export function resolveEntries(visibility: Lobby3DVisibility): { inner: (Lobby3DEntry | null)[]; outer: (Lobby3DEntry | null)[] } {
  return {
    inner: INNER_SLOTS.map(id => resolve(id, 'inner', visibility)),
    outer: OUTER_SLOTS.map(id => resolve(id, 'outer', visibility)),
  };
}

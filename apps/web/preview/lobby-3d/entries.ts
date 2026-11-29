import { BookOpenText, Search, Users, VenetianMask, type LucideIcon } from 'lucide-react';
import type { LobbyEntryId } from './scene';

export interface LobbyEntry {
  id: LobbyEntryId;
  title: string;
  caption: string;
  eyebrow: string;
  lead: string;
  angle: number;
  icon: LucideIcon;
}

export const ENTRIES: LobbyEntry[] = [
  {
    id: 'play',
    title: '开始游戏',
    caption: '创建或加入房间',
    eyebrow: 'Enter the story',
    lead: '让谎言与真相，在今夜相遇。',
    angle: Math.PI / 2,
    icon: VenetianMask,
  },
  {
    id: 'simulation',
    title: '拟想对决',
    caption: '一人演绎完整对局',
    eyebrow: 'Solo ritual',
    lead: '独自点灯，也足以演完一场完整的故事。',
    angle: 0,
    icon: BookOpenText,
  },
  {
    id: 'wiki',
    title: '钟楼百科',
    caption: '72 个角色的能力',
    eyebrow: 'The grimoire',
    lead: '七十二个角色，每一种能力都是一条线索。',
    angle: -Math.PI / 2,
    icon: Search,
  },
  {
    id: 'friends',
    title: '好友',
    caption: '谁在钟楼等你',
    eyebrow: 'Fellow travellers',
    lead: '看看今夜，谁与你同在这座钟楼。',
    angle: Math.PI,
    icon: Users,
  },
];

export interface WikiRole {
  name: string;
  team: 'townsfolk' | 'outsider' | 'minion' | 'demon';
  ability: string;
}

export const WIKI_ROLES: WikiRole[] = [
  { name: '洗衣妇', team: 'townsfolk', ability: '你会得知两名玩家中，哪一名是某个镇民角色。' },
  { name: '图书管理员', team: 'townsfolk', ability: '你会得知两名玩家中，哪一名是某个外来者角色。' },
  { name: '占卜师', team: 'townsfolk', ability: '每夜选择两名玩家，你会得知其中是否有恶魔。' },
  { name: '猎手', team: 'townsfolk', ability: '如果你提名并处决了恶魔，恶魔立即死亡。' },
  { name: '士兵', team: 'townsfolk', ability: '恶魔无法在夜晚杀死你。' },
  { name: '市长', team: 'townsfolk', ability: '如果只有三名玩家存活且当天无人被处决，你方获胜。' },
  { name: '圣徒', team: 'outsider', ability: '如果你被处决，你方立刻落败。' },
  { name: '酒鬼', team: 'outsider', ability: '你以为自己是某个镇民角色，但其实你不是。' },
  { name: '刺客', team: 'minion', ability: '每局一次，在夜晚杀死一名玩家，即使他受到保护。' },
  { name: '间谍', team: 'minion', ability: '你可以查看魔典，并可能被当作善良角色。' },
  { name: '小恶魔', team: 'demon', ability: '每夜杀死一名玩家；若你选择自杀，一名爪牙成为新的小恶魔。' },
];

export const TEAM_LABEL: Record<WikiRole['team'], string> = {
  townsfolk: '镇民',
  outsider: '外来者',
  minion: '爪牙',
  demon: '恶魔',
};
